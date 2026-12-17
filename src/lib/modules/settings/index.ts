import type { DevPulseModuleDefinition } from "../types";

export const settingsModule: DevPulseModuleDefinition = {
  id: "settings",
  label: "Workspace Settings & Manifests",
  description: "Configure repo/registry connectors, stack presets, webhooks, devpulse.json / devpulse.yaml, and styling.",
  navGroup: "Platform",
  optional: false,
  requiredSources: [],
  ingestEndpoints: [],
  navPage: {
    href: "/dashboard/settings",
    label: "Settings",
    iconKey: "settings",
    order: 30,
  },
  activation: { always: true },
  widgets: [],
};
