import fs from 'node:fs';
import path from 'node:path';
import type { AnnotatedViolation, TapLintReport } from './types.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderDiffHtml(v: AnnotatedViolation, packageName: string): string {
  const diffChipHtml =
    v.diffSource === 'verbatim'
      ? '<span class="diff-chip diff-chip-verbatim">Verbatim Patch</span>'
      : '';
  const headerHtml = v.sourceLocation
    ? `<div class="diff-file-bar">
        <span class="diff-file-path">${escapeHtml(v.sourceLocation.filePath)}<span class="diff-file-line">:${v.sourceLocation.line}</span></span>
        <span class="diff-file-chips">
          ${diffChipHtml}
          <span class="diff-chip diff-chip-lang">${v.sourceLocation.isXml ? 'XML Layout' : 'Kotlin Compose'}</span>
          <span class="diff-chip">id: ${escapeHtml(v.resourceTag)}</span>
        </span>
      </div>`
    : `<div class="diff-file-bar">
        <span class="diff-file-path">${escapeHtml(packageName)}:id/${escapeHtml(v.resourceTag)}</span>
        <span class="diff-file-chips">
          <span class="diff-chip">Screen: ${escapeHtml(v.screenLabel)}</span>
          <span class="diff-chip diff-chip-blackbox">Black-box APK</span>
        </span>
      </div>`;

  const rows = v.composeDiff
    .split('\n')
    .filter((line, idx) => !(idx === 0 && line.trimStart().startsWith('//')))
    .map((line) => {
      if (line.startsWith('@@')) {
        return `<div class="diff-line diff-hunk"><span class="diff-sign">@@</span><span class="diff-code">${escapeHtml(line)}</span></div>`;
      }
      if (line.startsWith('-') && !line.startsWith('---')) {
        const body = line.slice(1);
        return `<div class="diff-line diff-del"><span class="diff-sign">-</span><span class="diff-code">${escapeHtml(body)}</span></div>`;
      }
      if (line.startsWith('+') && !line.startsWith('+++')) {
        const body = line.slice(1);
        return `<div class="diff-line diff-add"><span class="diff-sign">+</span><span class="diff-code">${escapeHtml(body)}</span></div>`;
      }
      if (line.trimStart().startsWith('//')) {
        return `<div class="diff-line diff-meta"><span class="diff-sign"></span><span class="diff-code">${escapeHtml(line)}</span></div>`;
      }
      const body = line.startsWith(' ') ? line.slice(1) : line;
      return `<div class="diff-line diff-ctx"><span class="diff-sign"> </span><span class="diff-code">${escapeHtml(body)}</span></div>`;
    })
    .join('');

  return `<div class="diff" role="region" aria-label="Suggested code fix">${headerHtml}<div class="diff-body">${rows}</div></div>`;
}

export function writeJsonReport(outDir: string, report: TapLintReport): string {
  const outPath = path.join(outDir, 'report.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  return outPath;
}

export function writePrCommentMarkdown(outDir: string, report: TapLintReport): string {
  const passed = report.summary.status === 'PASSED';
  const header = passed
    ? `### TapLint Android WCAG 2.1 AA Check Passed`
    : `### TapLint Android WCAG 2.1 AA Check Failed (${report.summary.violationsCount} blocking violations)`;

  const metaLine = `**Package:** \`${report.target.packageName}\` · **Runtime:** Android API ${report.environment.androidApi} (${report.environment.deviceModel}) · **Score:** ${report.summary.readinessScore}/100 · **Screens Crawled:** ${report.summary.totalScreensCrawled}`;

  const tableRows = report.violations
    .map((v) => {
      const locCell = v.sourceLocation
        ? `\`${path.basename(v.sourceLocation.filePath)}:${v.sourceLocation.line}\``
        : `\`id/${v.resourceTag}\``;
      const statusBadge = report.summary.baseline
        ? v.baselineStatus === 'new'
          ? 'NEW · '
          : 'Baseline · '
        : '';
      return `| **#${v.id}** | ${statusBadge}${v.severity} | \`${v.wcagId}\` | ${v.title} | ${locCell} | \`${v.measured}\` |`;
    })
    .join('\n');

  const recordingsNote =
    report.recordings && report.recordings.length > 0
      ? `\n**Crawl recordings:** ${report.recordings.map((r) => `\`${r.file}\` (${r.passName})`).join(' · ')}\n`
      : '';

  const baselineNote = report.summary.baseline
    ? `\n**Baseline Gate:** \`${report.summary.baseline.newCount} new\` · \`${report.summary.baseline.existingCount} existing baseline\` · \`${report.summary.baseline.resolvedCount} resolved\` · **Fail threshold:** \`${report.summary.baseline.failOn}\` (${report.summary.baseline.blockingCount} blocking)\n`
    : '';

  const markdown = `${header}

${metaLine}
${baselineNote}${recordingsNote}
| # | Severity | WCAG Criterion | Finding | Location | Measured |
| :---: | :--- | :--- | :--- | :--- | :--- |
${tableRows || '| - | Pass | WCAG 2.1 AA | Zero automated violations detected | - | Clean |'}

---
*Checked by [TapLint](https://taplint.com) by Piedmont Ridge Labs (${report.summary.wcagStandard} · DOJ ADA Title II / HHS Section 504). Free & open-source on [GitHub](https://github.com/Piedmont-Ridge-Labs/Taplint) — download \`audit-report.html\` and \`taplint.sarif\` from workflow artifacts.*
`;

  const outPath = path.join(outDir, 'pr-comment.md');
  fs.writeFileSync(outPath, markdown, 'utf8');
  return outPath;
}

export function writeStandaloneAuditHtml(outDir: string, report: TapLintReport): string {
  const embeddedImages = report.annotatedScreenshots
    .map((shot) => {
      const fullPath = path.join(outDir, shot.file);
      if (!fs.existsSync(fullPath)) return null;
      const b64 = fs.readFileSync(fullPath).toString('base64');
      return {
        ...shot,
        dataUri: `data:image/png;base64,${b64}`,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const hasBaseline = Boolean(report.summary.baseline);

  const violationRowsHtml = report.violations
    .map((v) => {
      const baselinePill = hasBaseline
        ? v.baselineStatus === 'new'
          ? '<span class="gate-pill gate-new">NEW</span>'
          : '<span class="gate-pill gate-base">BASELINE</span>'
        : '';
      return `
      <tr>
        <td><span class="badge-num">#${v.id}</span></td>
        <td><strong>${escapeHtml(v.wcagId)}</strong><div class="muted">${escapeHtml(v.wcagName)}</div></td>
        <td><span class="sev sev-${v.severity.toLowerCase()}">${escapeHtml(v.severity)}</span>${baselinePill}</td>
        <td>
          <strong>${escapeHtml(v.title)}</strong>
          ${v.targetLabel ? `<div class="mono" style="color:var(--ink);margin-top:2px;">Target: ${escapeHtml(v.targetLabel)} · Screen: ${escapeHtml(v.screenLabel.slice(0, 42))}</div>` : ''}
          <div class="muted mono">${escapeHtml(v.checkEngine)} · Bounds ${escapeHtml(v.boundsPx)}</div>
          ${renderDiffHtml(v, report.target.packageName)}
        </td>
        <td class="mono">${escapeHtml(v.passDetected)}</td>
      </tr>`;
    })
    .join('\n');

  const baselineBannerHtml = report.summary.baseline
    ? `<section class="baseline-bar">
        <div><strong>Baseline Regression Gate</strong> <span class="muted mono">(${escapeHtml(path.basename(report.summary.baseline.baselinePath))} · fail-on: ${escapeHtml(report.summary.baseline.failOn)})</span></div>
        <div class="baseline-chips mono">
          <span class="gate-pill gate-new">${report.summary.baseline.newCount} new regressions</span>
          <span class="gate-pill gate-base">${report.summary.baseline.existingCount} existing baseline</span>
          <span class="gate-pill gate-resolved">${report.summary.baseline.resolvedCount} resolved</span>
          <span class="gate-pill">${report.summary.baseline.blockingCount} blocking</span>
        </div>
      </section>`
    : '';

  const screenshotsHtml = embeddedImages
    .map((img, idx) => {
      const caption = `${img.screenLabel} · ${img.passName} · Markers: ${img.violationIds.map((id) => `#${id}`).join(', ')}`;
      return `
      <figure class="shot-card">
        <button type="button" class="shot-zoom-btn" data-shot-index="${idx}" data-caption="${escapeHtml(caption)}" aria-label="Enlarge screenshot: ${escapeHtml(img.screenLabel)}">
          <img src="${img.dataUri}" alt="Annotated screenshot for ${escapeHtml(img.screenLabel)}" />
          <span class="shot-zoom-hint">Click to enlarge</span>
        </button>
        <figcaption class="mono">${escapeHtml(caption)}</figcaption>
      </figure>`;
    })
    .join('\n');

  const recordingsData = (report.recordings ?? []).map((rec, idx) => ({
    idx,
    passName: rec.passName,
    file: rec.file,
    sizeBytes: rec.sizeBytes,
    screenWidthPx: rec.screenWidthPx ?? 1080,
    screenHeightPx: rec.screenHeightPx ?? 2400,
    tapEvents: rec.tapEvents ?? [],
  }));

  const formatMmSs = (ms: number): string => {
    const totalSec = Math.max(0, Math.round(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const recordingsHtml = recordingsData
    .map((rec) => {
      const pillsHtml = rec.tapEvents
        .map((ev) => {
          const badge =
            ev.kind === 'swipe'
              ? '↕'
              : ev.kind === 'back'
                ? '←'
                : ev.kind === 'onboarding'
                  ? '→'
                  : ev.kind === 'deeplink'
                    ? '↗'
                    : ev.kind === 'precrawl'
                      ? '◆'
                      : ev.kind === 'rotate'
                        ? '↻'
                        : '●';
          const shortLabel = ev.label.length > 18 ? `${ev.label.slice(0, 17)}…` : ev.label;
          return `<button type="button" class="tap-pill tap-pill-${escapeHtml(ev.kind)}" data-rec="${rec.idx}" data-ev-index="${ev.index}" data-t-ms="${ev.tMs}" title="${escapeHtml(`${ev.kind.toUpperCase()}: ${ev.label} @ ${formatMmSs(ev.tMs)}`)}"><span class="tap-pill-icon">${badge}</span><span>#${ev.index} ${escapeHtml(shortLabel)}</span><span class="tap-pill-time">${formatMmSs(ev.tMs)}</span></button>`;
        })
        .join('');

      return `
      <figure class="shot-card video-card" data-rec-card="${rec.idx}">
        <div class="video-stage">
          <video id="tl-vid-${rec.idx}" controls playsinline preload="metadata" src="${escapeHtml(rec.file)}"></video>
          <canvas id="tl-canvas-${rec.idx}" class="tap-canvas" aria-hidden="true"></canvas>
        </div>
        <figcaption class="mono video-meta">
          <span>${escapeHtml(rec.passName)} · ${(rec.sizeBytes / (1024 * 1024)).toFixed(2)} MB · ${rec.tapEvents.length} recorded actions</span>
          <span class="video-meta-actions">
            <label class="overlay-toggle"><input type="checkbox" data-overlay-toggle="${rec.idx}" checked /> Tap indicators</label>
            <a href="${escapeHtml(rec.file)}" download>Download MP4</a>
          </span>
        </figcaption>
        ${
          pillsHtml
            ? `<div class="tap-timeline" data-timeline="${rec.idx}" aria-label="Click any step to seek video">${pillsHtml}</div>`
            : ''
        }
      </figure>`;
    })
    .join('\n');

  const safeRecordingsJson = JSON.stringify(recordingsData).replaceAll('<', '\\u003c');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>TapLint WCAG 2.1 AA Compliance Audit Report — ${escapeHtml(report.target.packageName)}</title>
  <style>
    :root { --ink: #111111; --muted: #666666; --line: #e2e2dd; --bg: #f7f7f4; --red: #d92d20; --blue: #1a4be0; --green: #147a4c; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px 20px; background: var(--bg); color: var(--ink); font: 400 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
    .muted { color: var(--muted); }
    .toolbar { max-width: 1040px; margin: 0 auto 20px; display: flex; justify-content: space-between; align-items: center; }
    .print-btn { background: var(--blue); color: #fff; border: 0; border-radius: 999px; padding: 10px 20px; font-weight: 600; cursor: pointer; }
    .sheet { max-width: 1040px; margin: 0 auto; background: #fff; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
    header { padding: 32px; border-bottom: 2px solid var(--ink); display: flex; flex-wrap: wrap; justify-content: space-between; gap: 16px; }
    header h1 { margin: 8px 0 4px; font-size: 26px; letter-spacing: -0.02em; }
    .verdict { border-left: 3px solid ${report.summary.status === 'PASSED' ? 'var(--green)' : 'var(--red)'}; background: ${report.summary.status === 'PASSED' ? '#f0fdf4' : '#fef2f2'}; padding: 12px 16px; }
    main { padding: 32px; display: grid; gap: 32px; }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1px solid var(--line); }
    .kpis > div { padding: 16px; border-right: 1px solid var(--line); }
    .kpis > div:last-child { border-right: 0; }
    .kpis .val { font-size: 28px; font-weight: 700; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; border: 1px solid var(--line); }
    th, td { padding: 12px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
    th { background: #f4f4f4; font-size: 12px; text-transform: uppercase; letter-spacing: 0.03em; }
    .badge-num { display: inline-grid; place-items: center; width: 24px; height: 24px; background: var(--red); color: #fff; border-radius: 4px; font: 700 11px/1 monospace; }
    .sev { display: inline-block; padding: 2px 8px; border-radius: 4px; font: 600 11px/1.4 monospace; }
    .sev-critical { background: #fef2f2; color: #b42318; }
    .sev-serious { background: #fffbeb; color: #b45309; }
    .diff { margin: 10px 0 0; border: 1px solid #d0d7de; border-radius: 6px; overflow: hidden; background: #ffffff; font: 400 12px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .diff-file-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; padding: 7px 10px; background: #f6f8fa; border-bottom: 1px solid #d0d7de; font-size: 11.5px; }
    .diff-file-path { font-weight: 600; color: #1f2328; word-break: break-all; }
    .diff-file-line { color: #1a4be0; font-weight: 700; }
    .diff-file-chips { display: inline-flex; flex-wrap: wrap; gap: 6px; }
    .diff-chip { display: inline-block; padding: 1px 7px; border-radius: 999px; background: #eaeef2; color: #57606a; font-size: 11px; font-weight: 500; }
    .diff-chip-lang { background: #ddf4ff; color: #0969da; }
    .diff-chip-verbatim { background: #dafbe1; color: #116329; font-weight: 700; }
    .diff-chip-blackbox { background: #fff8c5; color: #9a6700; }
    .diff-body { overflow-x: auto; }
    .diff-line { display: flex; min-width: max-content; white-space: pre; }
    .diff-sign { flex: 0 0 26px; text-align: center; user-select: none; font-weight: 700; padding: 1px 0; border-right: 1px solid rgba(31, 35, 40, 0.08); }
    .diff-code { flex: 1 1 auto; padding: 1px 10px; }
    .diff-hunk { background: #ddf4ff; color: #0969da; font-weight: 600; border-bottom: 1px solid #b6e3ff; }
    .diff-hunk .diff-sign { background: #b6e3ff; color: #0969da; border-left: 3px solid #0969da; }
    .diff-del { background: #ffebe9; color: #82071e; }
    .diff-del .diff-sign { background: #ffd7d5; color: #cf222e; border-left: 3px solid #cf222e; }
    .diff-add { background: #e6ffec; color: #116329; }
    .diff-add .diff-sign { background: #ccffd8; color: #1a7f37; border-left: 3px solid #1a7f37; }
    .diff-meta { background: #f6f8fa; color: #57606a; border-bottom: 1px solid #d0d7de; font-style: italic; }
    .diff-meta .diff-sign { background: #f6f8fa; border-left: 3px solid transparent; }
    .diff-ctx { background: #ffffff; color: #24292f; }
    .diff-ctx .diff-sign { background: #ffffff; color: #6e7781; border-left: 3px solid transparent; }
    .baseline-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 20px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 6px; background: #f8fafc; }
    .baseline-chips { display: inline-flex; flex-wrap: wrap; gap: 6px; }
    .gate-pill { display: inline-block; margin-top: 4px; margin-left: 4px; padding: 2px 7px; border-radius: 999px; font: 700 10.5px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #eaeef2; color: #334155; }
    .gate-new { background: #d92d20; color: #ffffff; }
    .gate-base { background: #e2e8f0; color: #475569; }
    .gate-resolved { background: #dafbe1; color: #116329; }
    .shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; }
    .shot-card { margin: 0; border: 1px solid var(--line); border-radius: 6px; padding: 12px; background: #fafafa; }
    .shot-zoom-btn { position: relative; display: block; width: 100%; padding: 0; border: 0; background: transparent; cursor: zoom-in; text-align: left; border-radius: 4px; overflow: hidden; }
    .shot-zoom-btn:focus-visible { outline: 3px solid var(--blue); outline-offset: 2px; }
    .shot-zoom-hint { position: absolute; right: 8px; bottom: 8px; padding: 4px 9px; border-radius: 999px; background: rgba(17, 17, 17, 0.78); color: #fff; font: 600 11px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; opacity: 0; transition: opacity 140ms ease; pointer-events: none; }
    .shot-zoom-btn:hover .shot-zoom-hint, .shot-zoom-btn:focus-visible .shot-zoom-hint { opacity: 1; }
    .shot-card img, .shot-card video { width: 100%; max-height: 520px; object-fit: contain; display: block; border-radius: 4px; background: #111; }
    .shot-card img { background: transparent; transition: transform 140ms ease; }
    .shot-zoom-btn:hover img { transform: scale(1.01); }
    .shot-card figcaption { margin-top: 8px; color: var(--muted); }
    .shot-card figcaption a { color: var(--blue); text-decoration: none; font-weight: 600; }
    .video-stage { position: relative; width: 100%; border-radius: 4px; overflow: hidden; background: #111; }
    .video-stage video { width: 100%; max-height: 540px; object-fit: contain; display: block; background: #111; }
    .tap-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 2; }
    .video-meta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; }
    .video-meta-actions { display: inline-flex; align-items: center; gap: 12px; }
    .overlay-toggle { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; color: var(--ink); font-weight: 500; }
    .tap-timeline { position: relative; margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px; max-height: 112px; overflow-y: auto; padding-top: 8px; border-top: 1px solid var(--line); }
    .tap-pill { display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border-radius: 999px; border: 1px solid #d0d7de; background: #ffffff; color: #1f2328; font: 500 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; cursor: pointer; transition: background 120ms ease, border-color 120ms ease, color 120ms ease; }
    .tap-pill:hover { border-color: var(--blue); background: #eff6ff; }
    .tap-pill.is-active { background: #d92d20; border-color: #d92d20; color: #ffffff; }
    .tap-pill.is-active .tap-pill-time { color: rgba(255, 255, 255, 0.85); }
    .tap-pill-icon { font-weight: 700; color: #d92d20; }
    .tap-pill-swipe .tap-pill-icon { color: #1a4be0; }
    .tap-pill-back .tap-pill-icon { color: #666666; }
    .tap-pill-precrawl .tap-pill-icon { color: #7c3aed; }
    .tap-pill-deeplink .tap-pill-icon { color: #0d9488; }
    .tap-pill.is-active .tap-pill-icon { color: #ffffff; }
    .tap-pill-time { color: #666666; font-size: 10.5px; }
    .lightbox { position: fixed; inset: 0; z-index: 9999; display: none; flex-direction: column; background: rgba(15, 23, 42, 0.92); backdrop-filter: blur(4px); color: #fff; }
    .lightbox.open { display: flex; }
    .lightbox-bar { flex: 0 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 20px; background: rgba(15, 23, 42, 0.96); border-bottom: 1px solid rgba(255, 255, 255, 0.14); }
    .lightbox-caption { font: 500 12.5px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #e2e8f0; }
    .lightbox-actions { display: inline-flex; align-items: center; gap: 8px; }
    .lb-btn { border: 1px solid rgba(255, 255, 255, 0.24); background: rgba(255, 255, 255, 0.08); color: #fff; border-radius: 6px; padding: 6px 12px; font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; cursor: pointer; }
    .lb-btn:hover { background: rgba(255, 255, 255, 0.18); }
    .lb-btn[aria-pressed="true"] { background: var(--blue); border-color: var(--blue); }
    .lightbox-stage { flex: 1 1 auto; overflow: auto; display: grid; place-items: center; padding: 20px; }
    .lightbox-stage.is-zoomed { display: block; text-align: center; }
    .lightbox-stage img { max-width: 96vw; max-height: calc(100vh - 96px); width: auto; height: auto; border-radius: 6px; box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55); cursor: zoom-in; }
    .lightbox-stage.is-zoomed img { max-width: none; max-height: none; cursor: zoom-out; }
    @media print {
      body { background: #fff; padding: 0; }
      .toolbar, .recordings-section, .shot-zoom-hint, .lightbox { display: none !important; }
      .sheet { border: 0; border-radius: 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="mono muted">TapLint Automated Accessibility Conformance Report (VPAT 2.5 Preview)</div>
    <button class="print-btn" onclick="window.print()">Print / Export PDF</button>
  </div>
  <article class="sheet">
    <header>
      <div>
        <div class="mono muted">taplint.com · ${escapeHtml(report.summary.wcagStandard)}</div>
        <h1>Accessibility Conformance Report</h1>
        <div class="muted">Target: <span class="mono">${escapeHtml(report.target.packageName)}</span> · Android API ${report.environment.androidApi} (${escapeHtml(report.environment.deviceModel)})</div>
      </div>
      <div class="verdict">
        <div class="mono" style="font-weight:700">${report.summary.status}</div>
        <div style="font-size:18px;font-weight:700">Score ${report.summary.readinessScore}/100</div>
        <div class="mono muted">${report.summary.violationsCount} findings (${report.summary.criticalCount} critical)</div>
      </div>
    </header>
    <main>
      <section class="kpis">
        <div><div class="muted">Readiness Score</div><div class="val">${report.summary.readinessScore}/100</div></div>
        <div><div class="muted">Screens Crawled</div><div class="val">${report.summary.totalScreensCrawled}</div></div>
        <div><div class="muted">Clean Screens</div><div class="val">${report.summary.cleanScreens}</div></div>
        <div><div class="muted">Blocking Findings</div><div class="val" style="color:var(--red)">${report.summary.baseline ? report.summary.baseline.blockingCount : report.summary.violationsCount}</div></div>
      </section>
      ${baselineBannerHtml}

      <section>
        <h2>1. Detected WCAG 2.1 Level AA Violations &amp; Compose Diffs</h2>
        <table>
          <thead>
            <tr><th>#</th><th>WCAG Criterion</th><th>Severity</th><th>Violation &amp; Suggested Fix</th><th>Pass</th></tr>
          </thead>
          <tbody>
            ${violationRowsHtml || '<tr><td colspan="5">No automated WCAG 2.1 Level AA violations detected across Pass 1 (1.0x) and Pass 2 (2.0x).</td></tr>'}
          </tbody>
        </table>
      </section>

      ${
        screenshotsHtml
          ? `<section><h2>2. Annotated Visual Evidence</h2><div class="shots">${screenshotsHtml}</div></section>`
          : ''
      }

      ${
        recordingsHtml
          ? `<section class="recordings-section"><h2>${screenshotsHtml ? '3' : '2'}. Crawl Video Replays (Synced Tap Indicators &amp; Timeline)</h2><div class="shots">${recordingsHtml}</div></section>`
          : ''
      }

      <footer class="muted" style="border-top:1px solid var(--line);padding-top:16px;font-size:12px;">
        Generated ${escapeHtml(report.generatedAt)} by <a href="https://github.com/Piedmont-Ridge-Labs/Taplint" target="_blank" rel="noopener noreferrer">TapLint Open Source</a> (Piedmont Ridge Labs) across Pass 1 (1.0x) and Pass 2 (200% font_scale). Scope: ${escapeHtml(report.summary.regulatoryScope.join(' & '))}. Need a full 50-criterion VPAT 2.5 ACR or white-label report? Visit <a href="https://taplint.com" target="_blank" rel="noopener noreferrer">taplint.com</a>.
      </footer>
    </main>
  </article>

  <div id="tl-lightbox" class="lightbox" role="dialog" aria-modal="true" aria-label="Enlarged screenshot preview">
    <div class="lightbox-bar">
      <div id="tl-lb-caption" class="lightbox-caption"></div>
      <div class="lightbox-actions">
        <button id="tl-lb-prev" type="button" class="lb-btn" aria-label="Previous screenshot">← Prev</button>
        <button id="tl-lb-next" type="button" class="lb-btn" aria-label="Next screenshot">Next →</button>
        <button id="tl-lb-zoom" type="button" class="lb-btn" aria-pressed="false">100% Zoom</button>
        <button id="tl-lb-close" type="button" class="lb-btn" aria-label="Close preview">✕ Close</button>
      </div>
    </div>
    <div id="tl-lb-stage" class="lightbox-stage">
      <img id="tl-lb-img" src="" alt="" />
    </div>
  </div>

  <script>
    (function () {
      const triggers = Array.from(document.querySelectorAll('.shot-zoom-btn'));
      if (!triggers.length) return;
      const lb = document.getElementById('tl-lightbox');
      const stage = document.getElementById('tl-lb-stage');
      const lbImg = document.getElementById('tl-lb-img');
      const lbCaption = document.getElementById('tl-lb-caption');
      const btnPrev = document.getElementById('tl-lb-prev');
      const btnNext = document.getElementById('tl-lb-next');
      const btnZoom = document.getElementById('tl-lb-zoom');
      const btnClose = document.getElementById('tl-lb-close');
      let current = 0;
      let zoomed = false;

      function setZoom(nextZoom) {
        zoomed = nextZoom;
        stage.classList.toggle('is-zoomed', zoomed);
        btnZoom.setAttribute('aria-pressed', String(zoomed));
        btnZoom.textContent = zoomed ? 'Fit to Screen' : '100% Zoom';
      }

      function show(idx) {
        current = (idx + triggers.length) % triggers.length;
        const btn = triggers[current];
        const img = btn.querySelector('img');
        lbImg.src = img.src;
        lbImg.alt = img.alt;
        lbCaption.textContent = '(' + (current + 1) + '/' + triggers.length + ') ' + (btn.dataset.caption || '');
        btnPrev.style.display = triggers.length > 1 ? '' : 'none';
        btnNext.style.display = triggers.length > 1 ? '' : 'none';
        setZoom(false);
        lb.classList.add('open');
        document.body.style.overflow = 'hidden';
      }

      function close() {
        lb.classList.remove('open');
        document.body.style.overflow = '';
      }

      triggers.forEach((btn, i) => btn.addEventListener('click', () => show(i)));
      btnPrev.addEventListener('click', () => show(current - 1));
      btnNext.addEventListener('click', () => show(current + 1));
      btnZoom.addEventListener('click', () => setZoom(!zoomed));
      lbImg.addEventListener('click', () => setZoom(!zoomed));
      btnClose.addEventListener('click', close);
      stage.addEventListener('click', (e) => {
        if (e.target === stage) close();
      });
      document.addEventListener('keydown', (e) => {
        if (!lb.classList.contains('open')) return;
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowLeft') show(current - 1);
        else if (e.key === 'ArrowRight') show(current + 1);
        else if (e.key === '+' || e.key === '=' || e.key === '0') setZoom(!zoomed);
      });
    })();

    (function () {
      const RECORDINGS = ${safeRecordingsJson};
      if (!RECORDINGS.length) return;

      function drawRoundedRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
      }

      RECORDINGS.forEach((rec) => {
        const video = document.getElementById('tl-vid-' + rec.idx);
        const canvas = document.getElementById('tl-canvas-' + rec.idx);
        const toggle = document.querySelector('[data-overlay-toggle="' + rec.idx + '"]');
        const pills = Array.from(document.querySelectorAll('.tap-pill[data-rec="' + rec.idx + '"]'));
        if (!video || !canvas) return;
        const ctx = canvas.getContext('2d');
        const timeline = pills.length ? pills[0].closest('.tap-timeline') : null;
        let showOverlay = true;
        let rafId = null;
        let lastActiveIndex = -1;

        function syncCanvasSize() {
          const dpr = window.devicePixelRatio || 1;
          const bw = video.clientWidth || 1;
          const bh = video.clientHeight || 1;
          if (canvas.width !== Math.round(bw * dpr) || canvas.height !== Math.round(bh * dpr)) {
            canvas.width = Math.round(bw * dpr);
            canvas.height = Math.round(bh * dpr);
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          return { bw, bh };
        }

        function drawFrame() {
          const { bw, bh } = syncCanvasSize();
          ctx.clearRect(0, 0, bw, bh);

          const nowMs = video.currentTime * 1000;
          let activeEventIndex = -1;

          // Highlight active pill in timeline
          for (const ev of rec.tapEvents) {
            if (nowMs >= ev.tMs - 200 && nowMs <= ev.tMs + 1150) {
              activeEventIndex = ev.index;
            }
          }
          pills.forEach((p) => {
            p.classList.toggle('is-active', Number(p.dataset.evIndex) === activeEventIndex);
          });
          if (activeEventIndex !== lastActiveIndex) {
            lastActiveIndex = activeEventIndex;
            if (timeline && activeEventIndex !== -1) {
              const activePill = pills.find((p) => Number(p.dataset.evIndex) === activeEventIndex);
              if (activePill) {
                const targetTop = activePill.offsetTop - timeline.clientHeight / 2 + activePill.clientHeight / 2;
                timeline.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
              }
            }
          }

          if (!showOverlay || !rec.tapEvents.length) return;

          const srcW = rec.screenWidthPx || video.videoWidth || 1080;
          const srcH = rec.screenHeightPx || video.videoHeight || 2400;
          const vidW = video.videoWidth || srcW;
          const vidH = video.videoHeight || srcH;
          const scale = Math.min(bw / vidW, bh / vidH);
          const drawW = vidW * scale;
          const drawH = vidH * scale;
          const offsetX = (bw - drawW) / 2;
          const offsetY = (bh - drawH) / 2;

          const mapX = (px) => offsetX + (px / srcW) * drawW;
          const mapY = (py) => offsetY + (py / srcH) * drawH;

          for (const ev of rec.tapEvents) {
            const dt = nowMs - ev.tMs;
            if (dt < -150 || dt > 1150) continue;
            const progress = Math.max(0, Math.min(1, (dt + 150) / 1300));
            const alpha = progress < 0.15 ? progress / 0.15 : Math.max(0, 1 - (progress - 0.15) / 0.85);

            ctx.save();
            ctx.globalAlpha = alpha;

            if (ev.kind === 'swipe' && ev.x2 != null && ev.y2 != null) {
              const x1 = mapX(ev.x);
              const y1 = mapY(ev.y);
              const x2 = mapX(ev.x2);
              const y2 = mapY(ev.y2);
              const curX = x1 + (x2 - x1) * Math.min(1, progress * 1.35);
              const curY = y1 + (y2 - y1) * Math.min(1, progress * 1.35);

              // Blue glowing swipe trail + head dot
              ctx.lineCap = 'round';
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
              ctx.lineWidth = 8;
              ctx.beginPath();
              ctx.moveTo(x1, y1);
              ctx.lineTo(curX, curY);
              ctx.stroke();

              ctx.strokeStyle = '#2563EB';
              ctx.lineWidth = 4;
              ctx.beginPath();
              ctx.moveTo(x1, y1);
              ctx.lineTo(curX, curY);
              ctx.stroke();

              ctx.fillStyle = '#2563EB';
              ctx.beginPath();
              ctx.arc(curX, curY, 9, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 2.5;
              ctx.stroke();

              drawLabelPill(ctx, 'SWIPE · ' + ev.label, offsetX + drawW / 2, offsetY + 26, '#2563EB', offsetX, drawW);
            } else if (ev.kind === 'back') {
              drawLabelPill(ctx, '← BACK · ' + ev.label, offsetX + drawW / 2, offsetY + drawH - 64, '#334155', offsetX, drawW);
            } else if (ev.kind === 'deeplink') {
              drawLabelPill(ctx, '↗ DEEPLINK · ' + ev.label, offsetX + drawW / 2, offsetY + 26, '#0D9488', offsetX, drawW);
            } else if (ev.kind === 'rotate') {
              drawLabelPill(ctx, '↻ ROTATE · ' + ev.label, offsetX + drawW / 2, offsetY + 26, '#D97706', offsetX, drawW);
            } else {
              const cx = mapX(ev.x);
              const cy = mapY(ev.y);
              const ringR = 14 + progress * 34;
              const isFlow = ev.kind === 'precrawl';
              const ringRgb = isFlow ? '124, 58, 237' : '239, 68, 68';
              const strokeHex = isFlow ? '#7C3AED' : '#EF4444';
              const pillHex = isFlow ? '#7C3AED' : '#D92D20';

              // Outer expanding shockwave ring
              ctx.strokeStyle = 'rgba(' + ringRgb + ', 0.95)';
              ctx.lineWidth = 3.5;
              ctx.beginPath();
              ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
              ctx.stroke();

              // Soft aura
              ctx.fillStyle = 'rgba(' + ringRgb + ', 0.24)';
              ctx.beginPath();
              ctx.arc(cx, cy, 18, 0, Math.PI * 2);
              ctx.fill();

              // Crisp dark halo + bullseye + bright white core (visible on light & dark UI)
              ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
              ctx.lineWidth = 5;
              ctx.beginPath();
              ctx.arc(cx, cy, 11, 0, Math.PI * 2);
              ctx.stroke();

              ctx.strokeStyle = strokeHex;
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.arc(cx, cy, 11, 0, Math.PI * 2);
              ctx.stroke();

              ctx.fillStyle = '#FFFFFF';
              ctx.beginPath();
              ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
              ctx.fill();

              const prefix =
                ev.kind === 'onboarding'
                  ? 'INTRO #'
                  : ev.kind === 'dialog'
                    ? 'ALLOW #'
                    : ev.kind === 'precrawl'
                      ? 'AUTH #'
                      : 'TAP #';
              const pillY = cy > offsetY + 56 ? cy - 34 : cy + 36;
              drawLabelPill(ctx, prefix + ev.index + ' · ' + ev.label, cx, pillY, pillHex, offsetX, drawW);
            }
            ctx.restore();
          }
        }

        function drawLabelPill(ctx, text, centerX, centerY, accentColor, minX, frameW) {
          ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          const padX = 10;
          const pillH = 22;
          const textW = ctx.measureText(text).width;
          const pillW = Math.min(frameW - 16, textW + padX * 2 + 10);
          const px = Math.max(minX + 8, Math.min(centerX - pillW / 2, minX + frameW - pillW - 8));
          const py = centerY - pillH / 2;

          drawRoundedRect(ctx, px, py, pillW, pillH, 11);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
          ctx.fill();
          ctx.strokeStyle = accentColor;
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.fillStyle = accentColor;
          ctx.beginPath();
          ctx.arc(px + 9, py + pillH / 2, 3.5, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#FFFFFF';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, px + 17, py + pillH / 2 + 0.5, pillW - 24);
        }

        function tick() {
          drawFrame();
          if (!video.paused && !video.ended) {
            rafId = requestAnimationFrame(tick);
          } else {
            rafId = null;
          }
        }

        video.addEventListener('play', () => {
          if (!rafId) rafId = requestAnimationFrame(tick);
        });
        video.addEventListener('pause', drawFrame);
        video.addEventListener('seeked', drawFrame);
        video.addEventListener('timeupdate', drawFrame);
        video.addEventListener('loadedmetadata', drawFrame);
        window.addEventListener('resize', drawFrame);

        if (toggle) {
          toggle.addEventListener('change', () => {
            showOverlay = toggle.checked;
            drawFrame();
          });
        }

        pills.forEach((pill) => {
          pill.addEventListener('click', () => {
            const targetSec = Math.max(0, Number(pill.dataset.tMs) / 1000);
            video.currentTime = targetSec;
            drawFrame();
          });
        });
      });
    })();
  </script>
</body>
</html>
`;

  const outPath = path.join(outDir, 'audit-report.html');
  fs.writeFileSync(outPath, html, 'utf8');
  return outPath;
}
