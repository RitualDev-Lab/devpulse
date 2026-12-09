# @ritualdev-lab/devpulse-cli

> **DevPulse CLI for telemetry health checks, live crash tailing, source-map uploads & DWARF/dSYM SymCache pre-compilation.**

[![npm](https://img.shields.io/npm/v/@ritualdev-lab/devpulse-cli.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@ritualdev-lab/devpulse-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE)

<p align="center">
  <img src="https://raw.githubusercontent.com/RitualDev-Lab/devpulse/main/assets/demo.gif" alt="DevPulse CLI Telemetry Demo" width="820" />
</p>

## Quick Start

- **Supported Runtime:** Node.js `>= 18` on Linux, macOS, and Windows.
- **Install vs Zero-Install:** Run once with `npx -y @ritualdev-lab/devpulse-cli ...` or install globally via `npm install -g @ritualdev-lab/devpulse-cli`.

```bash
export DEVPULSE_HOST="https://devpulse.ritualdev.in"
npx -y @ritualdev-lab/devpulse-cli health --key dp_live_...
# Expected output: [OK] Ingest health 200 OK (latency: 42ms)
```

## Features

- **Source Map & Artifact Uploads**: Uploads build source maps with release SHA binding.
- **Client-Side SymCache Compilation**: Pre-compiles DWARF/dSYM debug artifacts before upload.
- **Live Crash Tailing & Health Checks**: Inspects ingestion latency and error spikes directly from your terminal.

## Configuration

```bash
export DEVPULSE_API_KEY="dp_live_..."
export DEVPULSE_HOST="https://devpulse.ritualdev.in"
```

## Comparison with Alternatives

| Capability | `@ritualdev-lab/devpulse-cli` | Heavyweight APM CLIs | Manual Upload Scripts |
| :--- | :---: | :---: | :---: |
| **Native binary overhead** | ✅ Pure JS zero-bloat | ❌ Multi-MB Rust/Go binary required | ⚠️ Fragile bash |
| **Source maps + SymCache** | ✅ Both built-in | ⚠️ Platform-specific | ❌ Missing SymCache |
| **Live crash tailing** | ✅ Streaming CLI | ⚠️ Dashboard only | ❌ None |


---

## Supported Environments, Security & Threat Boundaries

- **Runtime:** Node.js `>= 18` (`npx @ritualdev-lab/devpulse-cli` or `npm install -g @ritualdev-lab/devpulse-cli`).
- **Egress Boundary:** Commands (`tail`, `health`, `sourcemaps`, `symcache`) communicate only with your configured `DEVPULSE_HOST` (`--host`); DWARF/dSYM SymCache compilation runs locally before optional symbol upload.
- **Out of Scope:** Un-scrubbed secrets embedded inside local crash payloads or debug symbols prior to upload, and compromised CI/host credentials.
- **Policy & Links:** [SECURITY.md](../../SECURITY.md) • [CHANGELOG.md](../../CHANGELOG.md) • [LICENSE](../../LICENSE) (MIT)
