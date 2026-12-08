import fs from 'node:fs';
import path from 'node:path';
import type { PreCrawlRecipe, PreCrawlStep, ResolvedPreCrawlPayload } from './types.js';

const SECRET_HINT_RE = /pass(word|code)?|secret|token|pin|otp|api[_-]?key|auth/i;

function resolveEnvTemplates(raw: string, env: NodeJS.ProcessEnv, stepLabel: string): { resolved: string; usedEnv: string[] } {
  const usedEnv: string[] = [];
  const resolved = raw.replace(/\$\{([A-Z0-9_]+)\}/gi, (_match, varName: string) => {
    const val = env[varName];
    if (val == null || val === '') {
      throw new Error(`Missing required environment variable ${varName} for ${stepLabel}.`);
    }
    usedEnv.push(varName);
    return val;
  });
  return { resolved, usedEnv };
}

export interface LoadedPreCrawl {
  payload: ResolvedPreCrawlPayload;
  redactedSummary: string[];
}

export function parseSeedDeepLinks(rawFlag?: string): string[] {
  if (!rawFlag) return [];
  return rawFlag
    .split(',')
    .map((u) => u.trim())
    .filter((u) => u.length > 0);
}

export function loadAndResolvePreCrawl(options: {
  recipePath?: string;
  cliSeedDeepLinks?: string[];
  env?: NodeJS.ProcessEnv;
}): LoadedPreCrawl | undefined {
  const { recipePath, cliSeedDeepLinks = [], env = process.env } = options;

  let recipe: PreCrawlRecipe | undefined;
  if (recipePath) {
    const resolvedPath = path.resolve(recipePath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`Pre-crawl recipe file not found: ${resolvedPath}`);
    }
    const parsed = JSON.parse(fs.readFileSync(resolvedPath, 'utf8')) as PreCrawlRecipe;
    if (!parsed || !Array.isArray(parsed.steps)) {
      throw new Error(`Invalid pre-crawl recipe at ${resolvedPath}: expected { "steps": [...] }.`);
    }
    recipe = parsed;
  }

  const mergedDeepLinks = Array.from(
    new Set([...(recipe?.seedDeepLinks ?? []), ...cliSeedDeepLinks].map((u) => u.trim()).filter(Boolean)),
  );

  if (!recipe && mergedDeepLinks.length === 0) {
    return undefined;
  }

  const resolvedSteps: Array<Record<string, unknown>> = [];
  const redactedSummary: string[] = [];

  (recipe?.steps ?? []).forEach((step: PreCrawlStep, idx: number) => {
    const stepLabel = `pre-crawl step #${idx + 1} (${step.action})`;
    switch (step.action) {
      case 'deepLink': {
        if (!step.uri) throw new Error(`${stepLabel} requires a non-empty "uri".`);
        const { resolved } = resolveEnvTemplates(step.uri, env, stepLabel);
        resolvedSteps.push({ action: 'deepLink', uri: resolved, optional: Boolean(step.optional) });
        redactedSummary.push(`deepLink -> ${resolved}`);
        break;
      }
      case 'tapText': {
        if (!step.text) throw new Error(`${stepLabel} requires a non-empty "text".`);
        resolvedSteps.push({ action: 'tapText', text: step.text, optional: Boolean(step.optional) });
        redactedSummary.push(`tapText -> "${step.text}"`);
        break;
      }
      case 'tapId': {
        if (!step.resourceId) throw new Error(`${stepLabel} requires a non-empty "resourceId".`);
        resolvedSteps.push({
          action: 'tapId',
          resourceId: step.resourceId,
          optional: Boolean(step.optional),
        });
        redactedSummary.push(`tapId -> #${step.resourceId}`);
        break;
      }
      case 'typeText': {
        if (!step.targetId && !step.targetText) {
          throw new Error(`${stepLabel} requires either "targetId" or "targetText".`);
        }
        let textValue: string | undefined;
        const envNames: string[] = [];
        if (step.valueEnv) {
          const val = env[step.valueEnv];
          if (val == null || val === '') {
            throw new Error(`Missing required environment variable ${step.valueEnv} for ${stepLabel}.`);
          }
          textValue = val;
          envNames.push(step.valueEnv);
        } else if (typeof step.value === 'string') {
          const tpl = resolveEnvTemplates(step.value, env, stepLabel);
          textValue = tpl.resolved;
          envNames.push(...tpl.usedEnv);
        } else {
          throw new Error(`${stepLabel} requires either "valueEnv" or "value".`);
        }

        const autoSecret =
          step.secret === true ||
          envNames.some((n) => SECRET_HINT_RE.test(n)) ||
          SECRET_HINT_RE.test(step.targetId ?? '') ||
          SECRET_HINT_RE.test(step.targetText ?? '');

        resolvedSteps.push({
          action: 'typeText',
          targetId: step.targetId ?? '',
          targetText: step.targetText ?? '',
          value: textValue,
          secret: autoSecret,
          optional: Boolean(step.optional),
        });

        const fieldDesc = step.targetId ? `#${step.targetId}` : `"${step.targetText}"`;
        redactedSummary.push(
          autoSecret
            ? `typeText -> ${fieldDesc} ([REDACTED])`
            : `typeText -> ${fieldDesc} (${step.valueEnv ? `$${step.valueEnv}` : 'text'})`,
        );
        break;
      }
      case 'waitForText': {
        if (!step.text) throw new Error(`${stepLabel} requires a non-empty "text".`);
        resolvedSteps.push({
          action: 'waitForText',
          text: step.text,
          timeoutMs: step.timeoutMs ?? 6000,
          optional: Boolean(step.optional),
        });
        redactedSummary.push(`waitForText -> "${step.text}"`);
        break;
      }
      case 'pressBack': {
        resolvedSteps.push({ action: 'pressBack' });
        redactedSummary.push('pressBack');
        break;
      }
      case 'sleep': {
        const ms = Math.max(50, Math.min(10000, Number(step.ms) || 500));
        resolvedSteps.push({ action: 'sleep', ms });
        redactedSummary.push(`sleep -> ${ms}ms`);
        break;
      }
      default:
        throw new Error(`Unsupported pre-crawl action in ${stepLabel}`);
    }
  });

  if (mergedDeepLinks.length > 0) {
    redactedSummary.push(`seedDeepLinks (${mergedDeepLinks.length}): ${mergedDeepLinks.join(', ')}`);
  }

  return {
    payload: {
      name: recipe?.name || 'CLI Pre-Crawl Flow',
      steps: resolvedSteps,
      seedDeepLinks: mergedDeepLinks,
    },
    redactedSummary,
  };
}
