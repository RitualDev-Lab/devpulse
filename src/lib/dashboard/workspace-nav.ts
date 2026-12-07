import type { ProjectSummary } from "@/components/dashboard/ProjectWorkspaceSwitcher";

export type WorkspaceNavRequirement =
  | "always"
  | "git"
  | "packages"
  | "analytics"
  | "traces"
  | "logs"
  | "uptime"
  | "security"
  | "defense"
  | "mcp"
  | "flags"
  | "feedback"
  | "revenue"
  | "admin";

export interface WorkspaceCapabilities {
  hasGit: boolean;
  hasPackages: boolean;
  hasMcp: boolean;
  hasRevenue: boolean;
  hasSiteOrApp: boolean;
  isPackageOnly: boolean;
  isMcpOnly: boolean;
  isDemo: boolean;
}

/**
 * Computes which product surfaces apply to a workspace so unrelated tabs
 * (e.g. Packages on a site/MCP-only workspace) are tucked away by default.
 */
export function getWorkspaceCapabilities(
  project: ProjectSummary & { gitRepo?: string | null; stackPreset?: string | null; hasRevenue?: boolean },
  isDemo = false
): WorkspaceCapabilities {
  const hasGit = Boolean(project.githubRepo || project.gitRepo);
  const hasPackages = Boolean(
    project.npmPackage ||
      project.pypiPackage ||
      project.rustCrate ||
      project.goModule ||
      project.dockerImage ||
      project.vscodeExtension
  );
  const hasMcp = Boolean(project.mcpServerName || project.stackPreset === "mcp");
  const hasRevenue = Boolean(project.hasRevenue);

  // Explicit SaaS/Desktop preset implies a web app or desktop runtime; otherwise
  // a workspace with no packages and no MCP is treated as a web/site workspace.
  const explicitWebPreset = project.stackPreset === "saas" || project.stackPreset === "desktop";
  const isPackageOnly = hasPackages && !hasGit && !hasMcp && !explicitWebPreset;
  const isMcpOnly = hasMcp && !hasPackages && !hasGit && project.stackPreset === "mcp";
  const hasSiteOrApp = explicitWebPreset || (!isPackageOnly && !isMcpOnly);

  return {
    hasGit,
    hasPackages,
    hasMcp,
    hasRevenue,
    hasSiteOrApp,
    isPackageOnly,
    isMcpOnly,
    isDemo,
  };
}

/**
 * Determines whether a sidebar nav item should be shown in Focused mode
 * for the active workspace capabilities.
 */
export function isNavRequirementSatisfied(
  req: WorkspaceNavRequirement,
  caps: WorkspaceCapabilities
): boolean {
  if (caps.isDemo || req === "always") return true;
  switch (req) {
    case "git":
      return caps.hasGit;
    case "packages":
      return caps.hasPackages;
    case "analytics":
      return caps.hasSiteOrApp;
    case "traces":
      return caps.hasMcp || caps.hasSiteOrApp || caps.hasGit;
    case "logs":
      return caps.hasSiteOrApp || caps.hasGit;
    case "uptime":
      return caps.hasSiteOrApp || caps.hasMcp || caps.hasGit;
    case "security":
      return caps.hasPackages || caps.hasGit;
    case "defense":
      return caps.hasSiteOrApp || caps.hasGit;
    case "mcp":
      return caps.hasMcp;
    case "flags":
      return caps.hasSiteOrApp;
    case "feedback":
      return caps.hasSiteOrApp || caps.hasGit;
    case "revenue":
      return caps.hasRevenue || caps.hasSiteOrApp;
    case "admin":
      // Shown when expanding "All tools" or in demo showcase to keep daily nav lightweight.
      return false;
  }
}
