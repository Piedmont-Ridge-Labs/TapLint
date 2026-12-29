<div align="center">

# TapLint

**Automated Android Accessibility & WCAG 2.1 Level AA Compliance CI Agent**

Catch touch-target, TalkBack, contrast, focus-order, and 200% font-scaling regressions on every Pull Request — with `.kt`/`.xml` source-mapped diffs, annotated screenshots, and 60fps crawl replay videos — ahead of the **April 26, 2027 DOJ ADA Title II** & **HHS Section 504** deadlines.

[![TapLint CI](https://github.com/Piedmont-Ridge-Labs/TapLint/actions/workflows/taplint-ci.yml/badge.svg)](https://github.com/Piedmont-Ridge-Labs/TapLint/actions/workflows/taplint-ci.yml)
[![npm](https://img.shields.io/npm/v/@piedmontridgelabs/taplint?color=1A4BE0&logo=npm)](https://www.npmjs.com/package/@piedmontridgelabs/taplint)
![Android API 34/35](https://img.shields.io/badge/Android-API%2034%20%2F%2035-3DDC84?logo=android&logoColor=white)
![WCAG 2.1 AA](https://img.shields.io/badge/Standard-WCAG%202.1%20Level%20AA-1A4BE0)
![UIAutomator 2.4.1](https://img.shields.io/badge/UIAutomator-2.4.1%20%2B%20ATF%204.1.1-4285F4)
![TypeScript CLI](https://img.shields.io/badge/CLI-TypeScript%20%2B%20Sharp-3178C6?logo=typescript&logoColor=white)

[How It Works](#how-it-works) • [What It Catches](#what-it-catches) • [Key Capabilities](#key-capabilities) • [Live Output](#live-pixel-8-pro-api-35-output) • [Quick Start](#quick-start) • [CLI Reference](#cli-reference) • [CI/CD](#github-actions-integration) • [Testing](#automated-testing) • [Roadmap](#roadmap)

<br/>

<table>
  <tr>
    <td align="center"><b>AnkiDroid · <code>WCAG 1.4.3</code></b><br/>2.35:1 button contrast (<code>#03A9F4</code> on <code>#E4F5FD</code>)</td>
    <td align="center"><b>ntfy · <code>WCAG 4.1.2 / 2.4.3</code></b><br/>Unlabeled close button + 53dp backward focus jump</td>
    <td align="center"><b>Exodus Privacy · <code>WCAG 1.4.3 / 2.4.6</code></b><br/>4.02:1 badge contrast + duplicate chip labels</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/images/showcase-ankidroid-contrast.png" width="230" alt="TapLint catching 2.35:1 button contrast in AnkiDroid" /></td>
    <td align="center"><img src="docs/images/showcase-ntfy-focus-order.png" width="230" alt="TapLint catching unlabeled close button and inverted focus order in ntfy" /></td>
    <td align="center"><img src="docs/images/showcase-exodus-badges.png" width="230" alt="TapLint catching low badge contrast and duplicate chip labels in Exodus Privacy" /></td>
  </tr>
</table>

```bash
npx --yes @piedmontridgelabs/taplint scan --apk app-debug.apk
```

</div>

---

> [!IMPORTANT]
> **Why now?** Under the DOJ ADA Title II final rule (28 CFR Part 35) and HHS Section 504 updates, public-sector, higher-ed, transit, and healthcare Android apps must meet **WCAG 2.1 Level AA** by **April 26, 2027**. TapLint automates black-box APK verification directly inside GitHub Actions — across both **Jetpack Compose** and **legacy XML View** screens, with zero source-code instrumentation required.

---

## How It Works

TapLint runs an **external black-box instrumentation APK** against any debug or release Android APK on a headless Android 14/15 (API 34/35) emulator where Jetpack Compose Semantics map cleanly to `AccessibilityNodeInfo`:

```mermaid
flowchart LR
    A["Push PR or Supply APK"] --> B["Optional Pre-Crawl Flow\nAuth + Deep-Link Seeds"]
    B --> C["Pass 1 · 1.0x Font Scale\nUIAutomator 2.4.1 BFS\n+ Google ATF + MP4 Capture"]
    C --> D["Pass 2 · 2.0x Font Scale\nCross-Pass Reflow Diff\n+ Clipping + MP4 Capture"]
    D --> E["taplint-cli (TypeScript)\nSharp Annotator +\n.kt/.xml Source Mapper"]
    E --> F["PR Comment + Diffs\nVPAT 2.5 HTML + 60fps Replay\n+ CI Merge Gate"]
```

- **True Black-Box Scanning:** `crawler-androidTest` is self-instrumented (`dev.taplint.crawler`), avoiding Android's matching-signing-key constraint so it can scan any third-party APK. `taplint-cli` auto-detects the target package name via `aapt2` and retries APK installation with uninstall/reclaim on low-storage emulators.
- **Hardened Deterministic BFS:** Deduplicates screens via SHA-256 structural `screen_hash`, bounds traversal (`--max-taps`), locks settled-frame bounds to prevent mid-animation box drift, scrolls vertical containers to uncover below-the-fold controls, auto-dismisses runtime permission prompts, and auto-advances onboarding/splash screens.
- **Dual-Pass 200% Text Scaling:** Switches `settings put system font_scale 2.0`, re-crawls, diffs control heights and text clipping across passes, and always restores `font_scale 1.0`, disables `show_touches`, and wipes temporary pre-crawl payloads from the device in `finally`.

---

## What It Catches

| # | Violation Class | WCAG 2.1 AA Criterion | Detection Engine | Auto-Suggested Fix |
| :---: | :--- | :--- | :--- | :--- |
| **#1** | Touch target below `48dp × 48dp` | `Android 48dp` (`WCAG 2.5.8` `<24px AA`, `2.5.5` `<44px AAA`, exceptions apply) | Google ATF `TouchTargetSizeCheck` | `Modifier.minimumInteractiveComponentSize()` + `sizeIn(minWidth = 48.dp, minHeight = 48.dp)` |
| **#2** | Missing TalkBack label / `contentDescription` | `WCAG 4.1.2` | Google ATF `SpeakableTextPresentCheck` | `contentDescription = stringResource(...)` |
| **#3** | Obfuscated / unresolvable accessibility `className` | `WCAG 4.1.2` | Google ATF `ClassNameCheck` | Standard Compose/Android semantics role or ProGuard/R8 keep rule |
| **#4** | Text contrast below `4.5:1` (`3.0:1` large) | `WCAG 1.4.3` | Google ATF `TextContrastCheck` *(occluded-overlay filtered)* | AA-compliant foreground color (e.g. `Color(0xFF595959)`) |
| **#5** | UI component / icon contrast below `3.0:1` | `WCAG 1.4.11` | Google ATF `ImageContrastCheck` *(exempts photos, logos & decorative images)* | High-contrast icon tint (`>= 3.0:1`) |
| **#6** | Fixed-height or ellipsized button clipped at `200%` font scale | `WCAG 1.4.4` | TapLint `FontScale200DeltaCheck` + `FontScale200ClipCheck` | `.defaultMinSize(minHeight = 48.dp)` + `softWrap = true` |
| **#7** | Duplicate clickable speakable labels | `WCAG 2.4.6` | Google ATF `DuplicateSpeakableTextCheck` | Unique descriptive action label per control |
| **#8** | Cyclic or backward vertical TalkBack focus order | `WCAG 2.4.3` | Google ATF `TraversalOrderCheck` + TapLint `SpatialFocusOrderCheck` | Reorder sibling views or set `traversalIndex` / `accessibilityTraversalAfter` |

---

## Key Capabilities

- **Exact `.kt` & `.xml` Source Mapping (`--source-dir`):** Indexes `.kt`, `.kts`, `.java`, and `.xml` files in your Android repo to attach exact file paths and line numbers (for example, `CheckoutScreen.kt:110` or `activity_legacy_insurance.xml:69`) to PR comment tables and GitHub-style diff file headers. Still works 100% black-box without `--source-dir`, falling back to `package:id/resourceTag`.
- **Authenticated Pre-Crawl Flows & Deep-Link Seeding (`--pre-crawl`, `--seed-deep-links`):** Executes declarative JSON login/navigation recipes (`deepLink`, `tapText`, `tapId`, `typeText`, `waitForText`, `pressBack`, `sleep`) before Pass 1 and Pass 2 so protected screens behind login walls are audited automatically. Resolves secrets from environment variables (`valueEnv` or `${VAR}`), redacts sensitive fields in CLI logs, and deletes the temporary payload from the device in `finally`.
- **60fps Crawl Replay Videos & Interactive VPAT 2.5 HTML Report:** Records Pass 1 (`1.0x`) and Pass 2 (`2.0x`) MP4 videos (`videos/pass1-crawl.mp4`, `videos/pass2-crawl.mp4`) with Android `show_touches` enabled and device-clock-synced `tapEvents` rendered as a **60fps canvas tap-ripple overlay** in `audit-report.html`. Includes GitHub-style green/red syntax-highlighted code diffs and an accessible click-to-enlarge screenshot lightbox (100% zoom toggle & keyboard navigation).
- **Local HTTP 206 Range Report Server (`taplint serve`):** Zero-dependency local HTTP server with `206 Partial Content` byte-range streaming so embedded MP4 crawl replays support instant click-to-seek scrubbing in any browser.

<details>
<summary><strong>Example Pre-Crawl Auth Recipe (<code>apps/scanner-core/examples/sandbox-login-flow.json</code>)</strong></summary>

```json
{
  "name": "CivicCare Authenticated Member Portal",
  "steps": [
    {
      "action": "deepLink",
      "uri": "taplint://login"
    },
    {
      "action": "typeText",
      "targetId": "login_email_input",
      "valueEnv": "TAPLINT_DEMO_EMAIL"
    },
    {
      "action": "typeText",
      "targetId": "login_password_input",
      "valueEnv": "TAPLINT_DEMO_PASS",
      "secret": true
    },
    {
      "action": "tapId",
      "resourceId": "login_submit_btn"
    },
    {
      "action": "waitForText",
      "text": "Member Benefits Portal",
      "timeoutMs": 6000
    }
  ],
  "seedDeepLinks": []
}
```

</details>

---

## Live Pixel 8 Pro (API 35) Output

Real screenshots and PR comment output captured automatically by `taplint-cli` on an Android 15 (API 35) Pixel 8 Pro emulator against `sandbox-app`:

<div align="center">

| Pass 1 (`1.0x`) · Compose (`#1–#3`) | Pass 1 (`1.0x`) · Legacy XML (`#4`) | Pass 2 (`2.0x` Font Scale) · Clipped (`#5`) |
| :---: | :---: | :---: |
| <img src="docs/images/pass1-compose-annotated.png" width="230" alt="Pass 1 Compose annotated screenshot showing violations #1, #2, and #3" /> | <img src="docs/images/pass1-xml-annotated.png" width="230" alt="Pass 1 Legacy XML annotated screenshot showing violation #4" /> | <img src="docs/images/pass2-font200-annotated.png" width="230" alt="Pass 2 200% font scale annotated screenshot showing clipped button #5" /> |

</div>

> ### TapLint Android WCAG 2.1 AA Check Failed (5 blocking violations)
> **Package:** `dev.taplint.sandbox` · **Runtime:** Android API 35 · **Score:** 62/100 · **Screens Crawled:** 7
>
> **Crawl recordings:** `videos/pass1-crawl.mp4` (Pass 1 (1.0x)) · `videos/pass2-crawl.mp4` (Pass 2 (2.0x Font Scale))
>
> | # | Severity | WCAG Criterion | Finding | Location | Measured |
> | :---: | :--- | :--- | :--- | :--- | :--- |
> | **#1** | Critical | `WCAG 4.1.2` | Missing contentDescription on interactive icon button | `CheckoutScreen.kt:110` | `contentDescription = null` |
> | **#2** | Serious | `Android 48dp / WCAG 2.5.5` | Touch target 32dp x 32dp below 48dp Android guideline (potential WCAG 2.5.5 AAA) | `CheckoutScreen.kt:205` | `32dp x 32dp` |
> | **#3** | Serious | `WCAG 1.4.3` | Low text contrast (2.85:1 (#999999 on #FFFFFF)) | `CheckoutScreen.kt:293` | `2.85:1 (#999999 on #FFFFFF)` |
> | **#4** | Serious | `WCAG 1.4.3` | Low text contrast (2.85:1 (#999999 on #FFFFFF)) | `activity_legacy_insurance.xml:69` | `2.85:1 (#999999 on #FFFFFF)` |
> | **#5** | Critical | `WCAG 1.4.4` | Button label clipped at 200% system font scale | `CheckoutScreen.kt:309` | `Fixed height(48dp) at 200% font_scale` |

<details>
<summary><strong>Example Auto-Generated Jetpack Compose Fix (#5 · WCAG 1.4.4 · <code>src/main/java/dev/taplint/sandbox/ui/CheckoutScreen.kt:309</code>)</strong></summary>

```diff
// src/main/java/dev/taplint/sandbox/ui/CheckoutScreen.kt:309 (primary_confirm_pay_btn) — clips text at 200% font_scale
  Button(
      modifier = Modifier
          .fillMaxWidth()
-         .height(40.dp),
+         .defaultMinSize(minHeight = 48.dp),
+     contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
  ) {
      Text(
          text = label,
-         maxLines = 1,
-         overflow = TextOverflow.Clip,
+         softWrap = true,
      )
  }
```
</details>

---

## Monorepo Layout

```text
TapLint/
├── action.yml                    # Drop-in reusable GitHub Action (uses: Piedmont-Ridge-Labs/Taplint@v1)
├── scripts/
│   ├── action-resolve-crawler.sh # Resolves/downloads prebuilt crawler APKs + SHA-256 verification
│   └── action-run-scan.sh        # Runs headless taplint scan inside android-emulator-runner
├── .github/workflows/
│   ├── taplint-ci.yml            # Dogfoods ./ composite action on API 35 KVM
│   └── release.yml               # Publishes prebuilt crawler APKs + taplint-cli tarball + v1 tag
├── docs/images/                  # Live Pixel 8 Pro API 35 annotated sample outputs
├── apps/
│   └── scanner-core/             # Real Android black-box accessibility engine
│       ├── examples/
│       │   └── sandbox-login-flow.json  # Example pre-crawl auth recipe using env secrets
│       ├── sandbox-app/          # Compose + legacy XML + MemberLoginActivity target APK
│       │                         # (debug = 5 bugs, cleanDebug = 0 bugs)
│       ├── crawler-androidTest/  # UIAutomator 2.4.1 + Google ATF 4.1.1 external BFS crawler
│       ├── taplint-cli/          # Node/TS adb runner, pre-crawl loader, .kt/.xml source mapper,
│       │                         # 200% font diff, Sharp annotator, HTML/MD/JSON reporters & HTTP 206 server
│       └── scripts/              # One-command live API 35 E2E harness + golden assertions
├── LICENSE                       # Apache License 2.0
└── README.md
```

---

## Quick Start

**Prerequisites:**
- **Node.js 22+** for `npx @piedmontridgelabs/taplint`, unit tests, and `demo`
- **Android SDK (`adb`, `aapt2`) + Android API 34/35 emulator** for live APK scans *(pre-built crawler APKs download automatically from GitHub Releases)*

### Fastest: Run Anywhere via `npx` (No Clone Required)

```bash
# 1. Smoke-test all report formats without an emulator
npx @piedmontridgelabs/taplint demo --out ./taplint-demo-output

# 2. Scan any APK on a running Android API 34/35 emulator (auto-downloads crawler APKs)
npx @piedmontridgelabs/taplint scan \
  --apk /path/to/any-app.apk \
  --source-dir /path/to/android-src \
  --max-taps 20 \
  --out ./taplint-output

# 3. Open the interactive report & 60fps video replays locally
npx @piedmontridgelabs/taplint serve ./taplint-output --port 4174
```

<details>
<summary><strong>Build & Run From Source (Monorepo Contributors)</strong></summary>

### 1. Build the Target & Black-Box Crawler APKs (`apps/scanner-core/`, requires JDK 17)

```bash
cd apps/scanner-core
./gradlew :sandbox-app:assembleDebug :crawler-androidTest:assembleDebug :crawler-androidTest:assembleDebugAndroidTest
```

### 2. Smoke-Test `taplint-cli` (No Emulator Required)

```bash
cd apps/scanner-core/taplint-cli
npm install
npm run build
npm run demo -- --out ./taplint-demo-output
```

### 3. Scan Any APK on a Local API 34/35 Emulator (Auto-Detects Package via `aapt2`)

```bash
cd apps/scanner-core/taplint-cli
node dist/cli.js scan \
  --apk /path/to/any-app.apk \
  --source-dir /path/to/android-src \
  --max-taps 20 \
  --out ./taplint-output
```

To scan authenticated flows behind a login screen using environment variables:

```bash
TAPLINT_DEMO_EMAIL="member@example.com" \
TAPLINT_DEMO_PASS="demo-secret" \
node dist/cli.js scan \
  --apk ../sandbox-app/build/outputs/apk/debug/sandbox-app-debug.apk \
  --source-dir ../sandbox-app \
  --pre-crawl ../examples/sandbox-login-flow.json \
  --out ./taplint-output
```

### 4. Open the Interactive Report & 60fps Video Replays

```bash
node dist/cli.js serve ./taplint-output --port 4174
```

</details>

**Generated artifacts in `taplint-output/`:**
- `annotated/*.png` — Screenshots annotated with numbered red bounding boxes (`#1`–`#N`)
- `videos/pass1-crawl.mp4` & `videos/pass2-crawl.mp4` — Pass 1 (`1.0x`) and Pass 2 (`2.0x`) crawl recordings *(omit with `--no-record`)*
- `report.json` — Machine-readable WCAG 2.1 Level AA findings, source locations, tap events, and pass telemetry
- `pr-comment.md` — GitHub PR comment markdown with source-linked collapsible Compose/XML diffs
- `audit-report.html` — Standalone, print-ready VPAT 2.5 executive audit report (embedded PNGs, click-to-enlarge lightbox, syntax-highlighted diffs, baseline status badges, and 60fps tap-ripple video players)
- `taplint.sarif` — OASIS SARIF 2.1.0 report with repo-relative regions and baseline suppressions for GitHub Code Scanning

---

## Drop-In GitHub Action (`Piedmont-Ridge-Labs/Taplint@v1`)

Any Android repository can run full dual-pass `1.0x` + `2.0x` black-box WCAG 2.1 AA audits without building TapLint's crawler locally — prebuilt crawler APKs are downloaded automatically from GitHub Releases (with SHA-256 verification):

```yaml
permissions:
  contents: read
  pull-requests: write
  security-events: write

jobs:
  wcag-audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Piedmont-Ridge-Labs/Taplint@v1
        with:
          apk: app/build/outputs/apk/debug/app-debug.apk
          source-dir: app/src/main
          pre-crawl: .taplint/login-flow.json
          baseline: .taplint/baseline-report.json
          fail-on: serious
```

**Action outputs:** `status` (`PASSED` | `FAILED`), `readiness-score`, `violations-count`, `blocking-count`, `report-json`, `audit-html`, `sarif-file`. Every run also writes a formatted table into `$GITHUB_STEP_SUMMARY`, uploads `taplint.sarif` to GitHub Code Scanning, and maintains a single sticky PR comment (`<!-- taplint-wcag-report -->`).

---

## CLI Reference

| Command | Flag / Arg | Default | Description |
| :--- | :--- | :--- | :--- |
| `scan` | `--apk <path>` | *(required)* | Target debug or release Android APK to scan |
| `scan` | `--package <app.id>` | Auto-detected via `aapt2` | Override target Android application ID |
| `scan` | `--source-dir <dir>` | — | Root Android source directory for `.kt`/`.kts`/`.java`/`.xml` file & verbatim patches |
| `scan` | `--source-prefix <dir>` | Auto from `--source-dir` | Repo-root-relative path prefix for SARIF artifact URIs |
| `scan` | `--baseline <report.json>` | — | Snapshot baseline report so CI fails only on new regressions |
| `scan` | `--fail-on <level>` | `any` | Blocking severity threshold (`any` \| `serious` \| `critical`) |
| `scan` | `--check-orientation` | `false` | Test landscape rotation reflow / portrait lock (`WCAG 1.3.4`) during Pass 1 |
| `scan` | `--pre-crawl <flow.json>` | — | Pre-crawl JSON recipe executed before Pass 1 & Pass 2 (supports `valueEnv` & `${VAR}`) |
| `scan` | `--seed-deep-links <uris>` | — | Comma-separated deep-link URIs to seed into crawler exploration |
| `scan` | `--max-taps <n>` | `20` | Maximum BFS tap budget per scan pass |
| `scan` | `--serial <device-id>` | Auto-selected | Explicit `adb` device/emulator serial |
| `scan` | `--out <dir>` | `./taplint-output` | Output directory for reports, screenshots, SARIF, and crawl videos |
| `scan` | `--no-record` | `false` | Skip MP4 screen recording during Pass 1 & Pass 2 |
| `scan` | `--no-fail` | `false` | Exit `0` even when blocking WCAG violations are found |
| `scan` | `--no-telemetry` | `false` | Disable anonymous usage ping for this run |
| `scan` | `--crawler-apk <path>` | Sibling build output | Override `crawler-androidTest-debug.apk` path |
| `scan` | `--crawler-test-apk <path>` | Sibling build output | Override `crawler-androidTest-debug-androidTest.apk` path |
| `serve` | `[dir]` / `--dir <dir>` | `./taplint-output` | Directory containing `audit-report.html` (or `index.html`) |
| `serve` | `--port <n>` | `4174` | Local HTTP port for the `206 Partial Content` range server |
| `serve` | `--host <addr>` | `127.0.0.1` | Bind host address |
| `demo` | `--out <dir>` | `./taplint-demo-output` | Generate synthetic annotated screenshots and all report formats without an emulator |

---

## Anonymous Telemetry

To understand overall CLI adoption and CI usage, `taplint-cli` sends a single best-effort anonymous ping to `https://taplint.com/api/ping` on `scan` and `demo` completion (1.5s timeout; errors silently ignored):

```json
{
  "command": "scan",
  "version": "0.1.6",
  "os": "linux",
  "isCi": true,
  "status": "passed"
}
```

**Never collected:** package names, APK paths, repository names, source code, findings, IP addresses, or any personal data.

**Opt out anytime:** set `DO_NOT_TRACK=1`, set `TAPLINT_NO_TELEMETRY=1`, or pass `--no-telemetry`.

---

## GitHub Actions Workflow Reference

[`.github/workflows/taplint-ci.yml`](.github/workflows/taplint-ci.yml) dogfoods [`action.yml`](action.yml) (`uses: ./`) on every pull request touching `action.yml`, `scripts/action-*.sh`, `apps/scanner-core/**`, or the workflow file, and supports `workflow_dispatch` inputs (`max_taps`, `sandbox_build`: `vulnerable` \| `clean`, `crawler_source`: `source` \| `release`). [`.github/workflows/release.yml`](.github/workflows/release.yml) builds and attaches prebuilt crawler APKs + `taplint-cli-*.tgz` + `SHA256SUMS.txt` on version tags (`v*.*.*`) and updates the floating `v1` tag.

---

## Automated Testing

```bash
# 1. Host CLI unit tests (< 1s, no emulator)
cd apps/scanner-core/taplint-cli && npm test

# 2. Live API 35 E2E suite (vulnerable APK catches all 4 WCAG criteria; cleanDebug APK verifies 0 false positives)
./apps/scanner-core/scripts/run-e2e-test.sh --avd Pixel_8_Pro_API_35
```

> [!TIP]
> Pass `--windowed` to watch the BFS crawler navigate the Compose and XML screens live on screen, `--keep-emulator` to leave the AVD running after the test completes, `--skip-clean` to run only the vulnerable APK check, or `--serial <device-id>` to target a specific `adb` device.

---

## Roadmap

Full details & completed milestones live in [`docs/ROADMAP.md`](docs/ROADMAP.md).

### Planned
- **Full VPAT 2.5 / ACR Generation:** Expand `taplint-cli` from the current VPAT 2.5 Preview into a full 50-criterion WCAG 2.1 Level A & AA matrix (`Supports`, `Partially Supports`, `Does Not Support`, `Not Applicable`, `Not Evaluated`) with auto-populated automated evidence, manual/TalkBack placeholders, and optional Revised Section 508 / EN 301 549 chapters.

### Deferred (Trigger-Based)
| Item | Why Deferred Now | Trigger to Build |
| :--- | :--- | :--- |
| **Autonomous LLM Auto-Fix PR Bot** | Deterministic Compose/XML diff snippets are faster, predictable, zero-hallucination, and free to operate. | After collecting 20+ real customer Compose layouts to evaluate patch accuracy — write better, clearer, context-aware PR review messages when pointing out violations + smarter Compose/XML fixes |
| **Authentication & Multi-Tenant SaaS Dashboard** | Early agency baseline audits are delivered via CLI + HTML/PDF reports and GitHub Actions. | After Customer #3 asks for a shared portal across client repos |
| **Database & Historical Compliance Trends** | GitHub PR artifacts + `report.json` provide zero-ops audit trails on day one. | Once monthly PR Guardrail subscribers need quarter-over-quarter score charts |
| **Stripe Billing & Self-Serve Checkout** | Invoicing / Payment Links work immediately for early audits and agency contracts. | When inbound self-serve PR Guardrail signups exceed 5/month |
| **Managed Cloud Emulator Fleet (KVM)** | GitHub-hosted Ubuntu runners already support KVM for Android 15 AVDs at near-zero cost. | When customers request web APK uploads without running GitHub Actions |

---

## README Badge

Show that your Android repository runs automated WCAG 2.1 AA checks on every PR:

```markdown
[![WCAG 2.1 AA Checked by TapLint](https://img.shields.io/badge/WCAG%202.1%20AA-Checked%20by%20TapLint-1A4BE0?logo=android&logoColor=white)](https://taplint.com)
```

---

## Open Source & Commercial Compliance

TapLint's core scanner, CLI, and GitHub Action are free and open source under the **Apache License 2.0**. Need a **full 50-criterion VPAT 2.5 / ACR**, **white-label client reports**, or a **done-for-you baseline APK audit** ahead of the April 26, 2027 DOJ ADA Title II deadline? Visit [taplint.com](https://taplint.com).

## License

Apache License 2.0 — Copyright 2026 **Piedmont Ridge Labs**. See [`LICENSE`](LICENSE) for details.

---

<div align="center">
<sub>Built by <a href="https://taplint.com">Piedmont Ridge Labs</a> for Android engineering teams & digital agencies shipping accessible mobile apps ahead of April 26, 2027.</sub>
</div>
