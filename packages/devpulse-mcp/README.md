# @ritualdev-lab/devpulse-mcp

> **Official Model Context Protocol (MCP) server for DevPulse — inspect live crashes, root-cause git diffs (`triage_crash`), 5-stream incident timelines, OTel traces, and uptime P95 latency inside Claude Code, Cursor, Windsurf & Antigravity.**

[![npm](https://img.shields.io/npm/v/@ritualdev-lab/devpulse-mcp.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@ritualdev-lab/devpulse-mcp)
[![MCP](https://img.shields.io/badge/MCP-Stdio_Server-6366f1?style=flat-square)](https://modelcontextprotocol.io/)
[![Live MCP Demo](https://img.shields.io/badge/Live_Demo-MCP_Analytics-10b981?style=flat-square)](https://devpulse.ritualdev.in/dashboard/mcp?demo=1)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE)

## Quick Start (10 Seconds)

- **Supported Runtimes:** Node.js `>= 20.0.0` on Linux, macOS, and Windows (stdio MCP transport).
- **Zero-Install vs Global:** Run via `npx -y @ritualdev-lab/devpulse-mcp` inside MCP configs or install globally (`npm install -g @ritualdev-lab/devpulse-mcp`).
- **Explore Live:** [Interactive MCP Demo](https://devpulse.ritualdev.in/dashboard/mcp?demo=1) · [Docs](https://devpulse.ritualdev.in/docs) · [OpenAPI 3.1](https://devpulse.ritualdev.in/openapi.json) · [`llms.txt`](https://devpulse.ritualdev.in/llms.txt)
- **Companion Packages:** [`@ritualdev-lab/devpulse-cli`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-cli) (`npx -y @ritualdev-lab/devpulse-cli demo`) · [`@ritualdev-lab/devpulse-js`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-js) · [`@ritualdev-lab/devpulse-next`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-next) · [`@ritualdev-lab/devpulse-react-native`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-react-native)

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n' | DEVPULSE_API_KEY="dp_rw_..." npx -y @ritualdev-lab/devpulse-mcp
```

## Configuration (Claude Code / Cursor / Windsurf / Antigravity)

```json
{
  "mcpServers": {
    "devpulse": {
      "command": "npx",
      "args": ["-y", "@ritualdev-lab/devpulse-mcp"],
      "env": {
        "DEVPULSE_HOST": "https://devpulse.ritualdev.in",
        "DEVPULSE_API_KEY": "dp_rw_your_read_write_key"
      }
    }
  }
}
```

## Exposed MCP Tools

| Tool | What It Returns |
| :--- | :--- |
| **`triage_crash`** | Symbolicated stack trace, session breadcrumbs, suspect commit SHA, actual git diff, and affected feature flags in one payload |
| **`get_incident_timeline`** | Unified 5-stream timeline correlating Git deployments, npm/PyPI releases, flag rollbacks, uptime dips & crash spikes |
| **`list_projects`** | Accessible DevPulse projects & configured ecosystems |
| **`get_crashes`** | Grouped runtime exceptions sorted by severity, release, and lost revenue / funnel impact |
| **`get_traces`** | OpenTelemetry OTLP distributed trace waterfalls & p95 slow spans |
| **`get_uptime`** | Multi-region HTTP/heartbeat availability and latency percentiles |

## Supported Environments, Security & Threat Boundaries

- **Runtime & Modes:** Node.js `>= 20` (`npx -y @ritualdev-lab/devpulse-mcp` via stdio MCP transport).
- **Egress Boundary:** Executes read/query requests over HTTPS exclusively against your configured `DEVPULSE_HOST` using your scoped `DEVPULSE_API_KEY`. No independent third-party endpoints are contacted.
- **Policy & Links:** [SECURITY.md](../../SECURITY.md) · [CHANGELOG.md](../../CHANGELOG.md) · [LICENSE](../../LICENSE) (MIT)
