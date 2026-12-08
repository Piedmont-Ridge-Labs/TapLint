#!/usr/bin/env bash
set -euo pipefail

ACTION_PATH="${TAPLINT_ACTION_PATH:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
CLI_JS="${ACTION_PATH}/apps/scanner-core/taplint-cli/dist/cli.js"

if [ ! -f "$CLI_JS" ]; then
  echo "::error::TapLint CLI bundle missing at ${CLI_JS}"
  exit 1
fi

if [ -z "${TAPLINT_APK:-}" ]; then
  echo "::error::Missing required input TAPLINT_APK"
  exit 1
fi

ARGS=(
  scan
  --apk "$TAPLINT_APK"
  --crawler-apk "$TAPLINT_CRAWLER_APK"
  --crawler-test-apk "$TAPLINT_CRAWLER_TEST_APK"
  --max-taps "${TAPLINT_MAX_TAPS:-20}"
  --fail-on "${TAPLINT_FAIL_ON:-any}"
  --out "${TAPLINT_OUT_DIR:-taplint-output}"
  --no-fail
)

if [ -n "${TAPLINT_PACKAGE:-}" ]; then
  ARGS+=(--package "$TAPLINT_PACKAGE")
fi
if [ -n "${TAPLINT_SOURCE_DIR:-}" ]; then
  ARGS+=(--source-dir "$TAPLINT_SOURCE_DIR")
fi
if [ -n "${TAPLINT_SOURCE_PREFIX:-}" ]; then
  ARGS+=(--source-prefix "$TAPLINT_SOURCE_PREFIX")
fi
if [ -n "${TAPLINT_PRE_CRAWL:-}" ]; then
  ARGS+=(--pre-crawl "$TAPLINT_PRE_CRAWL")
fi
if [ -n "${TAPLINT_SEED_DEEP_LINKS:-}" ]; then
  ARGS+=(--seed-deep-links "$TAPLINT_SEED_DEEP_LINKS")
fi
if [ -n "${TAPLINT_BASELINE:-}" ]; then
  ARGS+=(--baseline "$TAPLINT_BASELINE")
fi
if [ "${TAPLINT_CHECK_ORIENTATION:-false}" = "true" ]; then
  ARGS+=(--check-orientation)
fi
if [ "${TAPLINT_RECORD_VIDEO:-true}" = "false" ]; then
  ARGS+=(--no-record)
fi

echo "[taplint-action] Running TapLint WCAG 2.1 Level AA scan..."
node "$CLI_JS" "${ARGS[@]}"
