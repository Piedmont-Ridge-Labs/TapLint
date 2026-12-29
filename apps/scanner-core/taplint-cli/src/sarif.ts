import fs from 'node:fs';
import path from 'node:path';
import type { AnnotatedViolation, TapLintReport } from './types.js';

interface SarifRule {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  helpUri: string;
  properties: {
    tags: string[];
    precision: string;
    'problem.severity': string;
  };
}

function toSarifRuleId(wcagId: string): string {
  const codeMatch = wcagId.match(/(\d+\.\d+\.\d+)/);
  if (codeMatch) return `TAPLINT-WCAG-${codeMatch[1]}`;
  if (wcagId.includes('Android 48dp')) return 'TAPLINT-ANDROID-TOUCH-TARGET-48DP';
  return 'TAPLINT-WCAG-AA';
}

function wcagHelpUri(wcagId: string): string {
  if (wcagId.includes('4.1.2')) return 'https://www.w3.org/WAI/WCAG21/Understanding/name-role-value.html';
  if (wcagId.includes('2.5.8')) return 'https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html';
  if (wcagId.includes('2.5.5')) return 'https://www.w3.org/WAI/WCAG21/Understanding/target-size.html';
  if (wcagId.includes('Android 48dp')) return 'https://support.google.com/accessibility/android/answer/7101858';
  if (wcagId.includes('1.4.11')) return 'https://www.w3.org/WAI/WCAG21/Understanding/non-text-contrast.html';
  if (wcagId.includes('1.4.3')) return 'https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html';
  if (wcagId.includes('1.4.4')) return 'https://www.w3.org/WAI/WCAG21/Understanding/resize-text.html';
  if (wcagId.includes('1.3.4')) return 'https://www.w3.org/WAI/WCAG21/Understanding/orientation.html';
  if (wcagId.includes('2.4.6')) return 'https://www.w3.org/WAI/WCAG21/Understanding/headings-and-labels.html';
  if (wcagId.includes('2.4.3')) return 'https://www.w3.org/WAI/WCAG21/Understanding/focus-order.html';
  return 'https://www.w3.org/TR/WCAG21/';
}

function buildRule(v: AnnotatedViolation): SarifRule {
  const ruleId = toSarifRuleId(v.wcagId);
  const isAndroidOnly = ruleId === 'TAPLINT-ANDROID-TOUCH-TARGET-48DP';
  return {
    id: ruleId,
    name: v.wcagName.replace(/[^A-Za-z0-9]/g, '') || ruleId,
    shortDescription: {
      text: `${v.wcagId} — ${v.wcagName}`,
    },
    fullDescription: {
      text: isAndroidOnly
        ? `Automated Android platform guideline check via ${v.checkEngine}. Required: ${v.required}.`
        : `Automated Android accessibility check via ${v.checkEngine}. Required: ${v.required}.`,
    },
    helpUri: wcagHelpUri(v.wcagId),
    properties: {
      tags: isAndroidOnly
        ? ['accessibility', 'android', 'android-touch-target']
        : ['accessibility', 'wcag', 'android', 'ada-title-ii'],
      precision: 'high',
      'problem.severity':
        v.severity === 'Critical' ? 'error' : v.severity === 'Serious' ? 'warning' : 'recommendation',
    },
  };
}

function normalizeUri(filePath: string, prefix?: string): string {
  const clean = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!prefix) return clean;
  const cleanPrefix = prefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleanPrefix || clean.startsWith(`${cleanPrefix}/`)) return clean;
  return `${cleanPrefix}/${clean}`;
}

export function buildSarifDocument(
  report: TapLintReport,
  options: { sourceRootPrefix?: string } = {},
): Record<string, unknown> {
  const rulesMap = new Map<string, SarifRule>();
  for (const v of report.violations) {
    const rid = toSarifRuleId(v.wcagId);
    if (!rulesMap.has(rid)) {
      rulesMap.set(rid, buildRule(v));
    }
  }

  const results = report.violations.map((v) => {
    const ruleId = toSarifRuleId(v.wcagId);
    const artifactUri = v.sourceLocation
      ? normalizeUri(v.sourceLocation.filePath, options.sourceRootPrefix)
      : path.basename(report.target.apkPath || 'app.apk');

    const physicalLocation: Record<string, unknown> = {
      artifactLocation: { uri: artifactUri },
    };
    if (v.sourceLocation) {
      physicalLocation.region = {
        startLine: v.sourceLocation.line,
        ...(v.sourceLocation.endLine && v.sourceLocation.endLine >= v.sourceLocation.line
          ? { endLine: v.sourceLocation.endLine }
          : {}),
      };
    }

    const detailParts = [
      v.title,
      v.targetLabel ? `Target: ${v.targetLabel}` : undefined,
      `Measured: ${v.measured}`,
      `Required: ${v.required}`,
      `Detected in: ${v.passDetected} on screen "${v.screenLabel}"`,
    ].filter(Boolean);

    const entry: Record<string, unknown> = {
      ruleId,
      level: v.severity === 'Critical' ? 'error' : v.severity === 'Serious' ? 'warning' : 'note',
      message: { text: detailParts.join(' · ') },
      locations: [{ physicalLocation }],
      ...(v.fingerprint
        ? { partialFingerprints: { 'taplint/v1': v.fingerprint } }
        : {}),
      properties: {
        id: v.id,
        wcagId: v.wcagId,
        severity: v.severity,
        baselineStatus: v.baselineStatus ?? 'new',
        diffSource: v.diffSource ?? 'template',
        screenLabel: v.screenLabel,
        annotatedScreenshotFile: v.annotatedScreenshotFile,
      },
    };

    if (v.baselineStatus === 'existing') {
      entry.suppressions = [
        {
          kind: 'inSource',
          justification: 'Tracked in TapLint baseline report',
        },
      ];
    }

    return entry;
  });

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'TapLint',
            fullName: 'TapLint Automated Android WCAG 2.1 Level AA Scanner',
            version: '0.1.0',
            informationUri: 'https://taplint.com',
            rules: Array.from(rulesMap.values()),
          },
        },
        results,
      },
    ],
  };
}

export function writeSarifReport(
  outDir: string,
  report: TapLintReport,
  options: { sourceRootPrefix?: string } = {},
): string {
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'taplint.sarif');
  const sarif = buildSarifDocument(report, options);
  fs.writeFileSync(outPath, JSON.stringify(sarif, null, 2), 'utf8');
  return outPath;
}
