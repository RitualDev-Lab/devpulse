import type { DevPulseModuleDefinition } from "../types";

export const feedbackModule: DevPulseModuleDefinition = {
  id: "feedback",
  label: "Feedback, Bug Portal & Releases",
  description: "Turnstile-protected public crash submission portal, feature upvote board, and public changelog.",
  navGroup: "Security & AI",
  optional: true,
  requiredSources: [],
  ingestEndpoints: [
    {
      method: "POST",
      path: "/api/v1/report",
      protocol: "Public Bug Report Intake",
      description: "Accepts public end-user bug reports with stack traces and screenshots.",
    },
    {
      method: "POST",
      path: "/api/v1/feedback",
      protocol: "Feature Voting API",
      description: "Creates and upvotes public feature requests.",
    },
  ],
  navPage: {
    href: "/dashboard/feedback",
    label: "Feedback & Releases",
    iconKey: "message-square",
    order: 50,
  },
  activation: { anyOf: ["hasSiteOrApp", "hasGit"] },
  widgets: [
    {
      id: "bug_report_badge",
      title: "Public Bug Report Hub",
      defaultW: 4,
      defaultH: 1,
      conditionKey: "show_web_analytics",
    },
  ],
};
