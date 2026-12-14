# @ritualdev-lab/devpulse-mcp

> **Official Model Context Protocol (MCP) server for DevPulse — inspect live crashes, OTel traces, uptime P95 latency & analytics in Claude Code, Cursor & Antigravity.**

[![npm](https://img.shields.io/npm/v/@ritualdev-lab/devpulse-mcp.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@ritualdev-lab/devpulse-mcp)
[![MCP](https://img.shields.io/badge/MCP-Stdio_Server-6366f1?style=flat-square)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE)

## Quick Start

- **Supported Runtimes:** Node.js `>= 20.0.0` on Linux, macOS, and Windows (stdio MCP transport).
- **Zero-Install vs Global:** Run via `npx -y @ritualdev-lab/devpulse-mcp` inside MCP configs or install globally (`npm install -g @ritualdev-lab/devpulse-mcp`).
- **Companion Packages:** [`@ritualdev-lab/devpulse-cli`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-cli) (`npx -y @ritualdev-lab/devpulse-cli demo`) • [`@ritualdev-lab/devpulse-js`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-js) • [`@ritualdev-lab/devpulse-next`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-next)

```bash
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n' | DEVPULSE_API_KEY="dp_rw_..." npx -y @ritualdev-lab/devpulse-mcp
```

**Expected Output:**

```json
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2024-11-05","serverInfo":{"name":"devpulse-mcp","version":"1.0.2"},"capabilities":{"tools":{}}}}
```

## Configuration (Claude Code / Cursor / Antigravity)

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

## Features

- **Crash & Stacktrace Inspection**: Query live grouped errors and release regressions directly inside agent chat.
- **OTel Traces & Uptime Latency**: Read P95 monitor health and cross-signal anomaly telemetry.
- **Allowlist & Audit Analytics**: Enforces project-scoped MCP read/write key governance.

## Comparison with Alternatives

| Capability | `@ritualdev-lab/devpulse-mcp` | Manual Browser Tab Debugging | Generic HTTP Curl |
| :--- | :---: | :---: | :---: |
| **Structured agent tool responses** | ✅ Compact MCP JSON | ❌ Context-switching | ❌ Raw HTML/JSON dumps |
| **Grouped crashes + OTel traces + uptime** | ✅ Unified MCP server | ⚠️ Separate dashboards | ❌ Separate endpoints |
| **MCP key allowlist governance** | ✅ Enforced per call | N/A | ❌ Unaudited |


---

## Supported Environments, Security & Threat Boundaries

- **Runtime & Modes:** Node.js `>= 20` (`npx -y @ritualdev-lab/devpulse-mcp` via stdio MCP transport).
- **Egress Boundary:** Executes read/query requests over HTTPS exclusively against your configured `DEVPULSE_HOST` using your scoped `DEVPULSE_API_KEY`. No independent third-party endpoints are contacted.
- **Out of Scope:** Prompt injection embedded inside raw external crash payloads inspected by an MCP client, and host MCP client credential storage.
- **Policy & Links:** [SECURITY.md](../../SECURITY.md) • [CHANGELOG.md](../../CHANGELOG.md) • [LICENSE](../../LICENSE) (MIT)
