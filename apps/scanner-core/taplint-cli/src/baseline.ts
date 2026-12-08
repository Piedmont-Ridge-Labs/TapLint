import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AnnotatedViolation, BaselineSummary, FailOnLevel, TapLintReport } from './types.js';

function isGenericTag(tag: string, simpleClass: string): boolean {
  const normalized = tag.trim().toLowerCase();
  return !normalized || normalized === 'node' || normalized === simpleClass.toLowerCase();
}

export function computeViolationFingerprint(
  v: Pick<AnnotatedViolation, 'wcagId' | 'resourceTag' | 'className' | 'targetLabel' | 'screenLabel'>,
): string {
  const simpleClass = (v.className.split('.').pop() || 'View').trim();
  const namedTag = isGenericTag(v.resourceTag, simpleClass) ? '' : v.resourceTag.trim();
  const secondaryHint = namedTag
    ? ''
    : (v.targetLabel || v.screenLabel || '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 64);

  const canonical = `${v.wcagId.trim()}|${namedTag}|${simpleClass}|${secondaryHint}`;
  const hex = createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16);
  return `tl_${hex}`;
}

export function parseFailOnLevel(raw?: string): FailOnLevel {
  const norm = (raw ?? 'any').trim().toLowerCase();
  if (norm === 'any' || norm === 'serious' || norm === 'critical') {
    return norm;
  }
  throw new Error(`Invalid --fail-on level "${raw}". Expected one of: any, serious, critical.`);
}

export function matchesFailOn(severity: string, failOn: FailOnLevel): boolean {
  if (failOn === 'any') return true;
  if (failOn === 'serious') return severity === 'Critical' || severity === 'Serious';
  return severity === 'Critical';
}

export function loadBaselineFingerprints(baselinePath: string): Set<string> {
  const resolved = path.resolve(baselinePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Baseline report not found at ${resolved}`);
  }
  const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as
    | Partial<TapLintReport>
    | { fingerprints?: string[] };

  const out = new Set<string>();
  if (Array.isArray((parsed as { fingerprints?: string[] }).fingerprints)) {
    for (const fp of (parsed as { fingerprints: string[] }).fingerprints) {
      if (typeof fp === 'string' && fp.trim()) {
        out.add(fp.trim());
      }
    }
    return out;
  }

  const violations = (parsed as Partial<TapLintReport>).violations;
  if (!Array.isArray(violations)) {
    throw new Error(`Invalid baseline file at ${resolved}: expected TapLint report JSON with violations[].`);
  }
  for (const v of violations) {
    out.add(v.fingerprint || computeViolationFingerprint(v));
  }
  return out;
}

export function applyBaselineAndFailPolicy(
  violations: AnnotatedViolation[],
  options: { baselinePath?: string; failOn?: FailOnLevel },
): {
  violations: AnnotatedViolation[];
  baseline?: BaselineSummary;
  blockingCount: number;
} {
  const failOn: FailOnLevel = options.failOn ?? 'any';

  if (!options.baselinePath) {
    const updated = violations.map((v, idx) => ({
      ...v,
      id: idx + 1,
      fingerprint: v.fingerprint || computeViolationFingerprint(v),
      baselineStatus: 'new' as const,
    }));
    const blockingCount = updated.filter((v) => matchesFailOn(v.severity, failOn)).length;
    return {
      violations: updated,
      blockingCount,
    };
  }

  const baselineSet = loadBaselineFingerprints(options.baselinePath);
  const currentFingerprints = new Set<string>();

  const tagged = violations.map((v) => {
    const fingerprint = v.fingerprint || computeViolationFingerprint(v);
    currentFingerprints.add(fingerprint);
    const baselineStatus: 'new' | 'existing' = baselineSet.has(fingerprint) ? 'existing' : 'new';
    return {
      ...v,
      fingerprint,
      baselineStatus,
    };
  });

  // Sort new regressions first so red boxes #1..#K highlight newly introduced issues first
  tagged.sort((a, b) => {
    if (a.baselineStatus !== b.baselineStatus) {
      return a.baselineStatus === 'new' ? -1 : 1;
    }
    return a.id - b.id;
  });

  const reindexed = tagged.map((v, idx) => ({
    ...v,
    id: idx + 1,
  }));

  const newViolations = reindexed.filter((v) => v.baselineStatus === 'new');
  const existingCount = reindexed.length - newViolations.length;
  let resolvedCount = 0;
  for (const fp of baselineSet) {
    if (!currentFingerprints.has(fp)) {
      resolvedCount++;
    }
  }
  const blockingCount = newViolations.filter((v) => matchesFailOn(v.severity, failOn)).length;

  return {
    violations: reindexed,
    blockingCount,
    baseline: {
      baselinePath: options.baselinePath,
      failOn,
      newCount: newViolations.length,
      existingCount,
      resolvedCount,
      blockingCount,
    },
  };
}
