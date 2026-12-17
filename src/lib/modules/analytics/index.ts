import type { DevPulseModuleDefinition } from "../types";

export const analyticsModule: DevPulseModuleDefinition = {
  id: "analytics",
  label: "Cookieless Web & SEO Analytics",
  description: "Edge DAU/WAU/MAU visitors, Core Web Vitals RUM, funnels, and Search Console insights.",
  navGroup: "Core",
  optional: true,
  requiredSources: [],
  ingestEndpoints: [
    {
      method: "POST",
      path: "/api/v1/analytics",
      protocol: "DevPulse Beacon",
      description: "Receives cookieless pageviews, Web Vitals, and custom product events.",
    },
    {
      method: "POST",
      path: "/api/v1/ingest/unified",
      protocol: "Unified Telemetry Batch",
      description: "Ingests batched analytics, custom events, and revenue events idempotently.",
    },
  ],
  navPage: {
    href: "/dashboard/analytics",
    label: "Daily Users",
    iconKey: "bar-chart",
    order: 40,
  },
  activation: { anyOf: ["hasSiteOrApp"] },
  widgets: [
    {
      id: "web_analytics",
      title: "Cookie-Free Web Traffic",
      defaultW: 4,
      defaultH: 1,
      conditionKey: "show_web_analytics",
    },
  ],
};
