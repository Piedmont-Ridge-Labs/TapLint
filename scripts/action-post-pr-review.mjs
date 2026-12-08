import fs from 'node:fs';
import path from 'node:path';

export const SUMMARY_MARKER = '<!-- taplint-wcag-report -->';
export const INLINE_MARKER = '<!-- taplint-inline-comment -->';

/**
 * Parse unified diff hunk headers to collect all 1-based RIGHT-side line numbers
 * visible in a GitHub Pull Request file diff.
 */
export function parsePatchRightLines(patch) {
  const validLines = new Set();
  if (!patch) return validLines;

  const lines = String(patch).split(/\r?\n/);
  let currentRightLine = 0;
  let inHunk = false;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (hunkMatch) {
      currentRightLine = Number.parseInt(hunkMatch[1], 10);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith('\\')) continue;
    if (line.startsWith('-')) continue;
    validLines.add(currentRightLine);
    currentRightLine += 1;
  }

  return validLines;
}

function normalizePosixPath(p) {
  return String(p || '')
    .replaceAll('\\', '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

/**
 * Resolve a violation's repo-root-relative path using report.target.sourceRootPrefix
 * or TAPLINT_SOURCE_DIR fallback.
 */
export function resolveViolationRepoPath(violation, report, fallbackSourceDir = '') {
  const relFile = normalizePosixPath(violation?.sourceLocation?.filePath);
  if (!relFile) return undefined;

  const rawPrefix = report?.target?.sourceRootPrefix || fallbackSourceDir || '';
  const cleanPrefix = normalizePosixPath(rawPrefix);
  if (!cleanPrefix || cleanPrefix === '.') return relFile;
  if (relFile === cleanPrefix || relFile.startsWith(`${cleanPrefix}/`)) {
    return relFile;
  }
  return `${cleanPrefix}/${relFile}`;
}

function areAllLinesInDiff(diffLines, startLine, endLine) {
  if (!diffLines || diffLines.size === 0) return false;
  for (let ln = startLine; ln <= endLine; ln += 1) {
    if (!diffLines.has(ln)) return false;
  }
  return true;
}

function formatInlineSuggestionBody(v) {
  const patch = v.sourceLocation?.suggestedPatch;
  const header = `${INLINE_MARKER}\n**[TapLint #${v.id}] ${v.severity} · \`${v.wcagId}\` — ${v.title}**`;
  const details = `- **Check:** \`${v.checkEngine}\`\n- **Measured:** \`${v.measured}\`\n- **Required:** \`${v.required}\`\n- **Screenshot:** \`${v.annotatedScreenshotFile}\``;

  if (patch && patch.code) {
    return `${header}\n\n${details}\n\n\`\`\`suggestion\n${patch.code}\n\`\`\``;
  }

  return `${header}\n\n${details}\n\n\`\`\`diff\n${v.composeDiff}\n\`\`\``;
}

/**
 * Format compact `<details>` blocks for violations that could not be anchored inline
 * (e.g. legacy files untouched by this PR).
 */
export function formatFallbackDetailsSection(violations, packageName) {
  if (!violations || violations.length === 0) return '';

  const blocks = violations.map((v) => {
    const locBadge = v.sourceLocation
      ? `<code>${v.sourceLocation.filePath}:${v.sourceLocation.line}</code>`
      : `<code>${packageName}:id/${v.resourceTag}</code>`;
    const patchKind = v.diffSource === 'verbatim' ? 'Verbatim source patch' : 'Suggested patch';
    return `<details>
<summary><strong>#${v.id} ${v.wcagId}</strong> — ${v.title} (${locBadge})</summary>

- **Source:** ${v.sourceLocation ? `\`${v.sourceLocation.filePath}:${v.sourceLocation.line}\` (${patchKind})` : `\`${packageName}:id/${v.resourceTag}\` *(outside PR diff)*`}
- **Check:** \`${v.checkEngine}\`
- **Measured:** \`${v.measured}\`
- **Required:** \`${v.required}\`
- **Annotated screenshot:** \`${v.annotatedScreenshotFile}\`

\`\`\`diff
${v.composeDiff}
\`\`\`
</details>`;
  });

  return `\n#### Findings Outside This PR Diff\n\n${blocks.join('\n\n')}\n`;
}

/**
 * Partition active findings into GitHub PR inline review comments vs out-of-diff fallback list.
 */
export function buildInlineReviewComments(report, diffLinesByPath, options = {}) {
  const fallbackSourceDir = options.fallbackSourceDir || '';
  const hasBaseline = Boolean(report?.summary?.baseline);
  const inlineComments = [];
  const outOfDiffViolations = [];

  for (const v of report?.violations || []) {
    if (hasBaseline && v.baselineStatus !== 'new') {
      continue;
    }

    const repoPath = resolveViolationRepoPath(v, report, fallbackSourceDir);
    const diffLines = repoPath ? diffLinesByPath.get(repoPath) : undefined;
    const patch = v.sourceLocation?.suggestedPatch;

    if (
      repoPath &&
      diffLines &&
      patch &&
      patch.startLine >= 1 &&
      patch.endLine >= patch.startLine &&
      areAllLinesInDiff(diffLines, patch.startLine, patch.endLine)
    ) {
      const comment = {
        path: repoPath,
        line: patch.endLine,
        side: 'RIGHT',
        ...(patch.startLine < patch.endLine
          ? { start_line: patch.startLine, start_side: 'RIGHT' }
          : {}),
        body: formatInlineSuggestionBody(v),
      };
      inlineComments.push(comment);
      continue;
    }

    const fallbackLine = v.sourceLocation?.line;
    if (repoPath && diffLines && fallbackLine && diffLines.has(fallbackLine)) {
      inlineComments.push({
        path: repoPath,
        line: fallbackLine,
        side: 'RIGHT',
        body: formatInlineSuggestionBody({
          ...v,
          sourceLocation: { ...v.sourceLocation, suggestedPatch: undefined },
        }),
      });
      continue;
    }

    outOfDiffViolations.push(v);
  }

  return { inlineComments, outOfDiffViolations };
}

/**
 * Entry point called from action.yml via actions/github-script@v7.
 */
export async function postTapLintPrReview({
  github,
  context,
  core,
  outDir = 'taplint-output',
  sourceDir = '',
  postInlineComments = true,
}) {
  const mdPath = path.join(outDir, 'pr-comment.md');
  const reportPath = path.join(outDir, 'report.json');

  if (!fs.existsSync(mdPath)) {
    core.warning(`Missing PR comment markdown at ${mdPath}; skipping.`);
    return;
  }

  const owner = context.repo.owner;
  const repo = context.repo.repo;
  const pullNumber = context.issue.number;
  const commitId = context.payload?.pull_request?.head?.sha;

  const report = fs.existsSync(reportPath)
    ? JSON.parse(fs.readFileSync(reportPath, 'utf8'))
    : undefined;

  let inlinePostedCount = 0;
  let outOfDiffViolations = [];

  if (postInlineComments && report && commitId) {
    try {
      const prFiles = await github.paginate(github.rest.pulls.listFiles, {
        owner,
        repo,
        pull_number: pullNumber,
        per_page: 100,
      });

      const diffLinesByPath = new Map();
      for (const file of prFiles) {
        if (file.patch) {
          diffLinesByPath.set(normalizePosixPath(file.filename), parsePatchRightLines(file.patch));
        }
      }

      // Clean up prior TapLint inline review comments so re-pushes never leave stale noise
      const existingReviewComments = await github.paginate(github.rest.pulls.listReviewComments, {
        owner,
        repo,
        pull_number: pullNumber,
        per_page: 100,
      });
      for (const oldComment of existingReviewComments) {
        if (oldComment.body && oldComment.body.includes(INLINE_MARKER)) {
          await github.rest.pulls.deleteReviewComment({
            owner,
            repo,
            comment_id: oldComment.id,
          });
        }
      }

      const partitioned = buildInlineReviewComments(report, diffLinesByPath, {
        fallbackSourceDir: sourceDir,
      });
      outOfDiffViolations = partitioned.outOfDiffViolations;

      if (partitioned.inlineComments.length > 0) {
        await github.rest.pulls.createReview({
          owner,
          repo,
          pull_number: pullNumber,
          commit_id: commitId,
          event: 'COMMENT',
          body: `TapLint detected **${partitioned.inlineComments.length}** WCAG 2.1 Level AA violation(s) on lines changed in this PR. Review each inline comment in **Files changed** to apply the 1-click fix.`,
          comments: partitioned.inlineComments,
        });
        inlinePostedCount = partitioned.inlineComments.length;
        core.info(`[taplint-pr-review] Posted ${inlinePostedCount} inline PR review comment(s).`);
      }
    } catch (err) {
      core.warning(
        `[taplint-pr-review] Could not post inline PR review comments (${err?.message || err}); keeping all findings in summary comment.`,
      );
      outOfDiffViolations = report.violations || [];
    }
  } else if (report) {
    outOfDiffViolations = report.violations || [];
  }

  let summaryBody = `${SUMMARY_MARKER}\n${fs.readFileSync(mdPath, 'utf8')}`;
  if (inlinePostedCount > 0) {
    summaryBody += `\n> Posted **${inlinePostedCount}** inline review comment(s) with 1-click commit suggestions directly on matching lines in **Files changed**.\n`;
  }
  if (outOfDiffViolations.length > 0) {
    summaryBody += formatFallbackDetailsSection(
      outOfDiffViolations,
      report?.target?.packageName || 'app',
    );
  }

  const issueComments = await github.paginate(github.rest.issues.listComments, {
    owner,
    repo,
    issue_number: pullNumber,
    per_page: 100,
  });
  const existing = issueComments.find((c) => c.body && c.body.includes(SUMMARY_MARKER));
  if (existing) {
    await github.rest.issues.updateComment({
      owner,
      repo,
      comment_id: existing.id,
      body: summaryBody,
    });
  } else {
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: pullNumber,
      body: summaryBody,
    });
  }
}
