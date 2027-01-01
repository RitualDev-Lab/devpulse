<div align="center">

# ⚡ DevPulse

### The Open-Source Developer Headquarters, Multi-Registry Telemetry & Observability Engine

[![GitHub Release](https://img.shields.io/github/v/release/RitualDev-Lab/devpulse?style=flat-square&color=6366f1&label=Release)](https://github.com/RitualDev-Lab/devpulse/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/RitualDev-Lab/devpulse/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/RitualDev-Lab/devpulse/actions/workflows/ci.yml)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/RitualDev-Lab/devpulse/codeql.yml?branch=main&style=flat-square&label=CodeQL)](https://github.com/RitualDev-Lab/devpulse/actions/workflows/codeql.yml)
[![Container Image](https://img.shields.io/badge/GHCR-ghcr.io%2Fritualdev--lab%2Fdevpulse-06b6d4?style=flat-square&logo=docker&logoColor=white)](https://github.com/RitualDev-Lab/devpulse/pkgs/container/devpulse)
[![GitHub Stars](https://img.shields.io/github/stars/RitualDev-Lab/devpulse?style=flat-square&color=f59e0b)](https://github.com/RitualDev-Lab/devpulse/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)](LICENSE)

[![Next.js 16](https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js)](https://nextjs.org)
[![Turso libSQL](https://img.shields.io/badge/Database-Turso%20libSQL-00E599?style=flat-square)](https://turso.tech)
[![Cloudflare](https://img.shields.io/badge/Edge-Cloudflare%20%2B%20R2-F38020?style=flat-square&logo=cloudflare)](https://pages.cloudflare.com)
[![Supabase Auth](https://img.shields.io/badge/Auth-Supabase-3ECF8E?style=flat-square&logo=supabase)](https://supabase.com)

**DevPulse** (`@ritualdev-lab/devpulse`) is an open-source developer command center and observability platform unifying **GitHub, GitLab, Bitbucket & Codeberg PRs**, **23+ package registries**, **OpenTelemetry OTLP traces**, **Loki structured logs**, **crash symbolication**, **Core Web Vitals RUM**, **OSV SBOM auditing**, **MCP agent analytics**, and **Stripe / Dodo Payments MRR**.

[🚀 Live Demo](https://devpulse.ritualdev.in/dashboard?demo=1) • [🔄 OSSInsight Alternative](https://devpulse.ritualdev.in/ossinsight-alternative) • [🐛 Public Bug Portal](https://devpulse.ritualdev.in/report/ritual-core) • [📘 OpenAPI Spec](./public/openapi.json) • [🤖 llms.txt](./public/llms.txt) • [🛡️ Security](./SECURITY.md)

</div>

### Zero-Friction 30-Second Quickstart

- **Supported Runtimes & Platforms:** Node.js `>= 20.0.0` (`devpulse-cli` supports `Node >= 18`), Python `>= 3.9` (`devpulse-sdk`), Linux, macOS, Windows, Cloudflare Workers & Docker.
- **Run vs Install:** Run CLI commands on demand with `npx -y @ritualdev-lab/devpulse-cli ...`, install SDKs per project (`npm install @ritualdev-lab/devpulse-js` / `pip install devpulse-sdk`), or self-host via Docker/Cloudflare.

```bash
# 1. Try a 5-second local telemetry simulation (zero API key or install required)
npx -y @ritualdev-lab/devpulse-cli demo

# 2. Fetch live npm + PyPI daily download rollup & badge URLs for any package
npx -y @ritualdev-lab/devpulse-cli status @ritualdev-lab/devpulse-js

# 3. Verify connectivity & runtime health with your project key (DEVPULSE_HOST / DEVPULSE_API_KEY)
npx -y @ritualdev-lab/devpulse-cli doctor --key dp_live_demo
```

<p align="center">
  <img src="assets/demo.gif" alt="DevPulse Live Terminal Demo" width="820" />
</p>

> 7-second terminal demo (see [`assets/demo.tape`](assets/demo.tape)): Booting unified multi-git PR, 23+ registry analytics, OTLP traces, and OSV SBOM feed locally.

### Architecture & Footprint Comparison

| Observability Workflow | Split Stack (OSSInsight + Sentry + PostHog) | With `DevPulse` | Scope / Basis |
| :--- | :---: | :---: | :---: |
| **Tools & logins needed** | `3–5` separate SaaS dashboards | **1 unified self-hosted cockpit** | Estimated workflow consolidation (`3–5` -> `1`) |
| **Web RUM client bundle** | `35–80 KB` third-party script | **`< 2 KB` cookie-free tracker** | Brotli-compressed `public/tracker.js` (CI size gate) |
| **Git + 23 registries + OTLP + CVE feed** | Fragmented webhooks & blind spots | **Unified libSQL + OSV + MCP feed** | Self-hostable (`MIT`, full schema ownership) |


---

## 📑 Table of Contents

- [Why DevPulse?](#-why-devpulse)
- [DevPulse vs. Alternatives](#-devpulse-vs-alternatives)
- [Core Platform Capabilities](#-core-platform-capabilities)
- [12 Zero-Bloat SDKs](#-12-zero-bloat-sdks)
- [Dynamic README SVG Badges](#-dynamic-readme-svg-badges)
- [Maintainer Companion CLI](#-maintainer-companion-cli)
- [Architecture](#-architecture)
- [Quick Start (Local Development)](#-quick-start-local-development)
- [Deploying to Cloudflare (Wrangler) & Self-Hosting](#-deploying-to-cloudflare-wrangler--self-hosting)
- [Security, Threat Boundaries & Registry Parity](#-security-threat-boundaries--registry-parity)
- [Contributing & Community](#-contributing--community)

---

## 🌟 Why DevPulse?

Modern developers and maintainers ship across too many disconnected dashboards:

* **Tab Overload:** Checking stars, PRs, CI status, and issues across 20+ repos across GitHub, GitLab, Bitbucket, or Codeberg takes dozens of open tabs.
* **GitHub's 14-Day Traffic Cliff:** GitHub permanently deletes clone and visitor traffic after 14 days. DevPulse snapshots daily traffic so you keep lifetime trends.
* **OSSInsight Shutdown & Frozen README Widgets:** Replaces retiring `next.ossinsight.io` badges and `api.ossinsight.io` endpoints with live edge-cached SVG shields.
* **Invisible Runtime Crashes in Packages & CLIs:** Registry APIs tell you download counts, not unhandled exceptions, failing environments, or minified stack traces.
* **Fragmented Observability & Revenue:** Traces, logs, uptime checks, feature flags, SBOM advisories, and Stripe / Dodo MRR belong in one place—not five separate SaaS bills.

---

## ⚖️ DevPulse vs. Alternatives

| Capability | ⚡ DevPulse | OSSInsight | Sentry | PostHog / Plausible |
| :--- | :---: | :---: | :---: | :---: |
| **Multi-Git PRs & Lifetime Traffic** (GitHub, GitLab, Bitbucket, Codeberg) | ✅ | GitHub only (sunsetting) | ❌ | ❌ |
| **23+ Package Registries** (npm, PyPI, Crates, Docker, Go, NuGet, Homebrew…) | ✅ | ❌ | ❌ | ❌ |
| **Crash Diagnostics, Source Maps & DWARF Symbolication** | ✅ | ❌ | ✅ | Partial |
| **OpenTelemetry (OTLP) Traces & Grafana Loki Logs** | ✅ | ❌ | Traces only | ❌ |
| **Cookie-Free `<2KB` Web Analytics & Core Web Vitals RUM** | ✅ | ❌ | Partial | ✅ |
| **OSV.dev SBOM CVE Scanning + 1-Click Fix PRs** | ✅ | ❌ | ❌ | ❌ |
| **MCP Tool-Call Analytics & Allowlist Governance** | ✅ | ❌ | ❌ | ❌ |
| **Feature Flags with Crash-Triggered Auto-Rollback** | ✅ | ❌ | ❌ | Flags only |
| **Stripe & Dodo Payments MRR Telemetry** | ✅ | ❌ | ❌ | ❌ |
| **Dynamic SVG Badges + Custom Branded Status Portals** | ✅ | Retiring | ❌ | ❌ |
| **Zero-Cost Edge Hosting (Cloudflare + Turso + R2) / Self-Host** | ✅ MIT | ❌ | Complex | Heavy |

---

## ✨ Core Platform Capabilities

### 1. 📊 Multi-Git & 23+ Package Ecosystem Intelligence
* **Multi-Git Activity Hub:** Unified PRs, open issues, stars, forks, release tags, DORA metrics, and webhook sync across **GitHub**, **GitLab** (SaaS & self-hosted), **Bitbucket**, and **Codeberg / Gitea / Forgejo**.
* **23+ Package Registries:** **npm**, **PyPI**, **Crates.io**, **Go Modules**, **Docker Hub**, **VS Code Marketplace**, **Open VSX**, **MCP Registries**, **NuGet**, **RubyGems**, **Packagist**, **pub.dev**, **JSR**, **Hex.pm**, **Anaconda**, **CRAN**, **Homebrew**, **Maven Central**, **C++ (Conan/vcpkg)**, **Swift**, **Hackage**, **MetaCPAN**, **LuaRocks**, and **Julia**.
* **Smart Adaptive Cards:** Drag-and-drop 2D grid only surfaces cards for ecosystems your project actually ships.

### 2. 🛡️ Crash Diagnostics, Symbolication & AI Root-Cause Analysis
* **Ingest Endpoints:** `POST /api/v1/event` and Sentry v11 envelope drop-in `POST /api/v1/sentry/{projectId}/envelope`.
* **Source Map & DWARF Symbolication:** Upload `.map` or `.dwarf.json` artifacts via CLI (`npx @ritualdev-lab/devpulse-cli upload-sourcemaps`) to decode minified frames back to exact source lines.
* **Heavy Payload Offload (R2 / BYOS):** Traces and crash dumps `>4KB` automatically stream to Cloudflare R2 or your own S3-compatible bucket.
* **Root-Cause Diagnosis:** Commit-to-crash correlation and deterministic/Gemini-powered root-cause summaries with 1-click issue status toggles (`unresolved`, `resolved`, `ignored`, `pending_release`).

### 3. 🔭 Full-Stack Observability (OTLP Traces, Loki Logs, RUM & Synthetics)
* **OpenTelemetry OTLP/HTTP Traces:** `POST /api/v1/ingest/otlp/traces` with flame-graph span waterfalls linked bi-directionally to crash events.
* **Grafana Loki Push Compatible:** `POST /api/v1/loki/api/v1/push` with spike detection, PII scrubbing, and saved log queries.
* **Cookie-Free Web Analytics & RUM:** `<script defer src="https://devpulse.ritualdev.in/tracker.js" data-project="YOUR_PUBLIC_WRITE_KEY"></script>` (`<2KB`, zero cookies by default, HMAC rotating visitor IDs) + p75 Core Web Vitals (`LCP`, `INP`, `CLS`, `TTFB`).
* **Uptime, Cron Heartbeats & SLA:** Edge HTTP monitors, P95 latency tracking, cron dead-man switches, and maintenance suppression windows.

### 4. 🤖 MCP Analytics, Feature Flags & Security Center
* **MCP & AI Agent Telemetry:** Track per-tool call volume, latency (`p50`/`p95`), token cost, and enforce tool allowlists via `/api/v1/mcp`.
* **A/B Feature Flags:** Deterministic user bucketing + crash-rate-triggered automatic rollback.
* **Supply-Chain & SBOM Center:** Live **OSV.dev** vulnerability scanning, SPDX license auditing, **OpenSSF Scorecard** checks, and 1-click GitHub Fix PR creation.
* **Defense Suite Control Plane:** Unified security telemetry ingest (`/api/v1/defense` & `/api/v1/ingest/unified`) for AgentShield, DBShield, SkillPrism, PromptShield, and web-sec-auditor.

### 5. 📬 Public Bug Portals, Status Pages & Custom Domains
* **Zero-Login Bug & Feedback Hub (`/report/[slug]`):** End-users can submit crash logs, reproduction steps, and upvote roadmap items—protected by Cloudflare Turnstile and fail-closed rate limiting.
* **Branded Portals (`*.devpulse.ritualdev.in` & Custom Domains):** Automated DV SSL provisioning via Cloudflare for SaaS, scoped custom CSS, and 10+ preset themes.

### 6. 💰 Developer Revenue Engine
* Connect **read-only** API keys for **Stripe** or **Dodo Payments** (plus GitHub Sponsors) to monitor MRR, 30-day net volume, active subscriptions, and churn alongside engineering metrics.

---

## 📦 12 Zero-Bloat SDKs

All 12 official SDKs live in [`packages/`](./packages):

| Language / Target | Package Directory | Highlights |
| :--- | :--- | :--- |
| **JavaScript / TypeScript** | [`packages/devpulse-js`](./packages/devpulse-js) | Crash capture, breadcrumbs, release health, ESM/CJS + CLI source maps |
| **Python** | [`packages/devpulse-py`](./packages/devpulse-py) | Standard-library `urllib` `sys.excepthook` — 0 extra dependencies |
| **Rust** | [`packages/devpulse-rs`](./packages/devpulse-rs) | Panic hook + DWARF symbolication helper |
| **Go** | [`packages/devpulse-go`](./packages/devpulse-go) | Recover middleware + structured error beacon |
| **.NET (C#)** | [`packages/DevPulse.Sdk`](./packages/DevPulse.Sdk) | `AppDomain` unhandled exception + async task hooks |
| **JVM (Java / Kotlin)** | [`packages/devpulse-jvm`](./packages/devpulse-jvm) | Uncaught exception handler + Maven/Gradle ready |
| **PHP** | [`packages/devpulse-php`](./packages/devpulse-php) | Exception/shutdown handler for Laravel, Symfony & CLI |
| **Ruby** | [`packages/devpulse-rb`](./packages/devpulse-rb) | `at_exit` / Rack middleware crash reporter |
| **Swift** | [`packages/DevPulseSwift`](./packages/DevPulseSwift) | Apple / server-side Swift Package Manager client |
| **C++** | [`packages/devpulse-cpp`](./packages/devpulse-cpp) | Header-only (`devpulse.hpp`) + `vcpkg.json` |
| **Flutter / Dart** | [`packages/devpulse_flutter`](./packages/devpulse_flutter) | `FlutterError.onError` + `PlatformDispatcher` hooks |
| **Model Context Protocol** | [`packages/devpulse-mcp`](./packages/devpulse-mcp) | MCP tool telemetry & policy wrapper |

### Minimal Zero-Dependency Quickstarts

<details>
<summary><strong>Python (Zero Pip Dependencies)</strong></summary>

```python
import sys, traceback, platform, json, urllib.request

class DevPulseTracker:
    def __init__(self, api_key="YOUR_PROJECT_API_KEY", endpoint="https://devpulse.ritualdev.in/api/v1/event"):
        self.api_key = api_key
        self.endpoint = endpoint
        sys.excepthook = self._handle_exception

    def _handle_exception(self, exc_type, exc_value, exc_traceback):
        try:
            payload = {
                "errorName": str(exc_type.__name__),
                "message": str(exc_value),
                "stackTrace": "".join(traceback.format_exception(exc_type, exc_value, exc_traceback)),
                "runtime": f"python {platform.python_version()}",
                "os": f"{platform.system()} {platform.release()}",
                "version": "1.0.0",
            }
            req = urllib.request.Request(
                self.endpoint,
                data=json.dumps(payload).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {self.api_key}",
                },
            )
            urllib.request.urlopen(req, timeout=3)
        except Exception:
            pass

tracker = DevPulseTracker()
```

</details>

<details>
<summary><strong>Node.js / TypeScript (Zero npm Dependencies)</strong></summary>

```javascript
export function initDevPulse({ apiKey = "YOUR_PROJECT_API_KEY", version = "1.0.0" } = {}) {
  const report = async (err, name) => {
    try {
      await fetch("https://devpulse.ritualdev.in/api/v1/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          errorName: err?.name || name,
          message: err?.message || String(err),
          stackTrace: err?.stack || null,
          runtime: `node ${process.version}`,
          os: `${process.platform} ${process.arch}`,
          version,
        }),
      });
    } catch {}
  };

  process.on("uncaughtException", (err) => report(err, "UncaughtException"));
  process.on("unhandledRejection", (reason) => report(reason, "UnhandledRejection"));
}
```

</details>

---

## 🛡️ Dynamic README SVG Badges

Embed real-time, CSP-sandboxed SVG shields directly in your repository `README.md`:

```markdown
[![DevPulse Downloads](https://devpulse.ritualdev.in/api/badge/downloads/ritual-core.svg)](https://devpulse.ritualdev.in)
[![DevPulse Stars](https://devpulse.ritualdev.in/api/badge/stars/ritual-core.svg)](https://devpulse.ritualdev.in)
[![DevPulse Health](https://devpulse.ritualdev.in/api/badge/health/ritual-core.svg)](https://devpulse.ritualdev.in)
[![DevPulse Security](https://devpulse.ritualdev.in/api/badge/security/ritual-core.svg)](https://devpulse.ritualdev.in)
```

Migrating from **OSSInsight**? Use the interactive converter at [`devpulse.ritualdev.in/ossinsight-alternative`](https://devpulse.ritualdev.in/ossinsight-alternative).

---

## 💻 Maintainer Companion CLI

Query downloads, crashes, and upload source maps straight from your terminal (`cli/bin/devpulse.js`):

```bash
npx @ritualdev-lab/devpulse-cli login          # hidden prompt; verifies the key, stores it (0600) under ~/.config/devpulse
npx @ritualdev-lab/devpulse-cli status ritual-core
npx @ritualdev-lab/devpulse-cli crashes --project ritual-core --tail
npx @ritualdev-lab/devpulse-cli upload-sourcemaps --release v1.0.0 --dir ./dist
npx @ritualdev-lab/devpulse-cli logout        # removes the stored key
```

Keys resolve in this order: `--key`, `DEVPULSE_API_KEY` (or `DEVPULSE_TOKEN`), then the stored login. Prefer `login` or an environment variable; `--key` lands in shell history.

### Release gate in CI

`.github/actions/release-gate` fails the job unless the SLO gate passes. On pull requests, pass `github-token` to post or update a sticky comment with the verdict, crash-free rate, burn rate, and CLI status. The job needs `pull-requests: write` for that comment:

```yaml
permissions:
  contents: read
  pull-requests: write
steps:
  - uses: RitualDev-Lab/devpulse/.github/actions/release-gate@main
    with:
      api-key: ${{ secrets.DEVPULSE_API_KEY }}
      release: ${{ github.sha }}
      github-token: ${{ github.token }}
```

---

## 🏗️ Architecture

```
                         [ SDKs / CLI / Webhooks / Browsers ]
                                          │
                                          ▼
                ┌───────────────────────────────────────────────────┐
                │        CLOUDFLARE EDGE / CUSTOM DOMAINS           │
                │   (Next.js 16 + OpenNext + Security Headers)      │
                └───────────┬───────────────────┬───────────────────┘
                            │                   │
         ┌──────────────────┘                   └──────────────────┐
         ▼                                                         ▼
┌─────────────────────┐                                   ┌─────────────────────┐
│   IDENTITY & IAM    │                                   │   TURSO (libSQL)    │
│ • Supabase GitHub   │                                   │ • Projects & Layout │
│ • SAML 2.0 / OIDC   │                                   │ • Metrics & Traces  │
│ • SCIM v2 / OpenFGA │                                   │ • Audit Hash Chain  │
└─────────────────────┘                                   └──────────┬──────────┘
                                                                     │
                                                                     ▼
                                                          ┌─────────────────────┐
                                                          │   CLOUDFLARE R2     │
                                                          │   (or BYOS S3)      │
                                                          │ • >4KB Crash Dumps  │
                                                          │ • Source Maps/DWARF │
                                                          └─────────────────────┘
```

---

## 🚀 Quick Start (Local Development)

### Prerequisites
* [Node.js 20+](https://nodejs.org)
* [Turso CLI](https://turso.tech) (`turso dev` for local libSQL; `file:` URLs are not supported by `@libsql/client/web`)

### 1. Clone & Install
```bash
git clone https://github.com/RitualDev-Lab/devpulse.git
cd devpulse
npm ci --ignore-scripts
```

### 2. Configure Environment
```bash
cp .env.example .env.local
```
Set your `TURSO_DATABASE_URL` (e.g. `http://127.0.0.1:8080` from `turso dev --db-file local.db`), `TURSO_AUTH_TOKEN`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and security keys (`SECRET_ENCRYPTION_KEY`, `AUDIT_CHAIN_KEY`, `CRON_SECRET`, `TURNSTILE_SECRET_KEY`).

### 3. Push Schema, Seed & Run
```bash
npx drizzle-kit push --force
npx tsx src/db/run-seed.ts
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) (or [http://localhost:3000/dashboard?demo=1](http://localhost:3000/dashboard?demo=1) with `DEVPULSE_PUBLIC_DEMO_PROJECT=true`).

### 4. Verify Checks
```bash
npm run typecheck
npm test
npm run lint
```

---

## ☁️ Deploying to Cloudflare (Wrangler) & Self-Hosting

### Cloudflare Workers + Static Assets via Wrangler
```bash
npm run build:cf
npx wrangler deploy --env production
# Or preview in staging:
npx wrangler deploy --env staging
```
Configure runtime secrets per environment via `npx wrangler secret put <KEY> --env <staging|production>` (see [`wrangler.toml`](./wrangler.toml) and [`.env.example`](./.env.example)). Native bindings include **R2 (`DEVPULSE_R2`)**, **Cloudflare Queues (`DEVPULSE_INGEST_QUEUE` + DLQ)**, **Analytics Engine (`DEVPULSE_AE`)**, **Durable Objects (`DevPulseLiveRoom`, `DevPulseRateLimiter`)**, and **Cron Triggers (`0 */6 * * *`)**.

### Docker / GHCR Container
```bash
docker pull ghcr.io/ritualdev-lab/devpulse:latest
# or build locally:
docker compose up --build
```
Enterprise VPC deployment templates (Helm + NetworkPolicy + PostgreSQL RLS + Terraform) live under [`deploy/`](./deploy) — see [`deploy/ENTERPRISE_ARCHITECTURE.md`](./deploy/ENTERPRISE_ARCHITECTURE.md).

---

## 🔐 Security, Threat Boundaries & Registry Parity

* **No Registry Publish Tokens Required:** Public GitHub/npm/PyPI/Crates metrics use public APIs or user-supplied read-only tokens.
* **Encryption & Tamper-Evident Controls:** Versioned AES-256-GCM ([`crypto.ts`](./src/lib/security/crypto.ts)) + KMS envelope module ([`kms-envelope.ts`](./src/lib/security/kms-envelope.ts)), plus HMAC-SHA256 hash-chained `audit_logs` verifiable via `/api/v1/security/audit/verify`.
* **Enterprise Identity:** SAML 2.0 (`@node-saml/node-saml`), OIDC PKCE with JWKS verification, SCIM v2 directory sync, and optional OpenFGA ReBAC.
* **Threat Model & Data Boundaries:** Self-hosted deployments keep telemetry in your own `libSQL`/`SQLite` + R2/S3 storage; client SDKs transmit only to your configured `DEVPULSE_HOST` (or local `http://localhost:3000`) and may buffer offline retries to local disk. DevPulse provides technical controls aligned with DPDP/GDPR/SOC 2 workflows rather than formal audit certification. See [SECURITY.md](./SECURITY.md) (`security@ritualdev.in`) for full threat boundaries.
* **Runtime & Registry Parity:** Self-hosted server & JS/Next/MCP packages target **Node.js `>= 20`** (`@ritualdev-lab/devpulse-cli` supports `Node.js >= 18`); Python SDK (`devpulse-sdk`) targets **Python `>= 3.9`**. See [CHANGELOG.md](./CHANGELOG.md), [API OpenAPI Spec](./public/openapi.json), and [ACCESSIBILITY.md](./ACCESSIBILITY.md).

---

## 🤝 Contributing & Community

Contributions, bug reports, and feature ideas are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

- ⭐ Star the repo if DevPulse saves you time across your packages and repositories!
- 🐛 [Open an Issue](https://github.com/RitualDev-Lab/devpulse/issues/new/choose)
- 📥 [Pull Requests](https://github.com/RitualDev-Lab/devpulse/pulls)

---

## 💖 Sponsor & Support Open-Source Development

DevPulse is open-source under the MIT License. Your sponsorship supports multi-registry synchronization, OpenTelemetry/Loki telemetry collectors, and maintainer tooling.

<div align="center">

[![GitHub Sponsors](https://img.shields.io/badge/GitHub_Sponsors-RitualDev--Lab-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/RitualDev-Lab)
[![Sponsor on Dodo Payments](https://img.shields.io/badge/Sponsor_via_Dodo-Payments-8b5cf6?style=for-the-badge&logo=shield&logoColor=white)](https://checkout.dodopayments.com/buy/pdt_0NpjONGugY5QkrFDUaPva)
[![Interactive Donation Portal](https://img.shields.io/badge/Donation_Portal-Cards%20%7C%20UPI%20%7C%20Apple%20Pay-ff5964?style=for-the-badge&logo=heart&logoColor=white)](https://ritualdev.in/donate)

<br/>

[**❤️ GitHub Sponsors**](https://github.com/sponsors/RitualDev-Lab) &nbsp;•&nbsp; [**⚡ Dodo Payments Checkout**](https://checkout.dodopayments.com/buy/pdt_0NpjONGugY5QkrFDUaPva) &nbsp;•&nbsp; [**🎁 Interactive Donation Portal (USD & INR UPI)**](https://ritualdev.in/donate)

</div>

---

## 📄 License

Released under the [MIT License](./LICENSE). Built with ⚡ by [RitualDev-Lab](https://github.com/RitualDev-Lab).
