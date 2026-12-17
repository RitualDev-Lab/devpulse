import type { DevPulseModuleDefinition } from "../types";

export const overviewModule: DevPulseModuleDefinition = {
  id: "overview",
  label: "Mission Control Overview",
  description: "Customizable workspace grid combining active module cards and live status.",
  navGroup: "Core",
  optional: false,
  requiredSources: [],
  ingestEndpoints: [],
  navPage: {
    href: "/dashboard",
    label: "Overview",
    iconKey: "layout-grid",
    exact: true,
    order: 10,
  },
  activation: { always: true },
  widgets: [],
};
