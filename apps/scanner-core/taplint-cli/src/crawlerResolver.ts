import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_APK_NAME = 'crawler-androidTest-debug.apk';
const TEST_APK_NAME = 'crawler-androidTest-debug-androidTest.apk';
const SUMS_FILE_NAME = 'SHA256SUMS.txt';
const DEFAULT_RELEASE_REPO = 'Piedmont-Ridge-Labs/TapLint';

export interface ResolveCrawlerOptions {
  explicitCrawlerApk?: string;
  explicitCrawlerTestApk?: string;
  releaseRepo?: string;
  releaseTag?: string;
  cacheRoot?: string;
}

export interface ResolvedCrawlerApks {
  crawlerApk: string;
  crawlerTestApk: string;
  source: 'explicit' | 'local' | 'cache' | 'downloaded';
}

function resolveMonorepoSiblingApk(relPath: string): string | undefined {
  const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const candidate = path.resolve(cliRoot, relPath);
  return fs.existsSync(candidate) ? candidate : undefined;
}

/**
 * Parse SHA256SUMS.txt lines (`<hex>  <filename>`) into a filename -> sha256 map.
 */
export function parseSha256Sums(contents: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (match) {
      map.set(path.basename(match[2].trim()), match[1].toLowerCase());
    }
  }
  return map;
}

/**
 * Compute lowercase hex SHA-256 of a file on disk.
 */
export function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

/**
 * Verify cached/downloaded crawler APKs against SHA256SUMS.txt when available.
 */
export function verifyCrawlerChecksums(cacheDir: string): void {
  const sumsPath = path.join(cacheDir, SUMS_FILE_NAME);
  if (!fs.existsSync(sumsPath)) return;

  const expected = parseSha256Sums(fs.readFileSync(sumsPath, 'utf8'));
  for (const fileName of [APP_APK_NAME, TEST_APK_NAME]) {
    const expectedHash = expected.get(fileName);
    if (!expectedHash) continue;
    const targetPath = path.join(cacheDir, fileName);
    if (!fs.existsSync(targetPath)) {
      throw new Error(`Missing crawler APK ${fileName} in ${cacheDir}`);
    }
    const actualHash = sha256File(targetPath);
    if (actualHash !== expectedHash) {
      throw new Error(
        `SHA-256 mismatch for ${fileName}: expected ${expectedHash}, got ${actualHash}`,
      );
    }
  }
}

async function downloadFile(url: string, destPath: string): Promise<boolean> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) return false;
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
  return true;
}

/**
 * Resolve TapLint's external crawler APKs from explicit flags, local Gradle outputs,
 * local cache, or GitHub Releases (with SHA-256 verification).
 */
export async function resolveCrawlerApks(
  options: ResolveCrawlerOptions = {},
): Promise<ResolvedCrawlerApks> {
  const {
    explicitCrawlerApk,
    explicitCrawlerTestApk,
    releaseRepo = process.env.TAPLINT_RELEASE_REPO || DEFAULT_RELEASE_REPO,
    releaseTag = process.env.TAPLINT_RELEASE_TAG || 'latest',
    cacheRoot = process.env.TAPLINT_CACHE_DIR || path.join(os.homedir(), '.cache', 'taplint'),
  } = options;

  if (explicitCrawlerApk && explicitCrawlerTestApk) {
    if (!fs.existsSync(explicitCrawlerApk) || !fs.existsSync(explicitCrawlerTestApk)) {
      throw new Error(
        `Explicit crawler APK not found: ${explicitCrawlerApk} / ${explicitCrawlerTestApk}`,
      );
    }
    return {
      crawlerApk: explicitCrawlerApk,
      crawlerTestApk: explicitCrawlerTestApk,
      source: 'explicit',
    };
  }

  const localApp =
    explicitCrawlerApk ??
    resolveMonorepoSiblingApk(
      `../crawler-androidTest/build/outputs/apk/debug/${APP_APK_NAME}`,
    );
  const localTest =
    explicitCrawlerTestApk ??
    resolveMonorepoSiblingApk(
      `../crawler-androidTest/build/outputs/apk/androidTest/debug/${TEST_APK_NAME}`,
    );

  if (localApp && localTest) {
    return {
      crawlerApk: localApp,
      crawlerTestApk: localTest,
      source: 'local',
    };
  }

  const cacheDir = path.join(cacheRoot, 'crawler', releaseTag);
  const cachedApp = path.join(cacheDir, APP_APK_NAME);
  const cachedTest = path.join(cacheDir, TEST_APK_NAME);

  if (fs.existsSync(cachedApp) && fs.existsSync(cachedTest)) {
    verifyCrawlerChecksums(cacheDir);
    return {
      crawlerApk: cachedApp,
      crawlerTestApk: cachedTest,
      source: 'cache',
    };
  }

  const baseUrl =
    releaseTag === 'latest'
      ? `https://github.com/${releaseRepo}/releases/latest/download`
      : `https://github.com/${releaseRepo}/releases/download/${releaseTag}`;

  console.log(`[taplint] Downloading prebuilt crawler APKs from ${releaseRepo} (${releaseTag})...`);
  const [appOk, testOk] = await Promise.all([
    downloadFile(`${baseUrl}/${APP_APK_NAME}`, cachedApp),
    downloadFile(`${baseUrl}/${TEST_APK_NAME}`, cachedTest),
  ]);
  await downloadFile(`${baseUrl}/${SUMS_FILE_NAME}`, path.join(cacheDir, SUMS_FILE_NAME)).catch(
    () => false,
  );

  if (!appOk || !testOk) {
    throw new Error(
      `Failed to download TapLint crawler APKs from ${baseUrl}. Pass --crawler-apk and --crawler-test-apk explicitly or check network access.`,
    );
  }

  verifyCrawlerChecksums(cacheDir);
  return {
    crawlerApk: cachedApp,
    crawlerTestApk: cachedTest,
    source: 'downloaded',
  };
}
