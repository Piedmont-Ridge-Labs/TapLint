import fs from 'node:fs';
import path from 'node:path';
import type { SourceLocation, SuggestedPatch } from './types.js';

interface IndexedFile {
  relPath: string;
  lines: string[];
  isXml: boolean;
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.gradle',
  'build',
  'dist',
  '.idea',
  '.cxx',
  'taplint-output',
  'taplint-e2e-output',
]);

const SOURCE_EXTS = new Set(['.kt', '.kts', '.java', '.xml']);

export interface SourceIndex {
  rootDir: string;
  files: IndexedFile[];
}

export function buildSourceIndex(sourceDir: string): SourceIndex {
  const rootDir = path.resolve(sourceDir);
  const files: IndexedFile[] = [];

  if (!fs.existsSync(rootDir)) {
    return { rootDir, files };
  }

  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') && entry.name !== '.github') continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!SOURCE_EXTS.has(ext)) continue;
        // Skip AndroidManifest / build scripts / generated resources
        if (entry.name === 'AndroidManifest.xml' || entry.name.endsWith('.gradle.kts')) continue;
        try {
          const content = fs.readFileSync(fullPath, 'utf8');
          const relPath = path.relative(rootDir, fullPath).split(path.sep).join('/');
          files.push({
            relPath,
            lines: content.split(/\r?\n/),
            isXml: ext === '.xml',
          });
        } catch {
          // skip unreadable file
        }
      }
    }
  }

  walk(rootDir);
  return { rootDir, files };
}

function isCommentLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('<!--')
  );
}

function getRefinePatterns(wcagId: string): RegExp[] {
  if (wcagId.includes('4.1.2')) {
    return [/contentDescription\s*=/, /android:contentDescription\s*=/];
  }
  if (wcagId.includes('2.5')) {
    return [/\.size\s*\(\s*(?:width\s*=\s*)?\d+\.dp/, /android:layout_(?:width|height)\s*=/];
  }
  if (wcagId.includes('1.4.11')) {
    return [/tint\s*=\s*Color\s*\(/i, /(?:app|android):tint\s*=/i, /#[0-9A-Fa-f]{6}/];
  }
  if (wcagId.includes('1.4.3')) {
    return [/color\s*=.*Color\s*\(/i, /android:textColor\s*=/i, /#[0-9A-Fa-f]{6}/];
  }
  if (wcagId.includes('1.4.4')) {
    return [/\.height\s*\(\s*\d+\.dp/, /maxLines\s*=/, /TextOverflow\.Clip/, /android:layout_height\s*=/];
  }
  if (wcagId.includes('1.3.4')) {
    return [/android:screenOrientation\s*=/];
  }
  return [];
}

function refineViolationLine(
  lines: string[],
  anchorIdx: number,
  wcagId: string,
): { line: number; matched: boolean } {
  const start = Math.max(0, anchorIdx - 4);
  const end = Math.min(lines.length - 1, anchorIdx + 14);
  const patterns = getRefinePatterns(wcagId);

  for (const re of patterns) {
    for (let i = start; i <= end; i++) {
      if (isCommentLine(lines[i])) continue;
      if (re.test(lines[i])) {
        return { line: i + 1, matched: true };
      }
    }
  }
  return { line: anchorIdx + 1, matched: false };
}

function pickCompliantHex(measured?: string): string {
  const bgMatch = measured?.match(/on\s+#([0-9A-Fa-f]{6})/i);
  if (!bgMatch) return '595959';
  const hex = bgMatch[1];
  const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
  const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
  const b = Number.parseInt(hex.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return luminance < 0.35 ? 'FFFFFF' : '595959';
}

function toSafeResourceSuffix(resourceId?: string): string {
  const clean = (resourceId ?? 'action_label')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'action_label';
}

function sanitizeLineReplacement(rawLine: string, wcagId: string, resourceId?: string, measured?: string): string[] | undefined {
  if (isCommentLine(rawLine)) return undefined;
  const indent = rawLine.match(/^(\s*)/)?.[1] ?? '';

  if (wcagId.includes('4.1.2')) {
    const suffix = toSafeResourceSuffix(resourceId);
    if (/android:contentDescription\s*=\s*"[^"]*"/.test(rawLine)) {
      return [
        rawLine.replace(
          /android:contentDescription\s*=\s*"[^"]*"/,
          `android:contentDescription="@string/cd_${suffix}"`,
        ),
      ];
    }
    if (/contentDescription\s*=\s*(?:null|if\s*\([^)]+\)\s*[^,]+else\s*null)/.test(rawLine)) {
      const hasComma = rawLine.trimEnd().endsWith(',');
      return [
        `${indent}contentDescription = stringResource(R.string.cd_${suffix})${hasComma ? ',' : ''}`,
      ];
    }
    return undefined;
  }

  if (wcagId.includes('2.5')) {
    if (/\.size\s*\(\s*(?:width\s*=\s*)?\d+\.dp/.test(rawLine)) {
      return [
        `${indent}.minimumInteractiveComponentSize()`,
        `${indent}.sizeIn(minWidth = 48.dp, minHeight = 48.dp)`,
      ];
    }
    if (/android:layout_(?:width|height)\s*=\s*"\d+dp"/.test(rawLine)) {
      const replaced = rawLine
        .replace(/android:layout_width\s*=\s*"\d+dp"/, 'android:minWidth="48dp"')
        .replace(/android:layout_height\s*=\s*"\d+dp"/, 'android:minHeight="48dp"');
      return [replaced];
    }
    return undefined;
  }

  if (wcagId.includes('1.4.11')) {
    const safeHex = pickCompliantHex(measured);
    if (/(?:app|android):tint\s*=\s*"#[0-9A-Fa-f]{6}"/.test(rawLine)) {
      return [
        rawLine.replace(
          /((?:app|android):tint\s*=\s*)"#[0-9A-Fa-f]{6}"/,
          `$1"#${safeHex}"`,
        ),
      ];
    }
    if (/tint\s*=\s*Color\s*\([^)]+\)/.test(rawLine)) {
      const hasComma = rawLine.trimEnd().endsWith(',');
      return [`${indent}tint = Color(0xFF${safeHex})${hasComma ? ',' : ''} // >= 3.0:1 WCAG 1.4.11`];
    }
    return undefined;
  }

  if (wcagId.includes('1.4.3')) {
    const safeHex = pickCompliantHex(measured);
    if (/android:textColor\s*=\s*"#[0-9A-Fa-f]{6}"/.test(rawLine)) {
      return [
        rawLine.replace(
          /(android:textColor\s*=\s*)"#[0-9A-Fa-f]{6}"/,
          `$1"#${safeHex}"`,
        ),
      ];
    }
    if (/color\s*=\s*(?:Color\s*\([^)]+\)|if\s*\([^)]+\)\s*Color\([^)]+\)\s*else\s*Color\([^)]+\))/.test(rawLine)) {
      const hasComma = rawLine.trimEnd().endsWith(',');
      return [`${indent}color = Color(0xFF${safeHex})${hasComma ? ',' : ''} // >= 4.5:1 WCAG AA`];
    }
    return undefined;
  }

  if (wcagId.includes('1.4.4')) {
    if (/\.height\s*\(\s*\d+\.dp\s*\)/.test(rawLine)) {
      return [`${indent}.defaultMinSize(minHeight = 48.dp)`];
    }
    if (/android:layout_height\s*=\s*"\d+dp"/.test(rawLine)) {
      const hadSelfClose = rawLine.trimEnd().endsWith('/>');
      const attrValReplaced = rawLine
        .replace(/android:layout_height\s*=\s*"\d+dp"/, 'android:layout_height="wrap_content"')
        .replace(/\s*\/>\s*$/, '');
      return [
        attrValReplaced,
        `${indent}android:minHeight="48dp"${hadSelfClose ? ' />' : ''}`,
      ];
    }
    if (/maxLines\s*=/.test(rawLine)) {
      const hasComma = rawLine.trimEnd().endsWith(',');
      return [`${indent}maxLines = Int.MAX_VALUE${hasComma ? ',' : ''}`];
    }
    if (/overflow\s*=.*TextOverflow\.Clip/.test(rawLine) || /^\s*softWrap\s*=/.test(rawLine)) {
      const hasComma = rawLine.trimEnd().endsWith(',');
      if (rawLine.includes('softWrap')) {
        return [`${indent}softWrap = true${hasComma ? ',' : ''}`];
      }
      return [`${indent}overflow = TextOverflow.Visible${hasComma ? ',' : ''}`];
    }
    return undefined;
  }

  if (wcagId.includes('1.3.4') && /android:screenOrientation\s*=\s*"[^"]*"/.test(rawLine)) {
    return [
      rawLine.replace(
        /android:screenOrientation\s*=\s*"[^"]*"/,
        'android:screenOrientation="unspecified"',
      ),
    ];
  }

  return undefined;
}

export function buildVerbatimSourceDiff(
  file: IndexedFile,
  targetLine1Based: number,
  params: { wcagId: string; resourceId?: string; measured?: string; checkClass?: string },
): { diff: string; startLine: number; endLine: number; suggestedPatch: SuggestedPatch } | undefined {
  const lineIdx = Math.max(0, Math.min(file.lines.length - 1, targetLine1Based - 1));
  const startIdx = Math.max(0, lineIdx - 2);
  let endIdx = Math.min(file.lines.length - 1, lineIdx + 3);

  // For Compose WCAG 1.4.4 Button blocks, also sweep nearby Text(maxLines/overflow) lines in the same Button
  if (params.wcagId.includes('1.4.4') && !file.isXml) {
    const scanMax = Math.min(file.lines.length - 1, lineIdx + 22);
    for (let i = lineIdx + 1; i <= scanMax; i++) {
      if (/TextOverflow\.Clip|maxLines\s*=|softWrap\s*=/.test(file.lines[i])) {
        endIdx = Math.max(endIdx, Math.min(file.lines.length - 1, i + 1));
      }
    }
  }

  const windowLines = file.lines.slice(startIdx, endIdx + 1);
  // Dedent uniformly by minimum non-empty indentation in the window so diffs read cleanly
  const minIndent = windowLines
    .filter((l) => l.trim().length > 0)
    .reduce((min, l) => Math.min(min, l.match(/^(\s*)/)?.[1].length ?? 0), Number.POSITIVE_INFINITY);
  const dedentBy = Number.isFinite(minIndent) ? minIndent : 0;

  const hunkLines: string[] = [];
  const rawReplacementsByIdx = new Map<number, string[]>();
  let firstPatchedIdx = -1;
  let lastPatchedIdx = -1;
  let replacedCount = 0;

  for (let i = startIdx; i <= endIdx; i++) {
    const rawLine = file.lines[i];
    const baseIndent = rawLine.slice(0, Math.min(dedentBy, rawLine.length));
    const dedented = rawLine.slice(dedentBy);
    // For non-1.4.4 checks only rewrite the refined violation line (avoid rewriting clean lines in same block)
    const allowPatchThisLine =
      params.wcagId.includes('1.4.4') || i === lineIdx;
    const replacement = allowPatchThisLine
      ? sanitizeLineReplacement(dedented, params.wcagId, params.resourceId, params.measured)
      : undefined;

    if (replacement) {
      replacedCount++;
      if (firstPatchedIdx === -1) firstPatchedIdx = i;
      lastPatchedIdx = i;
      rawReplacementsByIdx.set(
        i,
        replacement.map((addLine) => `${baseIndent}${addLine}`),
      );
      hunkLines.push(`-${dedented}`);
      for (const addLine of replacement) {
        hunkLines.push(`+${addLine}`);
      }
    } else {
      hunkLines.push(` ${dedented}`);
    }
  }

  if (replacedCount === 0 || firstPatchedIdx === -1 || lastPatchedIdx === -1) {
    return undefined;
  }

  const suggestedLines: string[] = [];
  for (let i = firstPatchedIdx; i <= lastPatchedIdx; i++) {
    const replaced = rawReplacementsByIdx.get(i);
    if (replaced) {
      suggestedLines.push(...replaced);
    } else {
      suggestedLines.push(file.lines[i]);
    }
  }

  const oldCount = endIdx - startIdx + 1;
  const newCount = hunkLines.filter((l) => !l.startsWith('-')).length;
  const startLine = startIdx + 1;
  const endLine = endIdx + 1;
  const diff = [`@@ -${startLine},${oldCount} +${startLine},${newCount} @@`, ...hunkLines].join('\n');

  return {
    diff,
    startLine,
    endLine,
    suggestedPatch: {
      startLine: firstPatchedIdx + 1,
      endLine: lastPatchedIdx + 1,
      code: suggestedLines.join('\n'),
    },
  };
}

function resolveCandidateInIndex(
  files: IndexedFile[],
  matcher: (line: string) => boolean,
  matchedBy: SourceLocation['matchedBy'],
  params: { wcagId: string; resourceId?: string; measured?: string; checkClass?: string },
): SourceLocation | undefined {
  let fallback: { file: IndexedFile; line: number } | undefined;

  for (const file of files) {
    for (let i = 0; i < file.lines.length; i++) {
      if (!matcher(file.lines[i])) continue;
      const refined = refineViolationLine(file.lines, i, params.wcagId);
      if (refined.matched) {
        const verbatim = buildVerbatimSourceDiff(file, refined.line, params);
        return {
          filePath: file.relPath,
          line: refined.line,
          ...(verbatim
            ? {
                endLine: verbatim.endLine,
                verbatimDiff: verbatim.diff,
                suggestedPatch: verbatim.suggestedPatch,
              }
            : {}),
          isXml: file.isXml,
          matchedBy,
        };
      }
      if (!fallback) {
        fallback = { file, line: refined.line };
      }
    }
  }

  if (!fallback) return undefined;
  const verbatim = buildVerbatimSourceDiff(fallback.file, fallback.line, params);
  return {
    filePath: fallback.file.relPath,
    line: fallback.line,
    ...(verbatim
      ? {
          endLine: verbatim.endLine,
          verbatimDiff: verbatim.diff,
          suggestedPatch: verbatim.suggestedPatch,
        }
      : {}),
    isXml: fallback.file.isXml,
    matchedBy,
  };
}

export function resolveViolationSource(
  index: SourceIndex | undefined,
  params: {
    resourceId?: string;
    text?: string;
    contentDescription?: string;
    wcagId: string;
    measured?: string;
    checkClass?: string;
  },
): SourceLocation | undefined {
  if (!index || index.files.length === 0) return undefined;
  const { resourceId, text, contentDescription } = params;

  // 1. Exact resourceId / Compose testTag / XML @+id match (scoring all occurrences to bypass cleanMode/comment branches)
  const cleanId = (resourceId ?? '').trim();
  if (cleanId && cleanId !== 'content' && cleanId !== 'action_bar_root') {
    const idNeedles = [
      `testTag("${cleanId}")`,
      `@+id/${cleanId}"`,
      `R.id.${cleanId}`,
      `"${cleanId}"`,
    ];
    for (const needle of idNeedles) {
      const hit = resolveCandidateInIndex(
        index.files,
        (l) => !isCommentLine(l) && l.includes(needle),
        'resourceId',
        params,
      );
      if (hit) return hit;
    }
  }

  // 2. Visible text literal match
  const cleanText = (text ?? '').trim();
  if (cleanText.length >= 10) {
    const snippet = cleanText.slice(0, 32);
    const hit = resolveCandidateInIndex(
      index.files,
      (l) => !isCommentLine(l) && l.includes(snippet),
      'text',
      params,
    );
    if (hit) return hit;
  }

  // 3. contentDescription literal match
  const cleanDesc = (contentDescription ?? '').trim();
  if (cleanDesc.length >= 6) {
    const hit = resolveCandidateInIndex(
      index.files,
      (l) => !isCommentLine(l) && l.includes(`"${cleanDesc}"`),
      'contentDescription',
      params,
    );
    if (hit) return hit;
  }

  return undefined;
}
