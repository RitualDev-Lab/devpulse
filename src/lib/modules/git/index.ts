import type { DevPulseModuleDefinition } from "../types";

export const gitModule: DevPulseModuleDefinition = {
  id: "git",
  label: "Git & Pull Requests",
  description: "Repository stars, clones, PR velocity, issues, and release health.",
  navGroup: "Core",
  optional: true,
  requiredSources: ["githubRepo", "gitRepo"],
  ingestEndpoints: [
    {
      method: "POST",
      path: "/api/v1/webhooks/github",
      protocol: "GitHub Webhook",
      description: "Receives push, release, PR, and issue events from GitHub.",
    },
    {
      method: "POST",
      path: "/api/v1/webhooks/git",
      protocol: "Multi-Git Webhook",
      description: "Receives repository events from GitLab, Gitea, and Forgejo.",
    },
  ],
  navPage: {
    href: "/dashboard/github",
    label: "Git & PRs",
    iconKey: "git-branch",
    order: 20,
  },
  activation: { anyOf: ["hasGit"] },
  widgets: [
    {
      id: "github_stats",
      title: "GitHub Repository",
      defaultW: 4,
      defaultH: 1,
      sourceField: "githubRepo",
      snapshotKey: "github",
      conditionKey: "has_git_or_stats",
    },
  ],
};
