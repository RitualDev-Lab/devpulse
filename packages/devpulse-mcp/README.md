# @ritualdev-lab/devpulse-mcp

> **Official Model Context Protocol (MCP) server for DevPulse — inspect live crashes, OTel traces, uptime P95 latency & analytics in Claude Code, Cursor & Antigravity.**

[![npm](https://img.shields.io/npm/v/@ritualdev-lab/devpulse-mcp.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@ritualdev-lab/devpulse-mcp)
[![MCP](https://img.shields.io/badge/MCP-Stdio_Server-6366f1?style=flat-square)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE)

## Quick Start

```bash
npx -y @ritualdev-lab/devpulse-mcp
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
