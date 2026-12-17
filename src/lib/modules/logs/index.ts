import type { DevPulseModuleDefinition } from "../types";

export const logsModule: DevPulseModuleDefinition = {
  id: "logs",
  label: "Structured Logs (Loki)",
  description: "Loki push-compatible structured log ingestion, burst anomaly detection, and trace linking.",
  navGroup: "Observability",
  optional: true,
  requiredSources: [],
  ingestEndpoints: [
    {
      method: "POST",
      path: "/api/v1/loki/api/v1/push",
      protocol: "Loki Push API",
      description: "Receives Grafana Loki / Promtail / OTel collector log streams.",
    },
    {
      method: "POST",
      path: "/api/v1/logs",
      protocol: "DevPulse Log JSON",
      description: "Direct structured log ingestion endpoint.",
    },
  ],
  navPage: {
    href: "/dashboard/logs",
    label: "Logs (Loki)",
    iconKey: "scroll-text",
    order: 30,
  },
  activation: { anyOf: ["hasSiteOrApp", "hasGit"] },
  widgets: [],
};
