# TapLint

Automated black-box **Android Accessibility & WCAG 2.1 Level AA** scanner by [Piedmont Ridge Labs](https://taplint.com).

Scans any debug or release Android APK on an API 34/35 emulator across **100% (`1.0x`)** and **200% (`2.0x`)** system font scale — generating annotated screenshots, `.kt`/`.xml` source-mapped diffs, SARIF 2.1.0, PR comments, 60fps crawl replay videos, and an interactive VPAT 2.5 HTML report.

## Quick Start

```bash
# Scan any APK on a running Android API 34/35 emulator (auto-downloads crawler APKs)
npx @piedmontridgelabs/taplint scan \
  --apk /path/to/app-debug.apk \
  --source-dir /path/to/app/src/main \
  --max-taps 20 \
  --out ./taplint-output

# Open the interactive report & 60fps video replays locally
npx @piedmontridgelabs/taplint serve ./taplint-output --port 4174

# Generate a synthetic demo report without an emulator
npx @piedmontridgelabs/taplint demo --out ./taplint-demo-output
```

## GitHub Actions

Run TapLint on every Pull Request using the official GitHub Action:

```yaml
- uses: Piedmont-Ridge-Labs/TapLint@v1
  with:
    apk: app/build/outputs/apk/debug/app-debug.apk
    source-dir: app/src/main
    fail-on: serious
```

## Links

- **Website:** https://taplint.com
- **GitHub:** https://github.com/Piedmont-Ridge-Labs/TapLint
- **License:** Apache-2.0
