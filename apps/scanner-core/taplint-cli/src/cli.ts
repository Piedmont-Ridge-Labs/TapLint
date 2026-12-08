#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkDeviceReady,
  clearPreCrawlPayload,
  extractPackageNameFromApk,
  forceStopPackage,
  installApk,
  pullPassArtifacts,
  pushPreCrawlPayload,
  runCrawlerInstrumentation,
  setShowTouches,
  setSystemFontScale,
  startScreenRecording,
  stopAndPullScreenRecording,
} from './adb.js';
import { annotateScreenshot, generateSyntheticDemoScreenshot } from './annotate.js';
import { applyBaselineAndFailPolicy, parseFailOnLevel } from './baseline.js';
import { mergeAndAnalyzePasses } from './diffFontPass.js';
import { loadAndResolvePreCrawl, parseSeedDeepLinks } from './preCrawl.js';
import {
  writeJsonReport,
  writePrCommentMarkdown,
  writeStandaloneAuditHtml,
} from './reporters.js';
import { writeSarifReport } from './sarif.js';
import { startReportServer } from './server.js';
import type { CrawlPassReport, FailOnLevel, TapLintReport } from './types.js';

function getArg(args: string[], flag: string, fallback?: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return args[idx + 1];
}

function readPassJson(passDir: string): CrawlPassReport {
  const filePath = path.join(passDir, 'crawl-results.json');
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing crawl output at ${filePath}`);
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as CrawlPassReport;
}

function resolveSarifSourcePrefix(sourceDir?: string, explicitPrefix?: string): string | undefined {
  if (explicitPrefix !== undefined) {
    const trimmed = explicitPrefix.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    return trimmed || undefined;
  }
  if (!sourceDir) return undefined;
  const rel = path.relative(process.cwd(), path.resolve(sourceDir)).replace(/\\/g, '/');
  if (!rel || rel === '.' || rel.startsWith('..')) return undefined;
  return rel;
}

async function generateAllOutputs(params: {
  outDir: string;
  targetPackage: string;
  apkPath: string;
  sourceDir?: string;
  sourcePrefix?: string;
  baselinePath?: string;
  failOn?: FailOnLevel;
  recordings?: TapLintReport['recordings'];
  pass1: CrawlPassReport;
  pass2: CrawlPassReport;
}): Promise<{ report: TapLintReport; blockingCount: number }> {
  const {
    outDir,
    targetPackage,
    apkPath,
    sourceDir,
    sourcePrefix,
    baselinePath,
    failOn = 'any',
    recordings,
    pass1,
    pass2,
  } = params;
  const rawViolations = mergeAndAnalyzePasses(pass1, pass2, { sourceDir });
  const gated = applyBaselineAndFailPolicy(rawViolations, { baselinePath, failOn });
  const violations = gated.violations;

  // Group violations by screenshot so we draw all red boxes for a screen onto one annotated PNG
  const byShot = new Map<string, typeof violations>();
  for (const v of violations) {
    const list = byShot.get(v.screenshotFile) ?? [];
    list.push(v);
    byShot.set(v.screenshotFile, list);
  }

  const annotatedScreenshots: TapLintReport['annotatedScreenshots'] = [];
  for (const [relShot, shotViolations] of byShot.entries()) {
    const srcPng = path.join(outDir, relShot);
    const destRel = shotViolations[0].annotatedScreenshotFile;
    const destPng = path.join(outDir, destRel);
    if (fs.existsSync(srcPng)) {
      await annotateScreenshot(srcPng, destPng, shotViolations);
      annotatedScreenshots.push({
        screenHash: shotViolations[0].screenHash,
        screenLabel: shotViolations[0].screenLabel,
        passName: relShot.startsWith('pass2/') ? 'Pass 2 (2.0x Font Scale)' : 'Pass 1 (1.0x)',
        file: destRel,
        violationIds: shotViolations.map((v) => v.id),
      });
    }
  }

  const uniqueHashes = new Set([
    ...pass1.screens.map((s) => s.screenHash),
    ...pass2.screens.map((s) => s.screenHash),
  ]);
  const failingHashes = new Set(violations.map((v) => v.screenHash));
  const totalScreens = Math.max(uniqueHashes.size, 1);
  const cleanScreens = Math.max(0, totalScreens - failingHashes.size);
  const criticalCount = violations.filter((v) => v.severity === 'Critical').length;
  const seriousCount = violations.filter((v) => v.severity === 'Serious').length;
  const readinessScore = Math.max(0, 100 - criticalCount * 10 - seriousCount * 6);
  const status: 'PASSED' | 'FAILED' = gated.blockingCount === 0 ? 'PASSED' : 'FAILED';

  const sourceRootPrefix = resolveSarifSourcePrefix(sourceDir, sourcePrefix);

  const report: TapLintReport = {
    schemaVersion: '1.0.0',
    tool: 'taplint-cli',
    generatedAt: new Date().toISOString(),
    target: {
      packageName: targetPackage,
      apkPath,
      ...(sourceRootPrefix ? { sourceRootPrefix } : {}),
    },
    environment: {
      androidApi: pass1.androidApi,
      deviceModel: pass1.deviceModel,
      passes: [
        {
          passName: pass1.passName,
          fontScale: pass1.fontScale,
          screensCrawled: pass1.screens.length,
          tapsExecuted: pass1.tapsExecuted,
          durationMs: pass1.durationMs,
        },
        {
          passName: pass2.passName,
          fontScale: pass2.fontScale,
          screensCrawled: pass2.screens.length,
          tapsExecuted: pass2.tapsExecuted,
          durationMs: pass2.durationMs,
        },
      ],
    },
    summary: {
      wcagStandard: 'WCAG 2.1 Level AA',
      regulatoryScope: ['DOJ ADA Title II (28 CFR Part 35)', 'HHS Section 504'],
      readinessScore,
      status,
      totalScreensCrawled: totalScreens,
      cleanScreens,
      violationsCount: violations.length,
      criticalCount,
      seriousCount,
      ...(gated.baseline ? { baseline: gated.baseline } : {}),
    },
    annotatedScreenshots,
    ...(recordings && recordings.length > 0 ? { recordings } : {}),
    violations,
  };

  const jsonPath = writeJsonReport(outDir, report);
  const mdPath = writePrCommentMarkdown(outDir, report);
  const htmlPath = writeStandaloneAuditHtml(outDir, report);
  const sarifPath = writeSarifReport(outDir, report, {
    sourceRootPrefix,
  });

  console.log(`[taplint] Wrote ${jsonPath}`);
  console.log(`[taplint] Wrote ${mdPath}`);
  console.log(`[taplint] Wrote ${htmlPath}`);
  console.log(`[taplint] Wrote ${sarifPath}`);
  if (gated.baseline) {
    console.log(
      `[taplint] Baseline Gate (${failOn}): ${gated.baseline.newCount} new · ${gated.baseline.existingCount} existing · ${gated.baseline.resolvedCount} resolved · ${gated.blockingCount} blocking.`,
    );
  }
  console.log(
    `[taplint] Summary: ${report.summary.status} · Score ${readinessScore}/100 · ${violations.length} total findings across ${totalScreens} screens (${gated.blockingCount} blocking).`,
  );

  return { report, blockingCount: gated.blockingCount };
}

function resolveDefaultCrawlerApk(relPath: string): string | undefined {
  const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const candidate = path.resolve(cliRoot, relPath);
  return fs.existsSync(candidate) ? candidate : undefined;
}

async function runRealScan(args: string[]): Promise<void> {
  const apkPath = getArg(args, '--apk');
  const crawlerApk =
    getArg(args, '--crawler-apk') ??
    resolveDefaultCrawlerApk(
      '../crawler-androidTest/build/outputs/apk/debug/crawler-androidTest-debug.apk',
    );
  const crawlerTestApk =
    getArg(args, '--crawler-test-apk') ??
    resolveDefaultCrawlerApk(
      '../crawler-androidTest/build/outputs/apk/androidTest/debug/crawler-androidTest-debug-androidTest.apk',
    );
  const explicitPackage = getArg(args, '--package');
  const sourceDir = getArg(args, '--source-dir');
  const sourcePrefix = getArg(args, '--source-prefix');
  const baselinePath = getArg(args, '--baseline');
  const failOn = parseFailOnLevel(getArg(args, '--fail-on', 'any'));
  const checkOrientation = args.includes('--check-orientation');
  const preCrawlPath = getArg(args, '--pre-crawl');
  const seedDeepLinks = parseSeedDeepLinks(getArg(args, '--seed-deep-links'));
  const maxTaps = Number.parseInt(getArg(args, '--max-taps', '20')!, 10);
  const requestedSerial = getArg(args, '--serial');
  const failOnViolations = !args.includes('--no-fail');
  const recordVideo = !args.includes('--no-record');
  const outDir = path.resolve(getArg(args, '--out', './taplint-output')!);

  if (!apkPath || !crawlerApk || !crawlerTestApk) {
    console.error(
      'Usage: taplint scan --apk <target.apk> [--package <app.id>] [--source-dir <repo-src>] [--source-prefix <prefix>] [--baseline <report.json>] [--fail-on any|serious|critical] [--check-orientation] [--pre-crawl <flow.json>] [--seed-deep-links <uri1,uri2>] [--no-record] [--max-taps 20] [--out ./taplint-output]',
    );
    process.exit(2);
  }

  const preCrawl = loadAndResolvePreCrawl({
    recipePath: preCrawlPath,
    cliSeedDeepLinks: seedDeepLinks,
  });

  const targetPackage = explicitPackage ?? extractPackageNameFromApk(apkPath);
  if (!explicitPackage) {
    console.log(`[taplint] Auto-detected package from APK via aapt2: ${targetPackage}`);
  }
  if (preCrawl) {
    console.log(
      `[taplint] Loaded pre-crawl flow "${preCrawl.payload.name}" (${preCrawl.payload.steps.length} steps, ${preCrawl.payload.seedDeepLinks.length} deep-link seeds):`,
    );
    for (const line of preCrawl.redactedSummary) {
      console.log(`[taplint]   · ${line}`);
    }
  }

  fs.mkdirSync(outDir, { recursive: true });
  const device = checkDeviceReady({ serial: requestedSerial });
  const serial = device.serial;
  console.log(`[taplint] Target device ready: ${device.model} (${serial}, API ${device.apiLevel})`);

  installApk(apkPath, { serial }, targetPackage, true);
  installApk(crawlerApk, { serial }, 'dev.taplint.crawler', false);
  installApk(crawlerTestApk, { serial }, 'dev.taplint.crawler.test', false);

  const recordings: NonNullable<TapLintReport['recordings']> = [];
  let preCrawlDevicePath: string | undefined;

  try {
    if (preCrawl) {
      preCrawlDevicePath = pushPreCrawlPayload(JSON.stringify(preCrawl.payload), { serial });
    }
    if (recordVideo) {
      setShowTouches(true, { serial });
    }

    // Pass 1: Default 1.0x font scale
    setSystemFontScale(1.0, { serial });
    forceStopPackage(targetPackage, { serial });
    const rec1 = recordVideo ? startScreenRecording('pass1', { serial }) : undefined;
    try {
      runCrawlerInstrumentation({
        targetPackage,
        passName: 'pass1',
        fontScale: 1.0,
        maxTaps,
        recordStartEpochMs: rec1?.recordStartEpochMs,
        preCrawlDevicePath,
        checkOrientation,
        serial,
      });
    } finally {
      const rel1 = 'videos/pass1-crawl.mp4';
      const size1 = stopAndPullScreenRecording(rec1, path.join(outDir, rel1));
      if (size1) {
        recordings.push({ passName: 'Pass 1 (1.0x)', file: rel1, sizeBytes: size1 });
      }
    }
    pullPassArtifacts('pass1', path.join(outDir, 'pass1'), { serial });

    // Pass 2: 200% system font scale (WCAG 1.4.4 Resize Text)
    setSystemFontScale(2.0, { serial });
    forceStopPackage(targetPackage, { serial });
    const rec2 = recordVideo ? startScreenRecording('pass2', { serial }) : undefined;
    try {
      runCrawlerInstrumentation({
        targetPackage,
        passName: 'pass2',
        fontScale: 2.0,
        maxTaps,
        recordStartEpochMs: rec2?.recordStartEpochMs,
        preCrawlDevicePath,
        serial,
      });
    } finally {
      const rel2 = 'videos/pass2-crawl.mp4';
      const size2 = stopAndPullScreenRecording(rec2, path.join(outDir, rel2));
      if (size2) {
        recordings.push({ passName: 'Pass 2 (2.0x Font Scale)', file: rel2, sizeBytes: size2 });
      }
    }
    pullPassArtifacts('pass2', path.join(outDir, 'pass2'), { serial });
  } finally {
    // Always erase temporary pre-crawl credentials from device and restore system font_scale
    try {
      if (preCrawlDevicePath) {
        clearPreCrawlPayload({ serial });
      }
      if (recordVideo) {
        setShowTouches(false, { serial });
      }
      setSystemFontScale(1.0, { serial });
    } catch {
      // ignore cleanup failure if emulator disconnected
    }
  }

  const pass1 = readPassJson(path.join(outDir, 'pass1'));
  const pass2 = readPassJson(path.join(outDir, 'pass2'));

  // Attach device-clock-synced tapEvents & screen dimensions to each recording for the 60fps overlay
  for (const rec of recordings) {
    const srcPass = rec.passName.includes('2.0x') ? pass2 : pass1;
    rec.screenWidthPx = srcPass.screenWidthPx ?? srcPass.screens[0]?.screenWidthPx;
    rec.screenHeightPx = srcPass.screenHeightPx ?? srcPass.screens[0]?.screenHeightPx;
    rec.tapEvents = srcPass.tapEvents ?? [];
  }

  const { blockingCount } = await generateAllOutputs({
    outDir,
    targetPackage,
    apkPath,
    sourceDir,
    sourcePrefix,
    baselinePath,
    failOn,
    recordings,
    pass1,
    pass2,
  });

  if (failOnViolations && blockingCount > 0) {
    process.exit(1);
  }
}

async function runDemo(args: string[]): Promise<void> {
  const outDir = path.resolve(getArg(args, '--out', './taplint-demo-output')!);
  fs.mkdirSync(path.join(outDir, 'pass1'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'pass2'), { recursive: true });

  const shot1 = 'screen-01-checkout.png';
  const shot2 = 'screen-01-checkout.png';

  await generateSyntheticDemoScreenshot(path.join(outDir, 'pass1', shot1), 1.0);
  await generateSyntheticDemoScreenshot(path.join(outDir, 'pass2', shot2), 2.0);

  const pass1: CrawlPassReport = {
    targetPackage: 'dev.taplint.sandbox',
    passName: 'pass1',
    fontScale: 1.0,
    androidApi: 35,
    deviceModel: 'Pixel 8 Pro API 35 (Demo Fixture)',
    tapsExecuted: 6,
    maxTaps: 20,
    durationMs: 18400,
    screens: [
      {
        screenIndex: 1,
        screenHash: 'a94f2c10e8b3412a',
        activityHint: 'CheckoutScreen',
        screenshotFile: shot1,
        screenWidthPx: 1080,
        screenHeightPx: 2400,
        density: 2.75,
        fontScale: 1.0,
        triggerAction: 'launch',
        violations: [
          {
            checkClass: 'Google ATF · TouchTargetSizeCheck',
            severity: 'Serious',
            wcagId: 'WCAG 2.5.5 / 2.5.8',
            wcagName: 'Target Size (Enhanced / Minimum)',
            message: 'View size is 32dp x 32dp, below recommended 48dp x 48dp minimum.',
            measured: '32dp x 32dp',
            required: '48dp x 48dp minimum',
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
            message: 'Clickable IconButton has no speakable text or contentDescription.',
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
            message: 'Text contrast ratio 2.85:1 (#999999 on #FFFFFF) is below 4.5:1.',
            measured: '2.85:1 (#999999 on #FFFFFF)',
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
  };

  const pass2: CrawlPassReport = {
    ...pass1,
    passName: 'pass2',
    fontScale: 2.0,
    durationMs: 21200,
    screens: [
      {
        ...pass1.screens[0],
        fontScale: 2.0,
        screenshotFile: shot2,
        violations: [],
      },
    ],
  };

  await generateAllOutputs({
    outDir,
    targetPackage: 'dev.taplint.sandbox',
    apkPath: 'sandbox-app/build/outputs/apk/debug/sandbox-app-debug.apk',
    pass1,
    pass2,
  });
}

async function runServe(args: string[]): Promise<void> {
  const positionalDir = args.find((a) => !a.startsWith('-'));
  const dirArg = getArg(args, '--dir') ?? positionalDir ?? './taplint-output';
  const port = Number.parseInt(getArg(args, '--port', '4174')!, 10);
  const host = getArg(args, '--host', '127.0.0.1')!;

  const handle = await startReportServer({ rootDir: dirArg, port, host });
  console.log(`[taplint] Serving report directory: ${path.resolve(dirArg)}`);
  console.log(`[taplint] Open in browser (HTTP 206 video seek enabled): ${handle.entryUrl}`);
  console.log('[taplint] Press Ctrl+C to stop.');

  const shutdown = () => {
    void handle.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  if (cmd === 'scan') {
    await runRealScan(rest);
  } else if (cmd === 'demo') {
    await runDemo(rest);
  } else if (cmd === 'serve') {
    await runServe(rest);
  } else {
    console.log(
      [
        'taplint-cli v0.1.0 — Automated Android WCAG 2.1 Level AA Black-Box Scanner',
        '',
        'Commands:',
        '  taplint scan --apk <target.apk> [--package <app.id>] [--source-dir <repo-src>] [--source-prefix <prefix>] [--baseline <report.json>] [--fail-on any|serious|critical] [--check-orientation] [--pre-crawl <flow.json>] [--seed-deep-links <uri1,uri2>] [--max-taps 20] [--out ./taplint-output]',
        '  taplint serve [dir] [--port 4174] [--host 127.0.0.1]  # Local HTTP 206 Range server for click-to-seek video replays',
        '  taplint demo [--out ./taplint-demo-output]            # Smoke-test sharp red-box annotator + report.json / pr-comment.md / audit-report.html',
      ].join('\n'),
    );
  }
}

main().catch((err) => {
  console.error('[taplint] Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
