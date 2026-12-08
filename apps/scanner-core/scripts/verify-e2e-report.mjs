#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function getArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return fallback;
  return process.argv[idx + 1];
}

const mode = getArg('--mode', 'vulnerable');
const dir = path.resolve(getArg('--dir', './taplint-output'));

const reportPath = path.join(dir, 'report.json');
const mdPath = path.join(dir, 'pr-comment.md');
const htmlPath = path.join(dir, 'audit-report.html');

assert.ok(fs.existsSync(reportPath), `Missing report.json at ${reportPath}`);
assert.ok(fs.existsSync(mdPath), `Missing pr-comment.md at ${mdPath}`);
assert.ok(fs.existsSync(htmlPath), `Missing audit-report.html at ${htmlPath}`);

const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
const md = fs.readFileSync(mdPath, 'utf8');
const html = fs.readFileSync(htmlPath, 'utf8');

assert.ok(report.environment.androidApi >= 34, `Expected API >= 34, got ${report.environment.androidApi}`);
assert.equal(report.environment.passes.length, 2, 'Expected exactly 2 crawl passes (1.0x and 2.0x)');
assert.ok(report.environment.passes[0].fontScale <= 1.1, 'Pass 1 should run at ~1.0x font_scale');
assert.ok(report.environment.passes[1].fontScale >= 1.8, 'Pass 2 should run at ~2.0x font_scale');
assert.ok(
  report.summary.totalScreensCrawled >= 2,
  `Expected hybrid Compose + XML BFS crawl (>= 2 screens), got ${report.summary.totalScreensCrawled}`,
);

if (mode === 'vulnerable') {
  assert.equal(report.summary.status, 'FAILED', 'Vulnerable APK must FAIL WCAG 2.1 AA gate');
  const wcagIds = report.violations.map((v) => v.wcagId);
  const requiredCriteria = [
    { token: '2.5', label: 'WCAG 2.5.5 / 2.5.8 (Touch target < 48dp)' },
    { token: '4.1.2', label: 'WCAG 4.1.2 (Missing contentDescription)' },
    { token: '1.4.3', label: 'WCAG 1.4.3 (Low text contrast)' },
    { token: '1.4.4', label: 'WCAG 1.4.4 (200% font scale clipping)' },
  ];

  const missing = requiredCriteria.filter((req) => !wcagIds.some((id) => id.includes(req.token)));
  if (missing.length > 0) {
    console.error('[verify-e2e] Violations found:', JSON.stringify(report.violations, null, 2));
    assert.fail(`Missing expected WCAG detections: ${missing.map((m) => m.label).join(', ')}`);
  }

  assert.ok(report.annotatedScreenshots.length >= 1, 'Expected at least 1 annotated screenshot');
  for (const shot of report.annotatedScreenshots) {
    const absShot = path.join(dir, shot.file);
    assert.ok(fs.existsSync(absShot), `Missing annotated PNG: ${absShot}`);
    const stat = fs.statSync(absShot);
    assert.ok(stat.size > 5000, `Annotated PNG unexpectedly small (${stat.size} bytes): ${absShot}`);
  }

  assert.ok(md.includes('Check Failed'), 'Expected PR comment markdown to report failure');
  assert.ok(html.includes('data:image/png;base64,'), 'Expected standalone HTML report to embed PNGs');

  console.log(
    `[verify-e2e] PASS (vulnerable): ${report.summary.violationsCount} violations across ${report.summary.totalScreensCrawled} screens (Score ${report.summary.readinessScore}/100) — all 4 WCAG criteria verified!`,
  );
} else if (mode === 'clean') {
  if (report.summary.violationsCount > 0) {
    console.error('[verify-e2e] Unexpected violations on clean APK:', JSON.stringify(report.violations, null, 2));
  }
  assert.equal(report.summary.status, 'PASSED', 'Clean APK must PASS WCAG 2.1 AA gate');
  assert.equal(report.summary.violationsCount, 0, 'Clean APK must have 0 violations (zero false positives)');
  assert.equal(report.summary.readinessScore, 100, 'Clean APK readiness score must be 100');
  assert.ok(md.includes('Check Passed'), 'Expected PR comment markdown to report passing gate');
  console.log(
    `[verify-e2e] PASS (clean): 0 violations across ${report.summary.totalScreensCrawled} screens (Score 100/100) — zero false positives verified!`,
  );
} else {
  assert.fail(`Unknown mode: ${mode}`);
}
