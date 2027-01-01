# Engineering Writeup — Replacing 5 Maintainer Dashboards Inside One Edge Worker

> Publish on Dev.to, Hashnode, and engineering blogs. Link back to runnable CLI proofs and `/ossinsight-alternative`.

---

## Suggested Title
**How We Built a Modular OSS Telemetry HQ (23 Registries, OTel, Sentry Envelopes & `<2KB` RUM) on Cloudflare Workers + Turso**

## Outline

### 1. The Fragmentation Tax for OSS & Indie Teams
- GitHub deletes clone/view traffic every **14 days**.
- `npm` and `PyPI` don't show unified cross-ecosystem release lift or CVE taint in one chart.
- Retiring `next.ossinsight.io` badges break thousands of `README.md` headers.
- Teams with **only a website** don't want npm/Git clutter; maintainers with **only Git + packages** don't want Web Audit/SEO tabs.

### 2. Modularity Without Separate Codebases (`src/lib/modules/registry.ts`)
- Show how `devpulse.json` + stack presets (`saas`, `packages`, `mcp`, `web-only`) filter both sidebar navigation and SSR data queries (`loadDashboardWorkspace(..., { scope })`).
- Users toggle modules directly in `/dashboard/settings` without rebuilding.

### 3. Reusing Standard Protocols Instead of Rebuilding 13 Incompatible SDKs
- Accept native **Sentry v11 envelopes** (`POST /api/v1/sentry/[projectId]/envelope`) for crashes + offload large payloads cleanly to Cloudflare R2.
- Accept native **OpenTelemetry OTLP/HTTP** (`traces` & `hostmetrics`) and **Grafana Loki push** payloads.
- Keep DevPulse's tiny edge tracker (`public/tracker.js`, `<2048B` Brotli enforced in CI) cookie-free by default.

### 4. Behavioral AST Capability Checks (Beyond CVE Lists)
- Inspect npm/PyPI/Go archives using Acorn AST traversal + constant folding (`"child_" + "process"`, bracket eval, base64/charCode reconstruction) surfaced on public `/pkg/[ecosystem]/[name]` intelligence pages and `/badge/behavior/...` SVG badges.

### 5. Reproduce in 10 Seconds
```bash
npx -y @ritualdev-lab/devpulse-cli demo
```
- Live Interactive Workspace: https://devpulse.ritualdev.in/dashboard?demo=1
- Package Security Report Example: https://devpulse.ritualdev.in/pkg/npm/%40ritualdev-lab/devpulse-js
- Badge Migrator: https://devpulse.ritualdev.in/ossinsight-alternative
- Source (MIT): https://github.com/RitualDev-Lab/devpulse
