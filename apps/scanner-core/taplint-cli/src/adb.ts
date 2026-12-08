import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface AdbOptions {
  serial?: string;
}

export function resolveAdbBinary(): string {
  const candidates = [
    process.env.ADB_PATH,
    process.env.ANDROID_HOME ? path.join(process.env.ANDROID_HOME, 'platform-tools', 'adb') : undefined,
    process.env.ANDROID_SDK_ROOT
      ? path.join(process.env.ANDROID_SDK_ROOT, 'platform-tools', 'adb')
      : undefined,
    path.join(os.homedir(), 'Library', 'Android', 'sdk', 'platform-tools', 'adb'),
    path.join(os.homedir(), 'Android', 'Sdk', 'platform-tools', 'adb'),
    '/opt/homebrew/bin/adb',
    'adb',
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (candidate === 'adb' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'adb';
}

export function runAdb(args: string[], opts: AdbOptions = {}): string {
  const adb = resolveAdbBinary();
  const fullArgs = opts.serial ? ['-s', opts.serial, ...args] : args;
  return execFileSync(adb, fullArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

export function resolveAndroidSdkRoot(): string | undefined {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), 'Library', 'Android', 'sdk'),
    path.join(os.homedir(), 'Android', 'Sdk'),
    '/usr/local/lib/android/sdk',
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return undefined;
}

export function resolveAapt2Binary(): string | undefined {
  if (process.env.AAPT2_PATH && fs.existsSync(process.env.AAPT2_PATH)) {
    return process.env.AAPT2_PATH;
  }
  const sdkRoot = resolveAndroidSdkRoot();
  if (sdkRoot) {
    const buildToolsDir = path.join(sdkRoot, 'build-tools');
    if (fs.existsSync(buildToolsDir)) {
      const versions = fs
        .readdirSync(buildToolsDir)
        .filter((v) => !v.startsWith('.'))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const ver of versions) {
        const bin = path.join(buildToolsDir, ver, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');
        if (fs.existsSync(bin)) return bin;
      }
    }
  }
  return undefined;
}

export function parsePackageNameFromAapt2Output(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const badgingMatch = trimmed.match(/package:\s+name='([^']+)'/);
  if (badgingMatch?.[1]) return badgingMatch[1];
  // `aapt2 dump packagename` outputs a single reverse-DNS line
  const firstLine = trimmed.split(/\r?\n/)[0]?.trim();
  if (firstLine && /^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(firstLine)) {
    return firstLine;
  }
  return undefined;
}

export function extractPackageNameFromApk(apkPath: string): string {
  const resolved = path.resolve(apkPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`APK not found at ${resolved}`);
  }
  const aapt2 = resolveAapt2Binary() ?? 'aapt2';
  const attempt = spawnSync(aapt2, ['dump', 'packagename', resolved], { encoding: 'utf8' });
  const parsed = attempt.status === 0 ? parsePackageNameFromAapt2Output(attempt.stdout || '') : undefined;
  if (parsed) return parsed;

  const badging = spawnSync(aapt2, ['dump', 'badging', resolved], { encoding: 'utf8' });
  const parsedBadging = badging.status === 0 ? parsePackageNameFromAapt2Output(badging.stdout || '') : undefined;
  if (parsedBadging) return parsedBadging;

  throw new Error(
    `Could not auto-detect package name from ${path.basename(resolved)} via aapt2. Pass --package <app.package.id> explicitly.`,
  );
}

export function checkDeviceReady(opts: AdbOptions = {}): { apiLevel: number; model: string; serial: string } {
  const devicesOut = runAdb(['devices']);
  const connected = devicesOut
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line.endsWith('\tdevice'))
    .map((line) => line.split('\t')[0]);

  if (connected.length === 0) {
    throw new Error(
      'No Android device or headless AVD detected via `adb devices`. Start an API 34/35 emulator first (e.g. `emulator -avd Pixel_8_Pro_API_35 -no-window`).',
    );
  }

  // Prefer explicit --serial, otherwise prefer an emulator-* when multiple devices are attached
  const selectedSerial =
    opts.serial ?? connected.find((id) => id.startsWith('emulator-')) ?? connected[0];
  const targetOpts: AdbOptions = { serial: selectedSerial };

  const sdkStr = runAdb(['shell', 'getprop', 'ro.build.version.sdk'], targetOpts);
  const apiLevel = Number.parseInt(sdkStr, 10) || 0;
  const model = runAdb(['shell', 'getprop', 'ro.product.model'], targetOpts) || 'Android Emulator';

  if (apiLevel < 34) {
    console.warn(
      `[taplint] Warning: Connected device is API ${apiLevel}. Android 14/15 (API 34/35) is recommended so Jetpack Compose Semantics expose cleanly via AccessibilityNodeInfo.`,
    );
  }

  return { apiLevel, model, serial: selectedSerial };
}

export function installApk(
  apkPath: string,
  opts: AdbOptions = {},
  packageName?: string,
  grantPermissions = false,
): void {
  const resolved = path.resolve(apkPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`APK not found at ${resolved}`);
  }
  console.log(`[taplint] Installing ${path.basename(resolved)}...`);
  const flags = grantPermissions ? ['install', '-r', '-t', '-g', resolved] : ['install', '-r', '-t', resolved];
  const tryInstall = (installArgs: string[]) => {
    try {
      runAdb(installArgs, opts);
    } catch (err) {
      if (grantPermissions && installArgs.includes('-g')) {
        // Fallback if -g is unsupported by a specific APK or OS flavor
        runAdb(installArgs.filter((a) => a !== '-g'), opts);
        return;
      }
      throw err;
    }
  };

  try {
    tryInstall(flags);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      packageName &&
      (msg.includes('INSTALL_FAILED_INSUFFICIENT_STORAGE') ||
        msg.includes('INSTALL_FAILED_UPDATE_INCOMPATIBLE'))
    ) {
      console.warn(`[taplint] Reinstall hit storage/signature conflict; uninstalling ${packageName} and retrying...`);
      try {
        runAdb(['uninstall', packageName], opts);
      } catch {
        // ignore if not installed
      }
      tryInstall(grantPermissions ? ['install', '-t', '-g', resolved] : ['install', '-t', resolved]);
    } else {
      throw err;
    }
  }

  // Best-effort grant for Android 11+ MANAGE_EXTERNAL_STORAGE (e.g. AnkiDroid / file managers)
  if (grantPermissions && packageName) {
    try {
      runAdb(['shell', 'appops', 'set', packageName, 'MANAGE_EXTERNAL_STORAGE', 'allow'], opts);
    } catch {
      // ignore if undeclared or unsupported
    }
  }
}

export const DEVICE_PRECRAWL_PATH = '/sdcard/Android/data/dev.taplint.crawler/files/taplint/precrawl.json';

export function pushPreCrawlPayload(payloadJson: string, opts: AdbOptions = {}): string {
  const tmpFile = path.join(os.tmpdir(), `taplint-precrawl-${Date.now()}-${process.pid}.json`);
  try {
    fs.writeFileSync(tmpFile, payloadJson, { encoding: 'utf8', mode: 0o600 });
    runAdb(['shell', 'mkdir', '-p', path.posix.dirname(DEVICE_PRECRAWL_PATH)], opts);
    runAdb(['push', tmpFile, DEVICE_PRECRAWL_PATH], opts);
    return DEVICE_PRECRAWL_PATH;
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

export function clearPreCrawlPayload(opts: AdbOptions = {}): void {
  try {
    runAdb(['shell', 'rm', '-f', DEVICE_PRECRAWL_PATH], opts);
  } catch {
    // ignore cleanup errors
  }
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function setSystemFontScale(scale: number, opts: AdbOptions = {}): void {
  console.log(`[taplint] Setting system font_scale = ${scale.toFixed(1)}...`);
  forceStopPackage('dev.taplint.crawler', opts);
  runAdb(['shell', 'settings', 'put', 'system', 'font_scale', scale.toFixed(1)], opts);
  // Allow Android ActivityManager + SystemUI to finish propagating the Configuration change
  sleepMs(2500);
}

export function forceStopPackage(pkg: string, opts: AdbOptions = {}): void {
  try {
    runAdb(['shell', 'am', 'force-stop', pkg], opts);
  } catch {
    // ignore if package wasn't running
  }
}

export function setShowTouches(enabled: boolean, opts: AdbOptions = {}): void {
  try {
    runAdb(['shell', 'settings', 'put', 'system', 'show_touches', enabled ? '1' : '0'], opts);
  } catch {
    // ignore if unsupported
  }
}

export interface ScreenRecordingHandle {
  passName: string;
  remotePath: string;
  opts: AdbOptions;
  proc: ChildProcess;
  recordStartEpochMs?: number;
}

export function getDeviceEpochMs(opts: AdbOptions = {}): number | undefined {
  try {
    const out = runAdb(['shell', 'date', '+%s%3N'], opts);
    const parsed = Number.parseInt(out.trim(), 10);
    return Number.isFinite(parsed) && parsed > 1_000_000_000_000 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function startScreenRecording(
  passName: string,
  opts: AdbOptions = {},
): ScreenRecordingHandle | undefined {
  const adb = resolveAdbBinary();
  const baseArgs = opts.serial ? ['-s', opts.serial] : [];
  const remotePath = `/sdcard/taplint-${passName}.mp4`;
  try {
    runAdb(['shell', 'rm', '-f', remotePath], opts);
  } catch {
    // ignore cleanup error
  }

  console.log(`[taplint] Recording ${passName} video to ${remotePath} (with synced tap overlay)...`);
  const proc = spawn(
    adb,
    [
      ...baseArgs,
      'shell',
      'screenrecord',
      '--bit-rate',
      '3000000',
      '--time-limit',
      '180',
      remotePath,
    ],
    { stdio: 'ignore' },
  );
  proc.on('error', () => {
    // handled gracefully on stop
  });
  sleepMs(400);
  const recordStartEpochMs = getDeviceEpochMs(opts);
  return { passName, remotePath, opts, proc, recordStartEpochMs };
}

export function stopAndPullScreenRecording(
  handle: ScreenRecordingHandle | undefined,
  localDestPath: string,
): number | undefined {
  if (!handle) return undefined;
  const { remotePath, opts, proc } = handle;
  try {
    // SIGINT tells Android screenrecord to flush the MP4 moov atom cleanly
    try {
      runAdb(['shell', 'pkill', '-INT', 'screenrecord'], opts);
    } catch {
      // pkill returns non-zero if screenrecord already exited
    }
    sleepMs(1800);
    if (!proc.killed) {
      proc.kill('SIGINT');
    }

    fs.mkdirSync(path.dirname(localDestPath), { recursive: true });
    runAdb(['pull', remotePath, localDestPath], opts);
    try {
      runAdb(['shell', 'rm', '-f', remotePath], opts);
    } catch {
      // ignore cleanup failure
    }

    if (fs.existsSync(localDestPath)) {
      const size = fs.statSync(localDestPath).size;
      if (size > 4096) {
        console.log(
          `[taplint] Saved crawl recording: ${localDestPath} (${(size / (1024 * 1024)).toFixed(2)} MB)`,
        );
        return size;
      }
      fs.rmSync(localDestPath, { force: true });
    }
  } catch (err) {
    console.warn(
      `[taplint] Warning: Could not finalize screen recording for ${handle.passName}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return undefined;
}

export function runCrawlerInstrumentation(params: {
  targetPackage: string;
  passName: string;
  fontScale: number;
  maxTaps: number;
  recordStartEpochMs?: number;
  preCrawlDevicePath?: string;
  checkOrientation?: boolean;
  serial?: string;
}): void {
  const adb = resolveAdbBinary();
  const baseArgs = params.serial ? ['-s', params.serial] : [];
  const extraArgs: string[] = [];
  if (params.recordStartEpochMs != null) {
    extraArgs.push('-e', 'recordStartEpochMs', String(params.recordStartEpochMs));
  }
  if (params.preCrawlDevicePath) {
    extraArgs.push('-e', 'preCrawlFile', params.preCrawlDevicePath);
  }
  if (params.checkOrientation) {
    extraArgs.push('-e', 'checkOrientation', 'true');
  }
  const instrumentArgs = [
    ...baseArgs,
    'shell',
    'am',
    'instrument',
    '-w',
    '-e',
    'targetPackage',
    params.targetPackage,
    '-e',
    'passName',
    params.passName,
    '-e',
    'fontScale',
    params.fontScale.toFixed(1),
    '-e',
    'maxTaps',
    String(params.maxTaps),
    ...extraArgs,
    '-e',
    'class',
    'dev.taplint.crawler.TapLintCrawlerTest',
    'dev.taplint.crawler.test/androidx.test.runner.AndroidJUnitRunner',
  ];

  console.log(
    `[taplint] Running ${params.passName} (font_scale=${params.fontScale.toFixed(1)}, maxTaps=${params.maxTaps}) on ${params.targetPackage}...`,
  );

  const proc = spawnSync(adb, instrumentArgs, { encoding: 'utf8' });
  if (proc.stdout) process.stdout.write(proc.stdout);
  if (proc.stderr) process.stderr.write(proc.stderr);

  if (proc.status !== 0 || (proc.stdout && proc.stdout.includes('FAILURES!!!'))) {
    console.error(
      `[taplint] Instrumentation exit status=${proc.status} signal=${proc.signal ?? 'none'}`,
    );
    try {
      const logcat = runAdb(
        ['logcat', '-d', '-t', '50', 'AndroidRuntime:E', 'TestRunner:E', 'TapLintCrawler:I', '*:S'],
        { serial: params.serial },
      );
      if (logcat) {
        console.error('[taplint] Recent device logcat:\n' + logcat);
      }
    } catch {
      // ignore if device disconnected
    }
    throw new Error(`Crawler instrumentation failed during ${params.passName}.`);
  }
}

export function pullPassArtifacts(passName: string, localDestDir: string, opts: AdbOptions = {}): void {
  fs.mkdirSync(localDestDir, { recursive: true });
  const remoteDir = `/sdcard/Android/data/dev.taplint.crawler/files/taplint/${passName}`;
  console.log(`[taplint] Pulling ${passName} artifacts from ${remoteDir}...`);
  runAdb(['pull', `${remoteDir}/.`, localDestDir], opts);
}
