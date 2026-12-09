# TapLint Roadmap

## Completed Foundations
- **Core Black-Box Scanner & CI (`apps/scanner-core/`, `action.yml`, `.github/workflows/taplint-ci.yml`):**
  - `sandbox-app`: Jetpack Compose + legacy XML + authenticated login target APK (`debug` + `cleanDebug`).
  - `crawler-androidTest`: UIAutomator 2.4.1 + Google ATF 4.1.1 external BFS crawler.
  - `taplint-cli`: Dual-pass (`1.0x` / `2.0x`) orchestrator, `.kt`/`.xml` source mapper, Sharp bounding-box annotator, SARIF 2.1.0, 60fps MP4 tap-ripple replays, and `audit-report.html` (VPAT 2.5 Preview).
  - Reusable GitHub Action (`Piedmont-Ridge-Labs/Taplint@v1`) with sticky PR comments and Code Scanning SARIF upload.

---

## Planned Features

### 1. Full VPAT 2.5 / ACR Generation
Expand `taplint-cli` to output a full, criterion-by-criterion **VPAT 2.5 Accessibility Conformance Report (ACR)** (HTML / Markdown / DOCX-ready):
- **Full WCAG 2.1 Level A & AA Matrix:** All 50 success criteria with official VPAT conformance levels (`Supports`, `Partially Supports`, `Does Not Support`, `Not Applicable`, `Not Evaluated`) and `Remarks and Explanations`.
- **Auto-Populated Automated Criteria:** Derive status and evidence links for criteria covered by TapLint's dual-pass crawler (`1.3.4`, `1.4.3`, `1.4.4`, `1.4.11`, `2.4.3`, `2.4.6`, `2.5.5`, `2.5.8`, `4.1.2`, etc.).
- **Manual Audit Placeholders:** Pre-mark human/assistive-tech-only criteria (e.g., `1.1.1` alt-text quality, `1.2.x` captions, `2.1.1` keyboard/Switch Access, `3.3.x` error handling) as `Not Evaluated` with editable remark templates.
- **Regulatory Chapters:** Optional Revised Section 508 and EN 301 549 tables alongside WCAG 2.1 AA for DOJ ADA Title II & HHS Section 504 packets.

---

## Deferred / Trigger-Based Items *(Piedmont Ridge Labs)*

| Item | Why Deferred Now | Trigger to Build |
| :--- | :--- | :--- |
| **Autonomous LLM Auto-Fix PR Bot** | Deterministic Compose/XML diff snippets are faster, predictable, zero-hallucination, and free to operate. | After collecting 20+ real customer Compose layouts to evaluate patch accuracy — generate better, clearer, context-aware PR review messages when pointing out violations, plus context-aware `contentDescription` copy & multi-file refactors. |
| **Authentication & Multi-Tenant SaaS Dashboard** | Early agency baseline audits ($1,500 each) are delivered via CLI + standalone HTML/PDF reports and GitHub Actions. | After Customer #3 asks for a shared portal across multiple client repos. |
| **Database & Historical Compliance Trend Storage** | GitHub PR artifacts + repo-committed `report.json` provide zero-ops audit trails on day one. | Once monthly PR Guardrail subscribers need quarter-over-quarter executive score charts. |
| **Stripe Billing & Self-Serve Checkout** | Invoicing / Stripe Payment Links work immediately for $1,500 audits and $599/mo agency contracts. | When inbound self-serve $149/mo PR Guardrail signups exceed 5/month. |
| **Managed Cloud Emulator Fleet (Bare-Metal KVM)** | GitHub-hosted Ubuntu runners already support KVM hardware acceleration for Android 15 AVDs at near-zero infra cost. | When customers request web APK upload scans without running their own GitHub Actions minutes. |
