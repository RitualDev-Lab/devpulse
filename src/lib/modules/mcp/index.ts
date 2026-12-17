import type { DevPulseModuleDefinition } from "../types";

export const mcpModule: DevPulseModuleDefinition = {
  id: "mcp",
  label: "MCP & AI Agents",
  description: "Model Context Protocol server registry status, per-tool calls, token spend, latency & allowlist audit.",
  navGroup: "Security & AI",
  optional: true,
  requiredSources: ["mcpServerName"],
  ingestEndpoints: [
    {
      method: "POST",
      path: "/api/v1/mcp",
      protocol: "MCP Telemetry & Policy",
      description: "Logs AI agent tool invocations, token costs, and allowlist enforcement.",
    },
  ],
  navPage: {
    href: "/dashboard/mcp",
    label: "MCP & AI Agents",
    iconKey: "bot",
    order: 30,
  },
  activation: { anyOf: ["hasMcp"] },
  widgets: [
    {
      id: "mcp_stats",
      title: "MCP Server",
      defaultW: 4,
      defaultH: 1,
      sourceField: "mcpServerName",
      snapshotKey: "mcp",
      conditionKey: "has_source_field",
    },
  ],
};
