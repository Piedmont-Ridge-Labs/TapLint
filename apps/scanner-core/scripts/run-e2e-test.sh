#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCANNER_CORE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
CLI_DIR="$SCANNER_CORE_DIR/taplint-cli"
OUT_ROOT="$SCANNER_CORE_DIR/taplint-e2e-output"

AVD_NAME="${TAPLINT_AVD:-Pixel_8_Pro_API_35}"
KEEP_EMULATOR="false"
SKIP_CLEAN="false"
HEADLESS="true"
EXPLICIT_SERIAL=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --avd) AVD_NAME="$2"; shift 2 ;;
    --serial) EXPLICIT_SERIAL="$2"; shift 2 ;;
    --keep-emulator) KEEP_EMULATOR="true"; shift ;;
    --skip-clean) SKIP_CLEAN="true"; shift ;;
    --windowed) HEADLESS="false"; shift ;;
    *) echo "Unknown arg: $1"; exit 2 ;;
  esac
done

ANDROID_SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
ADB_BIN="$(command -v adb || echo "$ANDROID_SDK/platform-tools/adb")"
EMULATOR_BIN="$ANDROID_SDK/emulator/emulator"

STARTED_EMULATOR="false"
EMULATOR_PID=""
DEVICE_SERIAL=""

cleanup() {
  if [[ -n "$DEVICE_SERIAL" ]]; then
    "$ADB_BIN" -s "$DEVICE_SERIAL" shell settings put system font_scale 1.0 >/dev/null 2>&1 || true
  fi
  if [[ "$STARTED_EMULATOR" == "true" && "$KEEP_EMULATOR" == "false" && -n "$DEVICE_SERIAL" ]]; then
    echo "[e2e] Shutting down temporary emulator ($DEVICE_SERIAL)..."
    "$ADB_BIN" -s "$DEVICE_SERIAL" emu kill >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "[e2e] 1/5 Running taplint-cli unit tests & TypeScript build..."
(cd "$CLI_DIR" && npm test && npm run build)

echo "[e2e] 2/5 Building Android APKs (vulnerable debug, cleanDebug, crawler + androidTest)..."
(cd "$SCANNER_CORE_DIR" && ./gradlew \
  :sandbox-app:assembleDebug \
  :sandbox-app:assembleCleanDebug \
  :crawler-androidTest:assembleDebug \
  :crawler-androidTest:assembleDebugAndroidTest)

echo "[e2e] 3/5 Preparing Android API 34/35 device..."
if [[ -n "$EXPLICIT_SERIAL" ]]; then
  DEVICE_SERIAL="$EXPLICIT_SERIAL"
else
  # Only reuse a running emulator-* so we never hijack a plugged-in physical USB phone
  DEVICE_SERIAL="$("$ADB_BIN" devices | awk 'NR>1 && $1 ~ /^emulator-/ && $2=="device" {print $1; exit}')"
fi

if [[ -z "$DEVICE_SERIAL" ]]; then
  echo "[e2e] No running emulator found. Booting AVD '$AVD_NAME'..."
  EMU_FLAGS=(-avd "$AVD_NAME" -no-snapshot -noaudio -no-boot-anim)
  if [[ "$HEADLESS" == "true" ]]; then
    EMU_FLAGS+=(-no-window)
  fi
  mkdir -p "$OUT_ROOT"
  nohup "$EMULATOR_BIN" "${EMU_FLAGS[@]}" </dev/null >"$OUT_ROOT/emulator.log" 2>&1 &
  EMULATOR_PID=$!
  STARTED_EMULATOR="true"

  echo "[e2e] Waiting for emulator to register with adb..."
  for i in $(seq 1 90); do
    DEVICE_SERIAL="$("$ADB_BIN" devices | awk 'NR>1 && $1 ~ /^emulator-/ && $2=="device" {print $1; exit}')"
    if [[ -n "$DEVICE_SERIAL" ]]; then
      break
    fi
    if ! kill -0 "$EMULATOR_PID" 2>/dev/null; then
      echo "[e2e] Emulator exited early. Tail of emulator.log:"
      tail -n 30 "$OUT_ROOT/emulator.log" || true
      exit 1
    fi
    sleep 2
  done

  if [[ -z "$DEVICE_SERIAL" ]]; then
    echo "[e2e] Timed out waiting for emulator to appear in adb devices."
    exit 1
  fi
fi

echo "[e2e] Waiting for boot completion on $DEVICE_SERIAL..."
"$ADB_BIN" -s "$DEVICE_SERIAL" wait-for-device
for i in $(seq 1 90); do
  BOOT="$("$ADB_BIN" -s "$DEVICE_SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  PM_OK="$("$ADB_BIN" -s "$DEVICE_SERIAL" shell pm path android 2>/dev/null | tr -d '\r' || true)"
  if [[ "$BOOT" == "1" && "$PM_OK" == package:* ]]; then
    break
  fi
  sleep 2
done
"$ADB_BIN" -s "$DEVICE_SERIAL" wait-for-device
sleep 3

# Unlock keyguard & disable animations for deterministic CI-like scanning
"$ADB_BIN" -s "$DEVICE_SERIAL" shell wm dismiss-keyguard >/dev/null 2>&1 || true
"$ADB_BIN" -s "$DEVICE_SERIAL" shell settings put global window_animation_scale 0 || true
"$ADB_BIN" -s "$DEVICE_SERIAL" shell settings put global transition_animation_scale 0 || true
"$ADB_BIN" -s "$DEVICE_SERIAL" shell settings put global animator_duration_scale 0 || true
"$ADB_BIN" -s "$DEVICE_SERIAL" shell settings put system font_scale 1.0 || true

API_LEVEL="$("$ADB_BIN" -s "$DEVICE_SERIAL" shell getprop ro.build.version.sdk | tr -d '\r')"
echo "[e2e] Device ready: $DEVICE_SERIAL (API $API_LEVEL)"

CRAWLER_APK="$SCANNER_CORE_DIR/crawler-androidTest/build/outputs/apk/debug/crawler-androidTest-debug.apk"
CRAWLER_TEST_APK="$SCANNER_CORE_DIR/crawler-androidTest/build/outputs/apk/androidTest/debug/crawler-androidTest-debug-androidTest.apk"
VULN_APK="$SCANNER_CORE_DIR/sandbox-app/build/outputs/apk/debug/sandbox-app-debug.apk"
CLEAN_APK="$SCANNER_CORE_DIR/sandbox-app/build/outputs/apk/cleanDebug/sandbox-app-cleanDebug.apk"

echo "[e2e] 4/5 Scanning vulnerable sandbox-app (dev.taplint.sandbox)..."
rm -rf "$OUT_ROOT/vulnerable"
node "$CLI_DIR/dist/cli.js" scan \
  --serial "$DEVICE_SERIAL" \
  --apk "$VULN_APK" \
  --crawler-apk "$CRAWLER_APK" \
  --crawler-test-apk "$CRAWLER_TEST_APK" \
  --package dev.taplint.sandbox \
  --source-dir "$SCANNER_CORE_DIR/sandbox-app" \
  --max-taps 12 \
  --out "$OUT_ROOT/vulnerable" \
  --no-fail

node "$SCRIPT_DIR/verify-e2e-report.mjs" --mode vulnerable --dir "$OUT_ROOT/vulnerable"

if [[ "$SKIP_CLEAN" == "false" ]]; then
  echo "[e2e] 5/5 Scanning cleanDebug sandbox-app (dev.taplint.sandbox.clean) for zero false positives..."
  rm -rf "$OUT_ROOT/clean"
  node "$CLI_DIR/dist/cli.js" scan \
    --serial "$DEVICE_SERIAL" \
    --apk "$CLEAN_APK" \
    --crawler-apk "$CRAWLER_APK" \
    --crawler-test-apk "$CRAWLER_TEST_APK" \
    --package dev.taplint.sandbox.clean \
    --max-taps 12 \
    --out "$OUT_ROOT/clean"

  node "$SCRIPT_DIR/verify-e2e-report.mjs" --mode clean --dir "$OUT_ROOT/clean"
else
  echo "[e2e] 5/5 Skipped cleanDebug scan (--skip-clean)."
fi

echo ""
echo "[e2e] ALL CHECKS PASSED!"
echo "  Vulnerable report : $OUT_ROOT/vulnerable/audit-report.html"
echo "  Vulnerable PR md  : $OUT_ROOT/vulnerable/pr-comment.md"
echo "  Clean report      : $OUT_ROOT/clean/audit-report.html"
