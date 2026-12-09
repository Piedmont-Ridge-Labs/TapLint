#!/usr/bin/env bash
set -euo pipefail

ACTION_PATH="${TAPLINT_ACTION_PATH:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
CRAWLER_SOURCE="${TAPLINT_CRAWLER_SOURCE:-auto}"
RELEASE_REPO="${TAPLINT_RELEASE_REPO:-Piedmont-Ridge-Labs/Taplint}"
RELEASE_TAG="${TAPLINT_RELEASE_TAG:-latest}"
BASE_TEMP="${RUNNER_TEMP:-/tmp}"

write_output() {
  local key="$1"
  local val="$2"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "${key}=${val}" >> "$GITHUB_OUTPUT"
  else
    echo "${key}=${val}"
  fi
}

verify_apk_checksums() {
  local dir="$1"
  local sums_file="$dir/SHA256SUMS.txt"
  [ -f "$sums_file" ] || return 0

  echo "[taplint-action] Verifying SHA-256 checksums for prebuilt crawler APKs..."
  local filtered="$dir/.apk-sums.txt"
  grep -E 'crawler-androidTest-debug(-androidTest)?\.apk$' "$sums_file" > "$filtered" || true
  if [ ! -s "$filtered" ]; then
    rm -f "$filtered"
    return 0
  fi

  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$dir" && sha256sum -c "$filtered")
  elif command -v shasum >/dev/null 2>&1; then
    (cd "$dir" && shasum -a 256 -c "$filtered")
  else
    echo "[taplint-action] Warning: neither sha256sum nor shasum found; skipping checksum verification."
  fi
  rm -f "$filtered"
}

# 1. Explicit APK overrides
if [ -n "${TAPLINT_CRAWLER_APK:-}" ] && [ -n "${TAPLINT_CRAWLER_TEST_APK:-}" ]; then
  if [ -f "$TAPLINT_CRAWLER_APK" ] && [ -f "$TAPLINT_CRAWLER_TEST_APK" ]; then
    echo "[taplint-action] Using explicit crawler APKs from inputs."
    write_output "crawler-apk" "$TAPLINT_CRAWLER_APK"
    write_output "crawler-test-apk" "$TAPLINT_CRAWLER_TEST_APK"
    exit 0
  fi
  echo "::error::Explicit crawler-apk or crawler-test-apk not found: ${TAPLINT_CRAWLER_APK} / ${TAPLINT_CRAWLER_TEST_APK}"
  exit 1
fi

# 2. Local monorepo build outputs (when crawler-source is auto or source)
LOCAL_APP_APK="${ACTION_PATH}/apps/scanner-core/crawler-androidTest/build/outputs/apk/debug/crawler-androidTest-debug.apk"
LOCAL_TEST_APK="${ACTION_PATH}/apps/scanner-core/crawler-androidTest/build/outputs/apk/androidTest/debug/crawler-androidTest-debug-androidTest.apk"
if [ "$CRAWLER_SOURCE" != "release" ] && [ -f "$LOCAL_APP_APK" ] && [ -f "$LOCAL_TEST_APK" ]; then
  echo "[taplint-action] Using locally built crawler APKs from ${ACTION_PATH}."
  write_output "crawler-apk" "$LOCAL_APP_APK"
  write_output "crawler-test-apk" "$LOCAL_TEST_APK"
  exit 0
fi

# 3. Prebuilt GitHub Release APKs (with cache reuse)
CACHE_DIR="${BASE_TEMP}/taplint-crawler/${RELEASE_TAG}"
CACHED_APP_APK="${CACHE_DIR}/crawler-androidTest-debug.apk"
CACHED_TEST_APK="${CACHE_DIR}/crawler-androidTest-debug-androidTest.apk"
mkdir -p "$CACHE_DIR"

if [ -f "$CACHED_APP_APK" ] && [ -f "$CACHED_TEST_APK" ]; then
  echo "[taplint-action] Reusing cached prebuilt crawler APKs from ${CACHE_DIR}."
  verify_apk_checksums "$CACHE_DIR"
  write_output "crawler-apk" "$CACHED_APP_APK"
  write_output "crawler-test-apk" "$CACHED_TEST_APK"
  exit 0
fi

echo "[taplint-action] Downloading prebuilt crawler APKs from ${RELEASE_REPO} (${RELEASE_TAG})..."
if [ -n "${TAPLINT_GITHUB_TOKEN:-}" ]; then
  export GH_TOKEN="${TAPLINT_GITHUB_TOKEN}"
elif [ -n "${GITHUB_TOKEN:-}" ]; then
  export GH_TOKEN="${GITHUB_TOKEN}"
fi

DOWNLOAD_OK=0
if command -v gh >/dev/null 2>&1; then
  GH_ARGS=(-R "$RELEASE_REPO" -D "$CACHE_DIR" --clobber -p "crawler-androidTest-debug.apk" -p "crawler-androidTest-debug-androidTest.apk" -p "SHA256SUMS.txt")
  if [ "$RELEASE_TAG" != "latest" ]; then
    if gh release download "$RELEASE_TAG" "${GH_ARGS[@]}"; then
      DOWNLOAD_OK=1
    fi
  else
    if gh release download "${GH_ARGS[@]}"; then
      DOWNLOAD_OK=1
    fi
  fi
fi

if [ "$DOWNLOAD_OK" -ne 1 ]; then
  if [ "$RELEASE_TAG" = "latest" ]; then
    BASE_URL="https://github.com/${RELEASE_REPO}/releases/latest/download"
  else
    BASE_URL="https://github.com/${RELEASE_REPO}/releases/download/${RELEASE_TAG}"
  fi
  echo "[taplint-action] Falling back to direct curl download from ${BASE_URL}..."
  curl -fSL -o "$CACHED_APP_APK" "${BASE_URL}/crawler-androidTest-debug.apk"
  curl -fSL -o "$CACHED_TEST_APK" "${BASE_URL}/crawler-androidTest-debug-androidTest.apk"
  curl -fSL -o "${CACHE_DIR}/SHA256SUMS.txt" "${BASE_URL}/SHA256SUMS.txt" || true
fi

if [ ! -f "$CACHED_APP_APK" ] || [ ! -f "$CACHED_TEST_APK" ]; then
  echo "::error::Failed to resolve TapLint prebuilt crawler APKs from ${RELEASE_REPO} (${RELEASE_TAG})."
  exit 1
fi

verify_apk_checksums "$CACHE_DIR"
write_output "crawler-apk" "$CACHED_APP_APK"
write_output "crawler-test-apk" "$CACHED_TEST_APK"
