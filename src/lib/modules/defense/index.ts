import type { DevPulseModuleDefinition } from "../types";

export const defenseModule: DevPulseModuleDefinition = {
  id: "defense",
  label: "Defense Suite & Edge WAF",
  description: "Bot mitigation telemetry, Turnstile verification signals, and rate-limit protection.",
  navGroup: "Security & AI",
  optional: true,
  requiredSources: [],
  ingestEndpoints: [
    {
      method: "GET",
      path: "/api/v1/defense",
      protocol: "Edge Security Feed",
      description: "Reads edge rate-limit and threat mitigation counters.",
    },
  ],
  navPage: {
    href: "/dashboard/defense",
    label: "Defense Suite",
    iconKey: "sparkles",
    order: 20,
  },
  activation: { anyOf: ["hasSiteOrApp", "hasGit"] },
  widgets: [],
};
