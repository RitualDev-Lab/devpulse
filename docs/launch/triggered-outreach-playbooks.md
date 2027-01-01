# Triggered Developer Outreach Playbooks (Signal-Based, Low-Noise)

> Rule: Never blast generic cold spam. Reach out **only** when a public repository or launch exhibits a concrete technical trigger you already verified, and provide working free value in 3 sentences.

---

## Trigger A — Maintainers with Frozen / Broken `next.ossinsight.io` README Badges

### Where to Find Verified Candidates
- GitHub code search: `next.ossinsight.io/widgets` in `README.md` on active repositories (`pushed:>2026-06-01`, `stars:50..5000`).

### Helpful Note / Discussion Template
> **Subject / Comment:** Broken OSSInsight widget on `[owner/repo]` + drop-in live SVG replacement
>
> Hey `[Maintainer Name]`, noticed the `next.ossinsight.io` embed in your README isn't rendering live stars/metrics anymore.
>
> We built an MIT-licensed replacement in DevPulse (`https://devpulse.ritualdev.in/ossinsight-alternative`) that caches daily GitHub clones/views past the 14-day cliff and generates edge-cached SVG badges for GitHub + 23 package registries.
>
> Free solo/OSS forever (or self-host via Cloudflare/Docker): you can preview your drop-in badge Markdown without signing up using `https://devpulse.ritualdev.in/ossinsight-alternative`.

---

## Trigger B — AI Coding Teams Committing `.cursorrules`, `CLAUDE.md`, or `.mcp.json`

### Where to Find Verified Candidates
- Recently updated open-source AI/SaaS repos or engineering posts discussing high Anthropic/OpenAI prompt costs or MCP config setups.

### Helpful Note Template
> **Subject:** Cut multi-turn Claude/Cursor token bloat on `[Repo/Product]` (10s local bench)
>
> Hi `[Name]`, saw `[Repo/Product]`'s MCP / Cursor workflow setup — super clean.
>
> If your team hits high token bills re-reading long files/logs or worries about `.env` secrets leaking in agent tool calls, try our open-source CLI locally with zero setup:
> `npx -y @ritualdev-lab/ctxguard bench --sample` (or `npx -y @ritualdev-lab/agentshield scan .`).
>
> Solo local CLI stays $0 MIT/Apache-2.0 forever; teams only pay (`$19/seat/mo` or `$29/mo` team gateway) when they want GitHub PR SARIF gates or shared fleet policy sync (`https://ritualdev.in/pricing/`).

---

## Trigger C — Maintainers Publishing Popular npm / PyPI / Rust / Go Releases

### Pre-Check (10 Seconds)
Open the package's live public report on DevPulse (e.g. `https://devpulse.ritualdev.in/pkg/npm/<package>` or `https://devpulse.ritualdev.in/pkg/pypi/<package>`) and confirm OSV CVE count + AST behavior badge status.

### Helpful Note Template
> **Subject:** Security & AST capability report + README badge for `[package]`
>
> Hey `[Maintainer Name]`, congrats on shipping `[package] v[version]`!
>
> DevPulse generated a live zero-login supply-chain report (OSV.dev CVEs + archive AST capability scan + SPDX check) for it here: `https://devpulse.ritualdev.in/pkg/[ecosystem]/[package]`.
>
> If you'd like a live README shield, you can copy the Behavior/Security SVG badge straight from that page or run `npx -y @ritualdev-lab/devpulse-cli status [package]` in your terminal.
