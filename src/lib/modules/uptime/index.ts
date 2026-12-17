import type { DevPulseModuleDefinition } from "../types";

export const uptimeModule: DevPulseModuleDefinition = {
  id: "uptime",
  label: "Uptime & Synthetics",
  description: "Multi-region synthetic HTTP probes, heartbeat dead-man switches, p95 latency, and SLO burn rates.",
  navGroup: "Observability",
  optional: true,
  requiredSources: [],
  ingestEndpoints: [
    {
      method: "GET",
      path: "/api/v1/ping/[monitorKey]",
      protocol: "Heartbeat Cron Ping",
      description: "Receives scheduled job and cron heartbeat check-ins.",
    },
  ],
  navPage: {
    href: "/dashboard/uptime",
    label: "Uptime & P95",
    iconKey: "heart-pulse",
    order: 40,
  },
  activation: { anyOf: ["hasSiteOrApp", "hasMcp", "hasGit"] },
  widgets: [
    {
      id: "uptime_monitors",
      title: "Uptime & P95 Latency",
      defaultW: 4,
      defaultH: 1,
      conditionKey: "show_uptime_monitors",
    },
  ],
};
