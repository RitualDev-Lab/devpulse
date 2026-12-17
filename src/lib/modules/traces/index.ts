import type { DevPulseModuleDefinition } from "../types";

export const tracesModule: DevPulseModuleDefinition = {
  id: "traces",
  label: "Distributed Traces (OTel)",
  description: "OpenTelemetry OTLP HTTP/JSON distributed trace spans, latency waterfalls, and trace context.",
  navGroup: "Observability",
  optional: true,
  requiredSources: [],
  ingestEndpoints: [
    {
      method: "POST",
      path: "/api/v1/ingest/otlp/traces",
      protocol: "OTLP/HTTP JSON",
      description: "Receives standard OpenTelemetry ExportTraceServiceRequest payloads.",
    },
  ],
  navPage: {
    href: "/dashboard/traces",
    label: "Traces (OTEL)",
    iconKey: "workflow",
    order: 20,
  },
  activation: { anyOf: ["hasMcp", "hasSiteOrApp", "hasGit"] },
  widgets: [],
};
