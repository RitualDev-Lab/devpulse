import type { DevPulseModuleDefinition } from "../types";

export const flagsModule: DevPulseModuleDefinition = {
  id: "flags",
  label: "Feature Flags & A/B",
  description: "Deterministic percentage rollouts, variant evaluation, and crash-correlated auto-rollback stats.",
  navGroup: "Security & AI",
  optional: true,
  requiredSources: [],
  ingestEndpoints: [
    {
      method: "GET",
      path: "/api/v1/flags/evaluate",
      protocol: "Edge Flag Evaluator",
      description: "Evaluates active workspace feature flags and A/B experiments.",
    },
  ],
  navPage: {
    href: "/dashboard/flags",
    label: "Flags & A/B",
    iconKey: "flag",
    order: 40,
  },
  activation: { anyOf: ["hasSiteOrApp"] },
  widgets: [],
};
