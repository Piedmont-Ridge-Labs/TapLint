import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { extractPackageNameFromApk, parsePackageNameFromAapt2Output } from '../src/adb.js';
import { annotateScreenshot, generateSyntheticDemoScreenshot } from '../src/annotate.js';
import { applyBaselineAndFailPolicy } from '../src/baseline.js';
import {
  parseSha256Sums,
  resolveCrawlerApks,
  sha256File,
  verifyCrawlerChecksums,
} from '../src/crawlerResolver.js';
import { mergeAndAnalyzePasses } from '../src/diffFontPass.js';
import { loadAndResolvePreCrawl, parseSeedDeepLinks } from '../src/preCrawl.js';
import {
  writeJsonReport,
  writePrCommentMarkdown,
  writeStandaloneAuditHtml,
} from '../src/reporters.js';
import { writeSarifReport } from '../src/sarif.js';
import { startReportServer } from '../src/server.js';
import {
  isTelemetryDisabled,
  sendAnonymousTelemetry,
} from '../src/telemetry.js';
import type { CrawlPassReport, TapLintReport } from '../src/types.js';

function makeBasePass(overrides: Partial<CrawlPassReport> = {}): CrawlPassReport {
  return {
    targetPackage: 'dev.taplint.sandbox',
    passName: 'pass1',
    fontScale: 1.0,
    androidApi: 35,
    deviceModel: 'Pixel 8 Pro API 35',
    tapsExecuted: 4,
    maxTaps: 20,
    durationMs: 9500,
    screens: [
      {
        screenIndex: 1,
        screenHash: 'hash001',
        activityHint: 'CivicCare Co-Pay',
        screenshotFile: 'screen-01-hash001.png',
        screenWidthPx: 1080,
        screenHeightPx: 2400,
        density: 2.75,
        fontScale: 1.0,
        triggerAction: 'launch',
        violations: [
          {
            checkClass: 'Google ATF · TouchTargetSizeCheck',
            severity: 'Serious',
            wcagId: 'Android 48dp / WCAG 2.5.5',
            wcagName: 'Touch Target Size (Android; potential WCAG 2.5.5 AAA)',
            message: 'View is 32dp x 32dp.',
            measured: '32dp x 32dp',
            required: '48dp x 48dp (Android); 44px AAA (WCAG 2.5.5, exceptions apply)',
            className: 'android.view.View',
            resourceId: 'copay_info_tooltip_btn',
            text: '',
            contentDescription: 'Fee breakdown info',
            bounds: { left: 864, top: 594, right: 952, bottom: 682 },
          },
          {
            checkClass: 'Google ATF · SpeakableTextPresentCheck',
            severity: 'Critical',
            wcagId: 'WCAG 4.1.2',
            wcagName: 'Name, Role, Value',
            message: 'Missing contentDescription.',
            measured: 'contentDescription = null',
            required: 'Non-empty speakable label',
            className: 'android.widget.Button',
            resourceId: 'receipt_download_action',
            text: '',
            contentDescription: '',
            bounds: { left: 920, top: 168, right: 1032, bottom: 280 },
          },
          {
            checkClass: 'Google ATF · TextContrastCheck',
            severity: 'Serious',
            wcagId: 'WCAG 1.4.3',
            wcagName: 'Contrast (Minimum)',
            message: 'Contrast 2.85:1 below 4.5:1.',
            measured: '2.85:1',
            required: '4.5:1 minimum',
            className: 'android.widget.TextView',
            resourceId: 'copay_refund_policy_text',
            text: 'Co-pay is refundable up to 24h before your scheduled clinic visit.',
            contentDescription: '',
            bounds: { left: 56, top: 1240, right: 1024, bottom: 1400 },
          },
        ],
        nodes: [
          {
            nodeKey: 'primary_confirm_pay_btn',
            className: 'android.widget.Button',
            resourceId: 'primary_confirm_pay_btn',
            text: 'Confirm & Pay Co-Pay ($35.00)',
            contentDescription: '',
            isClickable: true,
            bounds: { left: 56, top: 1790, right: 1024, bottom: 1900 },
            widthDp: 352,
            heightDp: 40,
          },
        ],
      },
    ],
    ...overrides,
  };
}

test('mergeAndAnalyzePasses detects all 4 WCAG criteria and deduplicates Pass 1/Pass 2 overlap', () => {
  const pass1 = makeBasePass();
  // Pass 2 repeats the same 3 Pass 1 ATF bugs (should dedupe) + keeps button fixed at 40dp (should flag WCAG 1.4.4)
  const pass2 = makeBasePass({
    passName: 'pass2',
    fontScale: 2.0,
    screens: [
      {
        ...pass1.screens[0],
        fontScale: 2.0,
      },
    ],
  });

  const merged = mergeAndAnalyzePasses(pass1, pass2);
  assert.equal(merged.length, 4);
  assert.deepEqual(
    merged.map((v) => v.id),
    [1, 2, 3, 4],
  );
  assert.ok(merged.some((v) => v.wcagId === 'Android 48dp / WCAG 2.5.5' && v.composeDiff.includes('minimumInteractiveComponentSize')));
  assert.ok(merged.some((v) => v.wcagId === 'WCAG 4.1.2' && v.composeDiff.includes('contentDescription')));
  assert.ok(merged.some((v) => v.wcagId === 'WCAG 1.4.3' && v.composeDiff.includes('0xFF595959')));
  const fontBug = merged.find((v) => v.wcagId === 'WCAG 1.4.4');
  assert.ok(fontBug, 'Expected WCAG 1.4.4 cross-pass finding');
  assert.equal(fontBug.passDetected, 'Pass 2 (2.0x Font Scale)');
  assert.ok(fontBug.composeDiff.includes('defaultMinSize(minHeight = 48.dp)'));
});

test('mergeAndAnalyzePasses separates Android 48dp guideline from WCAG 2.5.8 (24px) and 2.5.5 (44px) boundaries', () => {
  const cases = [
    { measured: '20dp x 20dp', expectedId: 'Android 48dp / WCAG 2.5.8', expectedSeverity: 'Serious', expectExceptions: true },
    { measured: '24dp x 48dp', expectedId: 'Android 48dp / WCAG 2.5.5', expectedSeverity: 'Serious', expectExceptions: true },
    { measured: '32dp x 32dp', expectedId: 'Android 48dp / WCAG 2.5.5', expectedSeverity: 'Serious', expectExceptions: true },
    { measured: '43dp x 48dp', expectedId: 'Android 48dp / WCAG 2.5.5', expectedSeverity: 'Serious', expectExceptions: true },
    { measured: '44dp x 48dp', expectedId: 'Android 48dp', expectedSeverity: 'Moderate', expectExceptions: false },
    { measured: '45dp x 48dp', expectedId: 'Android 48dp', expectedSeverity: 'Moderate', expectExceptions: false },
    { measured: 'Below 48dp target', expectedId: 'Android 48dp', expectedSeverity: 'Moderate', expectExceptions: false },
  ];

  for (const tc of cases) {
    const pass1 = makeBasePass({
      screens: [
        {
          ...makeBasePass().screens[0],
          violations: [
            {
              checkClass: 'Google ATF · TouchTargetSizeCheck',
              severity: 'Serious',
              wcagId: 'WCAG 2.5.5 / 2.5.8', // legacy crawler input should be normalized
              wcagName: 'Target Size (Enhanced / Minimum)',
              message: `This item's size is ${tc.measured}. Consider making this touch target 48dp wide and 48dp high or larger.`,
              measured: tc.measured,
              required: '48dp x 48dp minimum',
              className: 'android.widget.Button',
              resourceId: 'btn_test',
              text: 'OK',
              contentDescription: '',
              bounds: { left: 0, top: 0, right: 100, bottom: 100 },
            },
          ],
          nodes: [],
        },
      ],
    });
    const pass2 = makeBasePass({ passName: 'pass2', fontScale: 2.0, screens: [] });
    const merged = mergeAndAnalyzePasses(pass1, pass2);
    assert.equal(merged.length, 1, `Expected 1 finding for ${tc.measured}`);
    assert.equal(merged[0].wcagId, tc.expectedId, `Unexpected wcagId for ${tc.measured}`);
    assert.equal(merged[0].severity, tc.expectedSeverity, `Unexpected severity for ${tc.measured}`);
    if (tc.expectExceptions) {
      assert.ok(merged[0].required.includes('exceptions apply'), `Expected exceptions caveat for ${tc.measured}`);
    } else {
      assert.ok(!merged[0].wcagId.includes('2.5.'), `Did not expect WCAG 2.5.x for ${tc.measured}`);
    }
  }

  // Verify SARIF emits distinct rule IDs, help URIs, and severity levels for 44-47dp vs <24dp vs 24-43dp
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taplint-target-sarif-'));
  try {
    const sarifViolations = ['20dp x 20dp', '32dp x 32dp', '45dp x 48dp'].map((measured, idx) => {
      const p1 = makeBasePass({
        screens: [
          {
            ...makeBasePass().screens[0],
            violations: [
              {
                checkClass: 'Google ATF · TouchTargetSizeCheck',
                severity: 'Serious',
                wcagId: 'WCAG 2.5.5 / 2.5.8',
                wcagName: 'Target Size (Enhanced / Minimum)',
                message: `View is ${measured}.`,
                measured,
                required: '48dp x 48dp minimum',
                className: 'android.widget.Button',
                resourceId: `btn_${idx}`,
                text: 'OK',
                contentDescription: '',
                bounds: { left: 0, top: idx * 100, right: 100, bottom: idx * 100 + 80 },
              },
            ],
            nodes: [],
          },
        ],
      });
      const v = mergeAndAnalyzePasses(p1, makeBasePass({ passName: 'pass2', fontScale: 2.0, screens: [] }))[0];
      return { ...v, id: idx + 1 };
    });
    const sarifPath = writeSarifReport(tmpDir, {
      generatedAt: '2026-12-29T00:00:00.000Z',
      target: { packageName: 'dev.taplint.test', apkPath: 'app.apk', mode: 'debug' },
      environment: { androidApi: 35, deviceModel: 'Pixel_API_35' },
      summary: {
        wcagStandard: 'WCAG 2.1 Level AA',
        regulatoryScope: ['ADA Title II'],
        status: 'FAIL',
        readinessScore: 70,
        totalScreensCrawled: 1,
        cleanScreens: 0,
        violationsCount: 3,
        criticalCount: 0,
        seriousCount: 2,
      },
      violations: sarifViolations,
      screenshots: [],
      recordings: [],
    });
    const sarif = JSON.parse(fs.readFileSync(sarifPath, 'utf8'));
    const rules = sarif.runs[0].tool.driver.rules;
    const results = sarif.runs[0].results;
    assert.ok(rules.some((r: { id: string; helpUri: string }) => r.id === 'TAPLINT-WCAG-2.5.8' && r.helpUri.includes('target-size-minimum')));
    assert.ok(rules.some((r: { id: string; helpUri: string }) => r.id === 'TAPLINT-WCAG-2.5.5' && r.helpUri.includes('WCAG21/Understanding/target-size')));
    assert.ok(rules.some((r: { id: string; helpUri: string; properties: { 'problem.severity': string } }) => r.id === 'TAPLINT-ANDROID-TOUCH-TARGET-48DP' && r.helpUri.includes('support.google.com/accessibility/android') && r.properties['problem.severity'] === 'recommendation'));
    assert.equal(results.find((r: { ruleId: string }) => r.ruleId === 'TAPLINT-ANDROID-TOUCH-TARGET-48DP').level, 'note');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('mergeAndAnalyzePasses reports zero violations for clean reflowable screen', () => {
  const pass1 = makeBasePass({
    screens: [
      {
        ...makeBasePass().screens[0],
        violations: [],
        nodes: [
          {
            nodeKey: 'primary_confirm_pay_btn',
            className: 'android.widget.Button',
            resourceId: 'primary_confirm_pay_btn',
            text: 'Confirm & Pay Co-Pay ($35.00)',
            contentDescription: '',
            isClickable: true,
            bounds: { left: 56, top: 1790, right: 1024, bottom: 1928 },
            widthDp: 352,
            heightDp: 50,
          },
        ],
      },
    ],
  });
  const pass2 = makeBasePass({
    passName: 'pass2',
    fontScale: 2.0,
    screens: [
      {
        ...pass1.screens[0],
        fontScale: 2.0,
        nodes: [
          {
            ...pass1.screens[0].nodes[0],
            bounds: { left: 56, top: 1790, right: 1024, bottom: 2010 },
            heightDp: 80, // expanded cleanly at 2.0x
          },
        ],
      },
    ],
  });

  const merged = mergeAndAnalyzePasses(pass1, pass2);
  assert.equal(merged.length, 0);
});

test('annotateScreenshot overlays red boxes safely and reporters emit valid JSON/MD/HTML', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taplint-unit-'));
  try {
    const rawPng = path.join(tmpDir, 'pass1', 'screen-01-hash001.png');
    const annotatedPng = path.join(tmpDir, 'annotated', 'pass1-screen-01-hash001.png');
    await generateSyntheticDemoScreenshot(rawPng, 1.0);

    const pass1 = makeBasePass();
    const pass2 = makeBasePass({
      passName: 'pass2',
      fontScale: 2.0,
      screens: [{ ...pass1.screens[0], fontScale: 2.0, violations: [] }],
    });
    const violations = mergeAndAnalyzePasses(pass1, pass2);

    // Also clamp an intentionally out-of-bounds box to verify sharp never throws
    const pass1Violations = violations.filter((v) => v.passDetected === 'Pass 1 (1.0x)');
    pass1Violations[0].bounds = { left: -20, top: -10, right: 1200, bottom: 2500 };

    await annotateScreenshot(rawPng, annotatedPng, pass1Violations);

    const rawMeta = await sharp(rawPng).metadata();
    const annMeta = await sharp(annotatedPng).metadata();
    assert.equal(annMeta.width, rawMeta.width);
    assert.equal(annMeta.height, rawMeta.height);
    assert.notDeepEqual(fs.readFileSync(rawPng), fs.readFileSync(annotatedPng));

    const report: TapLintReport = {
      schemaVersion: '1.0.0',
      tool: 'taplint-cli',
      generatedAt: '2026-12-01T14:00:00.000Z',
      target: { packageName: 'dev.taplint.sandbox', apkPath: 'sandbox-app-debug.apk' },
      environment: {
        androidApi: 35,
        deviceModel: 'Pixel 8 Pro API 35',
        passes: [
          { passName: 'pass1', fontScale: 1.0, screensCrawled: 1, tapsExecuted: 4, durationMs: 9500 },
          { passName: 'pass2', fontScale: 2.0, screensCrawled: 1, tapsExecuted: 4, durationMs: 10200 },
        ],
      },
      summary: {
        wcagStandard: 'WCAG 2.1 Level AA',
        regulatoryScope: ['DOJ ADA Title II (28 CFR Part 35)', 'HHS Section 504'],
        readinessScore: 68,
        status: 'FAILED',
        totalScreensCrawled: 1,
        cleanScreens: 0,
        violationsCount: violations.length,
        criticalCount: 2,
        seriousCount: 2,
      },
      annotatedScreenshots: [
        {
          screenHash: 'hash001',
          screenLabel: 'CivicCare Co-Pay',
          passName: 'Pass 1 (1.0x)',
          file: 'annotated/pass1-screen-01-hash001.png',
          violationIds: pass1Violations.map((v) => v.id),
        },
      ],
      recordings: [
        {
          passName: 'Pass 1 (1.0x)',
          file: 'videos/pass1-crawl.mp4',
          sizeBytes: 1200000,
          screenWidthPx: 1080,
          screenHeightPx: 2400,
          tapEvents: [
            { index: 1, kind: 'tap', tMs: 2400, x: 540, y: 1850, label: 'Confirm & Pay' },
          ],
        },
      ],
      violations,
    };

    const jsonPath = writeJsonReport(tmpDir, report);
    const mdPath = writePrCommentMarkdown(tmpDir, report);
    const htmlPath = writeStandaloneAuditHtml(tmpDir, report);

    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as TapLintReport;
    assert.equal(parsed.summary.violationsCount, 4);

    const md = fs.readFileSync(mdPath, 'utf8');
    assert.ok(md.includes('Check Failed (4 blocking violations)'));
    assert.ok(md.includes('WCAG 1.4.4'));
    assert.ok(md.includes('videos/pass1-crawl.mp4'));

    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.ok(html.includes('data:image/png;base64,'));
    assert.ok(html.includes('VPAT 2.5'));
    assert.ok(html.includes('class="diff-line diff-del"'));
    assert.ok(html.includes('class="diff-line diff-add"'));
    assert.ok(html.includes('id="tl-vid-0"'));
    assert.ok(html.includes('class="tap-canvas"'));
    assert.ok(html.includes('class="tap-pill tap-pill-tap"'));
    assert.ok(html.includes('id="tl-lightbox"'));
    assert.ok(html.includes('class="shot-zoom-btn"'));
    assert.ok(html.includes('Target: View &quot;Fee breakdown info&quot; (#copay_info_tooltip_btn)'));

    // Passing report check
    const cleanReport: TapLintReport = {
      ...report,
      summary: { ...report.summary, readinessScore: 100, status: 'PASSED', cleanScreens: 1, violationsCount: 0, criticalCount: 0, seriousCount: 0 },
      annotatedScreenshots: [],
      violations: [],
    };
    writePrCommentMarkdown(tmpDir, cleanReport);
    assert.ok(fs.readFileSync(mdPath, 'utf8').includes('Check Passed'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parsePackageNameFromAapt2Output parses packagename and badging formats', () => {
  assert.equal(parsePackageNameFromAapt2Output('dev.taplint.sandbox\n'), 'dev.taplint.sandbox');
  assert.equal(
    parsePackageNameFromAapt2Output("package: name='org.wikipedia' versionCode='50500' versionName='2.7'"),
    'org.wikipedia',
  );
  assert.equal(parsePackageNameFromAapt2Output('not a package'), undefined);

  const builtSandboxApk = path.resolve(
    process.cwd(),
    '../sandbox-app/build/outputs/apk/debug/sandbox-app-debug.apk',
  );
  if (fs.existsSync(builtSandboxApk)) {
    assert.equal(extractPackageNameFromApk(builtSandboxApk), 'dev.taplint.sandbox');
  }
});

test('mergeAndAnalyzePasses resolves exact .kt and .xml file paths and line numbers when sourceDir is provided', () => {
  const sandboxDir = path.resolve(process.cwd(), '../sandbox-app');
  if (!fs.existsSync(sandboxDir)) return;

  const pass1 = makeBasePass();
  pass1.screens[0].violations.push({
    checkClass: 'Google ATF · TextContrastCheck',
    severity: 'Serious',
    wcagId: 'WCAG 1.4.3',
    wcagName: 'Contrast (Minimum)',
    message: 'Contrast 2.85:1',
    measured: '2.85:1 (#999999 on #FFFFFF)',
    required: '4.5:1 minimum',
    className: 'android.widget.TextView',
    resourceId: 'legacy_policy_note',
    text: 'Coverage estimates are updated nightly',
    contentDescription: '',
    bounds: { left: 96, top: 591, right: 1248, bottom: 690 },
  });
  const pass2 = makeBasePass({
    passName: 'pass2',
    fontScale: 2.0,
    screens: [{ ...pass1.screens[0], fontScale: 2.0, violations: [] }],
  });

  const merged = mergeAndAnalyzePasses(pass1, pass2, { sourceDir: sandboxDir });
  assert.equal(merged.length, 5);

  const download = merged.find((v) => v.resourceTag === 'receipt_download_action');
  assert.ok(download?.sourceLocation?.filePath.endsWith('CheckoutScreen.kt'));
  assert.ok((download?.sourceLocation?.line ?? 0) > 100);
  assert.equal(download?.sourceLocation?.isXml, false);

  const xmlNote = merged.find((v) => v.resourceTag === 'legacy_policy_note');
  assert.ok(xmlNote?.sourceLocation?.filePath.endsWith('activity_legacy_insurance.xml'));
  assert.equal(xmlNote?.sourceLocation?.isXml, true);
  assert.ok(xmlNote?.composeDiff.includes('android:textColor="#999999"'));
});

test('startReportServer serves HTML and supports HTTP 206 Partial Content byte-range requests', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taplint-serve-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'audit-report.html'), '<h1>TapLint Report</h1>', 'utf8');
    fs.mkdirSync(path.join(tmpDir, 'videos'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'videos', 'pass1-crawl.mp4'), '0123456789ABCDEF', 'utf8');

    const handle = await startReportServer({ rootDir: tmpDir, port: 0 });
    try {
      const rootRes = await fetch(`${handle.url}/`);
      assert.equal(rootRes.status, 200);
      assert.equal(rootRes.headers.get('accept-ranges'), 'bytes');
      assert.equal(await rootRes.text(), '<h1>TapLint Report</h1>');

      const rangeRes = await fetch(`${handle.url}/videos/pass1-crawl.mp4`, {
        headers: { Range: 'bytes=4-9' },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(rangeRes.headers.get('content-range'), 'bytes 4-9/16');
      assert.equal(await rangeRes.text(), '456789');

      const badRangeRes = await fetch(`${handle.url}/videos/pass1-crawl.mp4`, {
        headers: { Range: 'bytes=999-1000' },
      });
      assert.equal(badRangeRes.status, 416);

      const traversalRes = await fetch(`${handle.url}/%2e%2e/etc/passwd`);
      assert.equal(traversalRes.status, 404);
    } finally {
      await handle.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('loadAndResolvePreCrawl resolves env credentials, auto-redacts secrets, and merges seed deep links', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taplint-precrawl-'));
  try {
    const recipeFile = path.join(tmpDir, 'login.json');
    fs.writeFileSync(
      recipeFile,
      JSON.stringify({
        name: 'Member Portal Auth',
        steps: [
          { action: 'deepLink', uri: 'taplint://login' },
          { action: 'typeText', targetId: 'email_field', valueEnv: 'TEST_USER_EMAIL' },
          { action: 'typeText', targetId: 'password_field', valueEnv: 'TEST_USER_PASS' },
          { action: 'tapId', resourceId: 'submit_btn' },
          { action: 'waitForText', text: 'Portal' },
        ],
        seedDeepLinks: ['taplint://billing'],
      }),
      'utf8',
    );

    // Fails cleanly if required secret env var is missing
    assert.throws(
      () =>
        loadAndResolvePreCrawl({
          recipePath: recipeFile,
          env: { TEST_USER_EMAIL: 'alice@example.com' },
        }),
      /Missing required environment variable TEST_USER_PASS/,
    );

    const loaded = loadAndResolvePreCrawl({
      recipePath: recipeFile,
      cliSeedDeepLinks: parseSeedDeepLinks('taplint://profile, taplint://billing'),
      env: { TEST_USER_EMAIL: 'alice@example.com', TEST_USER_PASS: 'SuperSecret!42' },
    });

    assert.ok(loaded);
    assert.equal(loaded.payload.steps.length, 5);
    assert.deepEqual(loaded.payload.seedDeepLinks, ['taplint://billing', 'taplint://profile']);
    // Password step is auto-marked secret and redacted from summary logs
    assert.equal(loaded.payload.steps[2].secret, true);
    assert.equal(loaded.payload.steps[2].value, 'SuperSecret!42');
    const summaryBlob = loaded.redactedSummary.join('\n');
    assert.ok(summaryBlob.includes('[REDACTED]'));
    assert.ok(!summaryBlob.includes('SuperSecret!42'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('mergeAndAnalyzePasses ignores layout containers in WCAG 1.4.4 delta and deduplicates unnamed chrome noise', () => {
  const pass1 = makeBasePass({
    screens: [
      {
        ...makeBasePass().screens[0],
        screenHash: 'feed001',
        violations: [
          {
            checkClass: 'Google ATF · TextContrastCheck',
            severity: 'Serious',
            wcagId: 'WCAG 1.4.3',
            wcagName: 'Contrast (Minimum)',
            message: 'Contrast 4.46:1 (#6D6D6D on #EEEEEE).',
            measured: '4.46:1 (#6D6D6D on #EEEEEE)',
            required: '4.5:1 minimum',
            className: 'android.widget.TextView',
            resourceId: '',
            text: 'Channel A',
            contentDescription: '',
            bounds: { left: 20, top: 410, right: 300, bottom: 450 },
          },
        ],
        nodes: [
          {
            nodeKey: 'tab_bar_container',
            className: 'androidx.appcompat.widget.LinearLayoutCompat',
            resourceId: '',
            text: 'Home Subscriptions Trending Bookmarks History',
            contentDescription: '',
            isClickable: true,
            bounds: { left: 0, top: 200, right: 1080, bottom: 332 },
            widthDp: 392,
            heightDp: 48,
          },
        ],
      },
      {
        ...makeBasePass().screens[0],
        screenIndex: 2,
        screenHash: 'feed002',
        violations: [
          {
            checkClass: 'Google ATF · TextContrastCheck',
            severity: 'Serious',
            wcagId: 'WCAG 1.4.3',
            wcagName: 'Contrast (Minimum)',
            message: 'Contrast 4.46:1 (#6D6D6D on #EEEEEE).',
            measured: '4.46:1 (#6D6D6D on #EEEEEE)',
            required: '4.5:1 minimum',
            className: 'android.widget.TextView',
            resourceId: '',
            text: 'Channel B',
            contentDescription: '',
            bounds: { left: 20, top: 412, right: 300, bottom: 452 },
          },
        ],
        nodes: [],
      },
    ],
  });
  const pass2 = makeBasePass({
    passName: 'pass2',
    fontScale: 2.0,
    screens: [
      {
        ...pass1.screens[0],
        fontScale: 2.0,
        violations: [],
      },
    ],
  });

  const merged = mergeAndAnalyzePasses(pass1, pass2);
  // Unnamed identical TextView contrast repeats across feed001/feed002 deduped to 1;
  // LinearLayoutCompat tab bar container NOT falsely flagged as WCAG 1.4.4 clipped button!
  assert.equal(merged.length, 1);
  assert.equal(merged[0].wcagId, 'WCAG 1.4.3');
});

test('verbatim source diff generator resolves exact vulnerable branches in sandbox-app and renders HTML hunk headers', () => {
  const sandboxDir = path.resolve(process.cwd(), '../sandbox-app');
  if (!fs.existsSync(sandboxDir)) return;

  const pass1 = makeBasePass();
  pass1.screens[0].violations.push({
    checkClass: 'Google ATF · TextContrastCheck',
    severity: 'Serious',
    wcagId: 'WCAG 1.4.3',
    wcagName: 'Contrast (Minimum)',
    message: 'Contrast 2.85:1',
    measured: '2.85:1 (#999999 on #FFFFFF)',
    required: '4.5:1 minimum',
    className: 'android.widget.TextView',
    resourceId: 'legacy_policy_note',
    text: 'Coverage estimates are updated nightly',
    contentDescription: '',
    bounds: { left: 96, top: 591, right: 1248, bottom: 690 },
  });
  const pass2 = makeBasePass({
    passName: 'pass2',
    fontScale: 2.0,
    screens: [{ ...pass1.screens[0], fontScale: 2.0, violations: [] }],
  });

  const merged = mergeAndAnalyzePasses(pass1, pass2, { sourceDir: sandboxDir });
  assert.equal(merged.length, 5);
  for (const v of merged) {
    assert.equal(v.diffSource, 'verbatim', `Expected verbatim diff for ${v.resourceTag}`);
    assert.ok(v.composeDiff.startsWith('@@ -'), `Expected unified @@ hunk header for ${v.resourceTag}`);
  }

  const tooltip = merged.find((v) => v.resourceTag === 'copay_info_tooltip_btn')!;
  assert.equal(tooltip.sourceLocation?.line, 205);
  assert.ok(tooltip.composeDiff.includes('-    .size(32.dp)'));
  assert.ok(tooltip.composeDiff.includes('+    .minimumInteractiveComponentSize()'));

  const download = merged.find((v) => v.resourceTag === 'receipt_download_action')!;
  assert.equal(download.sourceLocation?.line, 117);
  assert.ok(download.composeDiff.includes('contentDescription = stringResource(R.string.cd_receipt_download_action)'));

  const confirmBtn = merged.find((v) => v.resourceTag === 'primary_confirm_pay_btn')!;
  assert.equal(confirmBtn.sourceLocation?.line, 309);
  assert.ok(confirmBtn.composeDiff.includes('.height(40.dp)'));
  assert.ok(confirmBtn.composeDiff.includes('.defaultMinSize(minHeight = 48.dp)'));

  const xmlNote = merged.find((v) => v.resourceTag === 'legacy_policy_note')!;
  assert.equal(xmlNote.sourceLocation?.line, 69);
  assert.ok(xmlNote.composeDiff.includes('-    android:textColor="#999999"'));
  assert.ok(xmlNote.composeDiff.includes('+    android:textColor="#595959"'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taplint-verbatim-html-'));
  try {
    const htmlPath = writeStandaloneAuditHtml(tmpDir, {
      schemaVersion: '1.0.0',
      tool: 'taplint-cli',
      generatedAt: '2026-12-02T17:20:00.000Z',
      target: { packageName: 'dev.taplint.sandbox', apkPath: 'sandbox-app-debug.apk' },
      environment: { androidApi: 35, deviceModel: 'Pixel 3a XL API 35', passes: [] },
      summary: {
        wcagStandard: 'WCAG 2.1 Level AA',
        regulatoryScope: ['DOJ ADA Title II (28 CFR Part 35)'],
        readinessScore: 58,
        status: 'FAILED',
        totalScreensCrawled: 1,
        cleanScreens: 0,
        violationsCount: merged.length,
        criticalCount: 2,
        seriousCount: 3,
      },
      annotatedScreenshots: [],
      violations: merged,
    });
    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.ok(html.includes('diff-chip-verbatim'));
    assert.ok(html.includes('class="diff-line diff-hunk"'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('applyBaselineAndFailPolicy separates new regressions from baseline and enforces failOn thresholds', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taplint-baseline-'));
  try {
    const pass1 = makeBasePass();
    const pass2 = makeBasePass({
      passName: 'pass2',
      fontScale: 2.0,
      screens: [{ ...pass1.screens[0], fontScale: 2.0, violations: [] }],
    });
    const baseViolations = mergeAndAnalyzePasses(pass1, pass2);

    // Pretend one bug from baseline was fixed later, while one new Serious bug was introduced
    const baselineViolations = applyBaselineAndFailPolicy(baseViolations.slice(0, 3), { failOn: 'any' }).violations;
    const baselineFile = path.join(tmpDir, 'baseline-report.json');
    fs.writeFileSync(baselineFile, JSON.stringify({ violations: baselineViolations }), 'utf8');

    const currentWithout1 = baseViolations.slice(1); // bug #1 resolved; bug #4 (1.4.4 Critical) is NEW
    const gatedAny = applyBaselineAndFailPolicy(currentWithout1, { baselinePath: baselineFile, failOn: 'any' });
    assert.equal(gatedAny.violations[0].baselineStatus, 'new');
    assert.equal(gatedAny.violations[0].id, 1);
    assert.equal(gatedAny.violations[0].wcagId, 'WCAG 1.4.4');
    assert.equal(gatedAny.baseline?.newCount, 1);
    assert.equal(gatedAny.baseline?.existingCount, 2);
    assert.equal(gatedAny.baseline?.resolvedCount, 1);
    assert.equal(gatedAny.blockingCount, 1);

    // Filter where only new Serious finding exists and failOn=critical -> 0 blocking!
    const onlySeriousCurrent = baseViolations.filter((v) => v.severity === 'Serious');
    const gatedCritical = applyBaselineAndFailPolicy(onlySeriousCurrent, {
      baselinePath: baselineFile,
      failOn: 'critical',
    });
    assert.equal(gatedCritical.blockingCount, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('writeSarifReport emits valid SARIF 2.1.0 with rules, source regions, fingerprints, and baseline suppressions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taplint-sarif-'));
  try {
    const sandboxDir = path.resolve(process.cwd(), '../sandbox-app');
    const pass1 = makeBasePass();
    const pass2 = makeBasePass({
      passName: 'pass2',
      fontScale: 2.0,
      screens: [{ ...pass1.screens[0], fontScale: 2.0, violations: [] }],
    });
    const merged = mergeAndAnalyzePasses(pass1, pass2, {
      sourceDir: fs.existsSync(sandboxDir) ? sandboxDir : undefined,
    });

    // Save first 3 as baseline -> only WCAG 1.4.4 remains NEW
    const baselineFile = path.join(tmpDir, 'baseline.json');
    fs.writeFileSync(
      baselineFile,
      JSON.stringify({ violations: applyBaselineAndFailPolicy(merged.slice(0, 3), { failOn: 'any' }).violations }),
      'utf8',
    );
    const gated = applyBaselineAndFailPolicy(merged, { baselinePath: baselineFile, failOn: 'serious' });

    const sarifPath = writeSarifReport(tmpDir, {
      schemaVersion: '1.0.0',
      tool: 'taplint-cli',
      generatedAt: '2026-12-02T17:20:00.000Z',
      target: { packageName: 'dev.taplint.sandbox', apkPath: 'sandbox-app-debug.apk' },
      environment: { androidApi: 35, deviceModel: 'Pixel 3a XL API 35', passes: [] },
      summary: {
        wcagStandard: 'WCAG 2.1 Level AA',
        regulatoryScope: ['DOJ ADA Title II (28 CFR Part 35)'],
        readinessScore: 68,
        status: 'FAILED',
        totalScreensCrawled: 1,
        cleanScreens: 0,
        violationsCount: gated.violations.length,
        criticalCount: 2,
        seriousCount: 2,
        baseline: gated.baseline,
      },
      annotatedScreenshots: [],
      violations: gated.violations,
    });

    const sarif = JSON.parse(fs.readFileSync(sarifPath, 'utf8'));
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.$schema, 'https://json.schemastore.org/sarif-2.1.0.json');
    const run = sarif.runs[0];
    assert.equal(run.tool.driver.name, 'TapLint');
    assert.equal(run.tool.driver.rules.length, 4);
    assert.equal(run.results.length, 4);

    // #1 is NEW WCAG 1.4.4 -> error level, NOT suppressed
    assert.equal(run.results[0].ruleId, 'TAPLINT-WCAG-1.4.4');
    assert.equal(run.results[0].level, 'error');
    assert.equal(run.results[0].suppressions, undefined);
    assert.ok(run.results[0].partialFingerprints['taplint/v1'].startsWith('tl_'));
    if (fs.existsSync(sandboxDir)) {
      assert.ok(run.results[0].locations[0].physicalLocation.artifactLocation.uri.endsWith('CheckoutScreen.kt'));
      assert.equal(run.results[0].locations[0].physicalLocation.region.startLine, 309);
    }

    // Existing baseline items carry suppression markers so GitHub Code Scanning stays quiet on old issues
    assert.equal(run.results[1].suppressions[0].kind, 'inSource');

    // Repo-root-relative sourceRootPrefix for GitHub inline PR annotations
    const prefixedPath = writeSarifReport(
      tmpDir,
      {
        schemaVersion: '1.0.0',
        tool: 'taplint-cli',
        generatedAt: '2026-12-02T17:20:00.000Z',
        target: { packageName: 'dev.taplint.sandbox', apkPath: 'sandbox-app-debug.apk' },
        environment: { androidApi: 35, deviceModel: 'Pixel 3a XL API 35', passes: [] },
        summary: {
          wcagStandard: 'WCAG 2.1 Level AA',
          regulatoryScope: ['DOJ ADA Title II (28 CFR Part 35)'],
          readinessScore: 68,
          status: 'FAILED',
          totalScreensCrawled: 1,
          cleanScreens: 0,
          violationsCount: gated.violations.length,
          criticalCount: 2,
          seriousCount: 2,
          baseline: gated.baseline,
        },
        annotatedScreenshots: [],
        violations: gated.violations,
      },
      { sourceRootPrefix: 'apps/scanner-core/sandbox-app' },
    );
    const prefixedSarif = JSON.parse(fs.readFileSync(prefixedPath, 'utf8'));
    if (fs.existsSync(sandboxDir)) {
      assert.equal(
        prefixedSarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri,
        'apps/scanner-core/sandbox-app/src/main/java/dev/taplint/sandbox/ui/CheckoutScreen.kt',
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sourceMapper emits indented suggestedPatch ranges and inline PR review partitions changed lines vs out-of-diff fallback', async () => {
  const sandboxDir = path.resolve(process.cwd(), '../sandbox-app');
  if (!fs.existsSync(sandboxDir)) return;

  const pass1 = makeBasePass();
  const pass2 = makeBasePass({
    passName: 'pass2',
    fontScale: 2.0,
    screens: [{ ...pass1.screens[0], fontScale: 2.0, violations: [] }],
  });

  const merged = mergeAndAnalyzePasses(pass1, pass2, { sourceDir: sandboxDir });
  const download = merged.find((v) => v.resourceTag === 'receipt_download_action')!;
  assert.ok(download.sourceLocation?.suggestedPatch);
  assert.equal(download.sourceLocation.suggestedPatch.startLine, 117);
  assert.equal(download.sourceLocation.suggestedPatch.endLine, 117);
  assert.match(
    download.sourceLocation.suggestedPatch.code,
    /^\s+contentDescription = stringResource\(R\.string\.cd_receipt_download_action\),$/,
  );

  const confirmBtn = merged.find((v) => v.resourceTag === 'primary_confirm_pay_btn')!;
  assert.ok(confirmBtn.sourceLocation?.suggestedPatch);
  assert.equal(confirmBtn.sourceLocation.suggestedPatch.startLine, 309);
  assert.ok(confirmBtn.sourceLocation.suggestedPatch.endLine > 309);
  assert.ok(confirmBtn.sourceLocation.suggestedPatch.code.includes('.defaultMinSize(minHeight = 48.dp)'));
  assert.ok(confirmBtn.sourceLocation.suggestedPatch.code.includes('softWrap = true'));

  const reviewMod = (await import(
    new URL('../../../../scripts/action-post-pr-review.mjs', import.meta.url).href
  )) as {
    parsePatchRightLines: (patch: string) => Set<number>;
    buildInlineReviewComments: (
      report: TapLintReport,
      diffLinesByPath: Map<string, Set<number>>,
      options?: { fallbackSourceDir?: string },
    ) => { inlineComments: Array<Record<string, unknown>>; outOfDiffViolations: Array<{ id: number }> };
  };

  const samplePatch = [
    '@@ -114,6 +114,6 @@ IconButton(',
    '                     ) {',
    '                         Icon(',
    '                             imageVector = Icons.Outlined.Download,',
    '-                            contentDescription = null,',
    '+                            contentDescription = null,',
    '                             tint = Color(0xFF111111),',
    '@@ -305,26 +305,26 @@ Button(',
    ...Array.from({ length: 24 }, (_, idx) => `+ line_${306 + idx}`),
  ].join('\n');

  const rightLines = reviewMod.parsePatchRightLines(samplePatch);
  assert.equal(rightLines.has(117), true);
  assert.equal(rightLines.has(309), true);
  assert.equal(rightLines.has(328), true);
  assert.equal(rightLines.has(205), false);

  const report: TapLintReport = {
    schemaVersion: '1.0.0',
    tool: 'taplint-cli',
    generatedAt: '2026-12-04T13:36:00.000Z',
    target: {
      packageName: 'dev.taplint.sandbox',
      apkPath: 'sandbox-app-debug.apk',
      sourceRootPrefix: 'apps/scanner-core/sandbox-app',
    },
    environment: { androidApi: 35, deviceModel: 'Pixel 3a XL API 35', passes: [] },
    summary: {
      wcagStandard: 'WCAG 2.1 Level AA',
      regulatoryScope: ['DOJ ADA Title II (28 CFR Part 35)'],
      readinessScore: 68,
      status: 'FAILED',
      totalScreensCrawled: 1,
      cleanScreens: 0,
      violationsCount: merged.length,
      criticalCount: 2,
      seriousCount: 2,
    },
    annotatedScreenshots: [],
    violations: merged,
  };

  const diffMap = new Map<string, Set<number>>([
    ['apps/scanner-core/sandbox-app/src/main/java/dev/taplint/sandbox/ui/CheckoutScreen.kt', rightLines],
  ]);
  const { inlineComments, outOfDiffViolations } = reviewMod.buildInlineReviewComments(report, diffMap);

  assert.equal(inlineComments.length, 2);
  const singleLineComment = inlineComments.find((c) => c.line === 117)!;
  assert.equal(singleLineComment.start_line, undefined);
  assert.ok(String(singleLineComment.body).includes('```suggestion\n'));

  const multiLineComment = inlineComments.find((c) => c.start_line === 309)!;
  assert.equal(multiLineComment.side, 'RIGHT');
  assert.equal(multiLineComment.start_side, 'RIGHT');
  assert.ok(String(multiLineComment.body).includes('```suggestion\n'));

  assert.equal(outOfDiffViolations.length, 2);

  // Confirm pr-comment.md stays compact without inline <details> wall
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taplint-compact-md-'));
  try {
    const mdPath = writePrCommentMarkdown(tmpDir, report);
    const md = fs.readFileSync(mdPath, 'utf8');
    assert.ok(md.includes('TapLint Android WCAG 2.1 AA Check Failed'));
    assert.equal(md.includes('<details>'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('crawlerResolver parses SHA256SUMS, verifies cached APKs, and rejects tampering', async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'taplint-crawler-cache-'));
  try {
    const tagDir = path.join(tmpCache, 'crawler', 'v0.1.2');
    fs.mkdirSync(tagDir, { recursive: true });
    const appPath = path.join(tagDir, 'crawler-androidTest-debug.apk');
    const testPath = path.join(tagDir, 'crawler-androidTest-debug-androidTest.apk');
    fs.writeFileSync(appPath, 'fake-app-apk');
    fs.writeFileSync(testPath, 'fake-test-apk');

    const sumsText = [
      `${sha256File(appPath)}  crawler-androidTest-debug.apk`,
      `${sha256File(testPath)}  crawler-androidTest-debug-androidTest.apk`,
    ].join('\n');
    fs.writeFileSync(path.join(tagDir, 'SHA256SUMS.txt'), sumsText);

    const parsed = parseSha256Sums(sumsText);
    assert.equal(parsed.size, 2);

    const resolved = await resolveCrawlerApks({
      explicitCrawlerApk: undefined,
      explicitCrawlerTestApk: undefined,
      releaseTag: 'v0.1.2',
      cacheRoot: tmpCache,
    });
    // In monorepo dev, local Gradle outputs take precedence if present; otherwise cache hits
    assert.ok(resolved.source === 'local' || resolved.source === 'cache');

    // Direct checksum verification passes on valid files and throws on tampering
    verifyCrawlerChecksums(tagDir);
    fs.writeFileSync(appPath, 'tampered-app-apk');
    assert.throws(() => verifyCrawlerChecksums(tagDir), /SHA-256 mismatch/);
  } finally {
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});

test('mergeAndAnalyzePasses maps DuplicateSpeakableTextCheck to WCAG 2.4.6 instead of missing contentDescription', () => {
  const pass1 = makeBasePass({
    screens: [
      {
        ...makeBasePass().screens[0],
        violations: [
          {
            checkClass: 'Google ATF · DuplicateSpeakableTextCheck',
            severity: 'Critical',
            wcagId: 'WCAG 4.1.2',
            wcagName: 'Name, Role, Value',
            message:
              'This clickable item\'s speakable text: "More options" is identical to that of 1 other item(s).',
            measured: 'contentDescription = null',
            required: 'Non-empty speakable label',
            className: 'android.view.View',
            resourceId: '',
            text: '',
            contentDescription: '',
            bounds: { left: 1200, top: 943, right: 1344, bottom: 1087 },
          },
        ],
        nodes: [],
      },
    ],
  });
  const pass2 = makeBasePass({
    passName: 'pass2',
    fontScale: 2.0,
    screens: [{ ...pass1.screens[0], fontScale: 2.0, violations: [] }],
  });

  const merged = mergeAndAnalyzePasses(pass1, pass2);
  assert.equal(merged.length, 1);
  const finding = merged[0];
  assert.equal(finding.wcagId, 'WCAG 2.4.6');
  assert.equal(finding.wcagName, 'Headings and Labels');
  assert.equal(finding.severity, 'Serious');
  assert.equal(finding.measured, 'Duplicate clickable label: "More options"');
  assert.equal(finding.title, 'Duplicate clickable label: "More options"');
  assert.equal(finding.required, 'Unique descriptive label per action');
  assert.ok(finding.composeDiff.includes('cd_more_options_for_item'));
  assert.equal(finding.composeDiff.includes('contentDescription = null'), false);
});

test('mergeAndAnalyzePasses skips ClassNameCheck on Material/AndroidX widgets while keeping R8 obfuscated classes', () => {
  const pass1 = makeBasePass({
    screens: [
      {
        ...makeBasePass().screens[0],
        violations: [
          {
            checkClass: 'Google ATF · ClassNameCheck',
            severity: 'Serious',
            wcagId: 'WCAG 4.1.2',
            wcagName: 'Name, Role, Value',
            message: 'Item type com.google.android.material.floatingactionbutton.FloatingActionButton may not be supported.',
            measured: 'Obfuscated class com.google.android.material.floatingactionbutton.FloatingActionButton',
            required: 'Standard Android/Compose role or un-obfuscated accessibility className',
            className: 'com.google.android.material.floatingactionbutton.FloatingActionButton',
            resourceId: 'updateReportsFAB',
            text: '',
            contentDescription: 'Refresh',
            bounds: { left: 1128, top: 2512, right: 1296, bottom: 2680 },
          },
          {
            checkClass: 'Google ATF · ClassNameCheck',
            severity: 'Serious',
            wcagId: 'WCAG 4.1.2',
            wcagName: 'Name, Role, Value',
            message: 'Item type y1.g0 may not be supported.',
            measured: 'Obfuscated class y1.g0',
            required: 'Standard Android/Compose role or un-obfuscated accessibility className',
            className: 'y1.g0',
            resourceId: '',
            text: '',
            contentDescription: '',
            bounds: { left: 0, top: 0, right: 1080, bottom: 2400 },
          },
        ],
        nodes: [],
      },
    ],
  });
  const pass2 = makeBasePass({
    passName: 'pass2',
    fontScale: 2.0,
    screens: [{ ...pass1.screens[0], fontScale: 2.0, violations: [] }],
  });

  const merged = mergeAndAnalyzePasses(pass1, pass2);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].className, 'y1.g0');
  assert.equal(merged[0].measured, 'Obfuscated class y1.g0');
});

test('mergeAndAnalyzePasses detects backward vertical focus jumps (WCAG 2.4.3) without flagging multi-column grids', () => {
  const pass1 = makeBasePass({
    screens: [
      {
        ...makeBasePass().screens[0],
        activityHint: 'Subscribe to topic',
        screenWidthPx: 1344,
        screenHeightPx: 2992,
        density: 3,
        violations: [],
        nodes: [
          {
            nodeKey: 'checkbox_lower',
            className: 'android.widget.CheckBox',
            resourceId: 'add_dialog_subscribe_use_another_server_checkbox',
            text: 'Use another server',
            contentDescription: '',
            isClickable: true,
            bounds: { left: 72, top: 750, right: 1272, bottom: 894 },
            widthDp: 400,
            heightDp: 48,
          },
          {
            nodeKey: 'edittext_higher',
            className: 'android.widget.EditText',
            resourceId: 'add_dialog_subscribe_topic_text',
            text: 'Topic name, e.g. phils_alerts',
            contentDescription: '',
            isClickable: true,
            bounds: { left: 72, top: 592, right: 1272, bottom: 759 },
            widthDp: 400,
            heightDp: 56,
          },
        ],
      },
      {
        ...makeBasePass().screens[0],
        screenIndex: 2,
        screenHash: 'hash002',
        activityHint: 'Two-column grid',
        screenWidthPx: 1344,
        screenHeightPx: 2992,
        density: 3,
        violations: [],
        nodes: [
          {
            nodeKey: 'col1_bottom',
            className: 'android.widget.Button',
            resourceId: 'left_col_btn',
            text: 'Left column bottom',
            contentDescription: '',
            isClickable: true,
            bounds: { left: 48, top: 1000, right: 620, bottom: 1144 },
            widthDp: 190,
            heightDp: 48,
          },
          {
            nodeKey: 'col2_top',
            className: 'android.widget.Button',
            resourceId: 'right_col_btn',
            text: 'Right column top',
            contentDescription: '',
            isClickable: true,
            bounds: { left: 680, top: 400, right: 1296, bottom: 544 },
            widthDp: 205,
            heightDp: 48,
          },
        ],
      },
    ],
  });
  const pass2 = makeBasePass({
    passName: 'pass2',
    fontScale: 2.0,
    screens: [{ ...pass1.screens[0], fontScale: 2.0, violations: [], nodes: [] }],
  });

  const merged = mergeAndAnalyzePasses(pass1, pass2);
  const focusFindings = merged.filter((v) => v.wcagId === 'WCAG 2.4.3');
  assert.equal(focusFindings.length, 1);
  assert.equal(focusFindings[0].checkEngine, 'TapLint · SpatialFocusOrderCheck');
  assert.equal(focusFindings[0].resourceTag, 'add_dialog_subscribe_topic_text');
  assert.ok(focusFindings[0].title.includes('Focus jumps up'));
});

test('sendAnonymousTelemetry respects opt-out flags and sends only 5 anonymous keys', async () => {
  assert.equal(isTelemetryDisabled(['--no-telemetry'], {}), true);
  assert.equal(isTelemetryDisabled([], { DO_NOT_TRACK: '1' }), true);
  assert.equal(isTelemetryDisabled([], { TAPLINT_NO_TELEMETRY: 'true' }), true);
  assert.equal(isTelemetryDisabled([], {}), false);

  const received: Array<Record<string, unknown>> = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += String(chunk);
    });
    req.on('end', () => {
      received.push(JSON.parse(raw) as Record<string, unknown>);
      res.writeHead(204);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const endpoint = `http://127.0.0.1:${address.port}/api/ping`;

  try {
    // Opt-out must suppress HTTP request
    const skipped = await sendAnonymousTelemetry(
      { command: 'scan', status: 'passed' },
      { env: { DO_NOT_TRACK: '1' }, endpoint },
    );
    assert.equal(skipped, false);
    assert.equal(received.length, 0);

    // Enabled ping must send strictly the 5 anonymous fields
    const sent = await sendAnonymousTelemetry(
      { command: 'scan', status: 'failed' },
      { env: { GITHUB_ACTIONS: 'true' }, endpoint },
    );
    assert.equal(sent, true);
    assert.equal(received.length, 1);
    assert.deepEqual(Object.keys(received[0]).sort(), ['command', 'isCi', 'os', 'status', 'version']);
    assert.equal(received[0].command, 'scan');
    assert.equal(received[0].status, 'failed');
    assert.equal(received[0].isCi, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Unreachable endpoint must resolve cleanly without throwing
  const offlineOk = await sendAnonymousTelemetry(
    { command: 'demo', status: 'completed' },
    { env: {}, endpoint: 'http://127.0.0.1:1/unreachable', timeoutMs: 200 },
  );
  assert.equal(offlineOk, false);
});
