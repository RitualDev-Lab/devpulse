import type { DevPulseModuleDefinition } from "../types";

export const crashesModule: DevPulseModuleDefinition = {
  id: "crashes",
  label: "Crashes & Source Maps",
  description: "Sentry-compatible error envelopes, session replays, DWARF/.map symbolication, and AI triage.",
  navGroup: "Observability",
  optional: true,
  requiredSources: [],
  ingestEndpoints: [
    {
      method: "POST",
      path: "/api/v1/sentry/[projectId]/envelope",
      protocol: "Sentry Envelope v7",
      description: "Standard Sentry SDK ingest for exceptions, transactions, and release sessions.",
    },
    {
      method: "POST",
      path: "/api/v1/event",
      protocol: "DevPulse Crash Event",
      description: "Legacy DevPulse SDK error event endpoint.",
    },
  ],
  navPage: {
    href: "/dashboard/crashes",
    label: "Crashes & Maps",
    iconKey: "bug",
    order: 10,
  },
  activation: { always: true },
  widgets: [
    {
      id: "error_stream",
      title: "Runtime Crashes & Bugs",
      defaultW: 8,
      defaultH: 1,
      hideOnPublicPortal: true,
      conditionKey: "always",
    },
    {
      id: "release_health",
      title: "Release Health & Commits",
      defaultW: 4,
      defaultH: 1,
      hideOnPublicPortal: true,
      conditionKey: "show_release_health",
    },
    {
      id: "telemetry_setup",
      title: "Runtime Crash SDK",
      defaultW: 4,
      defaultH: 1,
      hideOnPublicPortal: true,
      conditionKey: "always",
    },
  ],
};
