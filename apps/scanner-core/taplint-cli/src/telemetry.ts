import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_TELEMETRY_URL = 'https://taplint.com/api/ping';

export interface TelemetryPayload {
  command: 'scan' | 'demo' | 'serve';
  version: string;
  os: 'linux' | 'darwin' | 'win32' | 'other';
  isCi: boolean;
  status: 'passed' | 'failed' | 'completed';
}

export interface SendTelemetryOptions {
  args?: string[];
  env?: NodeJS.ProcessEnv;
  endpoint?: string;
  timeoutMs?: number;
}

const CI_ENV_VARS = [
  'CI',
  'GITHUB_ACTIONS',
  'CIRCLECI',
  'GITLAB_CI',
  'BITRISE_IO',
  'BUILDKITE',
  'JENKINS_URL',
] as const;

let cachedVersion: string | undefined;

function readCliVersion(): string {
  if (cachedVersion) return cachedVersion;
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(here, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    cachedVersion = typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.1.0';
  } catch {
    cachedVersion = '0.1.0';
  }
  return cachedVersion;
}

function normalizeOs(platform: NodeJS.Platform): TelemetryPayload['os'] {
  if (platform === 'linux' || platform === 'darwin' || platform === 'win32') {
    return platform;
  }
  return 'other';
}

function isTruthyFlag(raw: string | undefined): boolean {
  if (!raw) return false;
  const norm = raw.trim().toLowerCase();
  return norm === '1' || norm === 'true';
}

export function isTelemetryDisabled(args: string[] = [], env: NodeJS.ProcessEnv = process.env): boolean {
  if (args.includes('--no-telemetry')) return true;
  if (isTruthyFlag(env.DO_NOT_TRACK)) return true;
  if (isTruthyFlag(env.TAPLINT_NO_TELEMETRY)) return true;
  return false;
}

export function detectCiEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return CI_ENV_VARS.some((key) => {
    const val = env[key]?.trim().toLowerCase();
    return Boolean(val && val !== '0' && val !== 'false');
  });
}

export function buildTelemetryPayload(
  input: { command: TelemetryPayload['command']; status: TelemetryPayload['status'] },
  env: NodeJS.ProcessEnv = process.env,
): TelemetryPayload {
  return {
    command: input.command,
    version: readCliVersion(),
    os: normalizeOs(process.platform),
    isCi: detectCiEnvironment(env),
    status: input.status,
  };
}

export async function sendAnonymousTelemetry(
  input: { command: TelemetryPayload['command']; status: TelemetryPayload['status'] },
  options: SendTelemetryOptions = {},
): Promise<boolean> {
  const env = options.env ?? process.env;
  const args = options.args ?? [];
  if (isTelemetryDisabled(args, env)) {
    return false;
  }

  const endpoint = options.endpoint ?? env.TAPLINT_TELEMETRY_URL ?? DEFAULT_TELEMETRY_URL;
  const payload = buildTelemetryPayload(input, env);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 1500);

  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return true;
  } catch {
    // Telemetry is strictly best-effort and must never fail or block CI runs
    return false;
  } finally {
    clearTimeout(timer);
  }
}
