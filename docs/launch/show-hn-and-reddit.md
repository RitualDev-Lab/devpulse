# DevPulse Launch Kit — Show HN, Reddit & Maintainer Communities

> Everything below cites verified architecture, CI-checked bundle limits, and live routes in `RitualDev-Lab/devpulse`. Keep posts transparent, technical, and reproducible.

---

## 1. Hacker News (Show HN)

- **Title Option A (Maintainer Problem):**  
  `Show HN: DevPulse – Open-source maintainer HQ (23 registries, OTel/Sentry ingest, <2KB RUM)`
- **Title Option B (OSSInsight + Multi-Tab Replacement):**  
  `Show HN: Modular OSS observability replacing OSSInsight badges, 14-day Git limits, and Sentry bloat`
- **URL:** `https://devpulse.ritualdev.in/dashboard?demo=1`
- **Repository:** `https://github.com/RitualDev-Lab/devpulse`

### First Comment (Technical Breakdown)

```markdown
Hey HN! I built DevPulse (MIT, https://github.com/RitualDev-Lab/devpulse) because maintaining open-source libraries meant juggling 5–6 tabs every week: GitHub Traffic (which permanently drops clones/views after 14 days), npm/PyPI/Crates pages without unified daily curves, retiring OSSInsight README badges, Sentry SDKs, and cookie-heavy web analytics.

We wanted one lightweight modular workbench on Cloudflare Workers + Turso libSQL + Cloudflare R2 where you turn OFF any module you don't use (`Web-only`, `Packages-only`, `MCP-only`, or full stack).

### What's implemented in the repo:
1. **Standard Ingest Instead of Vendor Lock-in:** Rather than forcing proprietary agents everywhere, `POST /api/v1/sentry/{projectId}/envelope` accepts standard Sentry SDK envelopes, `POST /api/v1/ingest/otlp/traces` & `/metrics` accept OpenTelemetry OTLP payloads, and `POST /api/v1/loki/api/v1/push` accepts Grafana Loki logs.
2. **23+ Package Registries + Behavioral AST Check:** Snapshots daily downloads across npm, PyPI, Crates.io, Go, Docker Hub, Homebrew, NuGet, RubyGems, Maven, and more—paired with OSV.dev CVE lookups and an Acorn JS / Python AST capability scanner (`/pkg/npm/@ritualdev-lab/devpulse-js`, `/badge/behavior/npm/@ritualdev-lab/devpulse-js.svg`).
3. **Sub-2KB Cookieless Web Analytics:** `/tracker.js` is enforced `< 2048 bytes` Brotli-compressed in CI, tracks pageviews and Core Web Vitals (`LCP`, `INP`, `CLS`, `TTFB`) without cookie banners by default, and joins slowdowns to checkout conversion paths.
4. **Source Maps, Hermes & Native Symbols:** Offloads large crash payloads to Cloudflare R2 (`>4KB`), resolves `.map`, React Native Hermes (`virtualOffset`), Android ProGuard/R8 `mapping.txt`, and pre-compiled SymCaches.
5. **AI Coding Loop (`@ritualdev-lab/devpulse-mcp`):** Exposes `triage_crash` (returns symbolicated stack + suspect commit git diff + breadcrumbs) and `get_incident_timeline` (5-stream correlation across deploys, package releases, flags, uptime, and error spikes) directly to Claude Code / Cursor.

### Try it in 10 seconds locally (zero signup):
```bash
npx -y @ritualdev-lab/devpulse-cli demo
```
Live interactive demo (no login): https://devpulse.ritualdev.in/dashboard?demo=1
OSSInsight badge migrator: https://devpulse.ritualdev.in/ossinsight-alternative

Would love critical feedback on the modular Settings toggle approach, edge-hosted Turso vs Postgres/ClickHouse scale mode (`DEVPULSE_STORAGE_MODE=scale`), and where symbolication or AST checks fall short!
```

---

## 2. Reddit Posts (Value-First, Zero Sales Spam)

### `r/selfhosted`
- **Title:** `I built an MIT self-hostable developer mission control (Next.js + libSQL or Postgres/ClickHouse) for Git traffic past 14 days, 23 package registries, OTLP & crashes`
- **Key Points:** Highlight Docker Compose + Cloudflare Workers self-hosting (`scripts/install-selfhost.sh`), scale mode (`postgres:16` + `clickhouse:24`), cookieless `<2KB` Brotli tracker, and modular ON/OFF workspace switches so solo projects don't carry empty dashboards.
- **Link:** `https://github.com/RitualDev-Lab/devpulse` & `https://devpulse.ritualdev.in/dashboard?demo=1`

### `r/webdev` & `r/opensource`
- **Title:** `GitHub still deletes repository clone & view analytics after 14 days — here is an open-source SVG badge & snapshot engine (also replaces retiring OSSInsight widgets)`
- **Key Points:** Show `npx -y @ritualdev-lab/devpulse-cli demo`, embeddable `/api/badge/downloads/...`, `/api/badge/stars/...`, and `/badge/behavior/...` SVG badges, plus the interactive converter at `https://devpulse.ritualdev.in/ossinsight-alternative`.

### `r/ClaudeAI`
- **Title:** `Built an open-source MCP server + context firewall workflow: feed live production crashes, suspect git diffs, and 5-stream incident timelines directly into Claude Code`
- **Key Points:** Compare pairing `@ritualdev-lab/ctxguard` (`npx -y @ritualdev-lab/ctxguard bench --sample`) to shrink token bloat locally with `@ritualdev-lab/devpulse-mcp` (`triage_crash` + `get_incident_timeline`) to debug real regressions without copy-pasting stack traces.
