import type { ProjectSummary } from "@/components/dashboard/ProjectWorkspaceSwitcher";
import {
  getModuleDefinition,
  isModuleEnabledForCapabilities,
  type ModuleId,
} from "@/lib/modules/registry";

export type WorkspaceNavRequirement = "always" | ModuleId;

export interface WorkspaceCapabilities {
  hasGit: boolean;
  hasPackages: boolean;
  hasMcp: boolean;
  hasRevenue: boolean;
  hasSiteOrApp: boolean;
  isPackageOnly: boolean;
  isMcpOnly: boolean;
  isDemo: boolean;
  explicitModules?: readonly string[] | null;
}

/**
 * Computes which product surfaces apply to a workspace so unrelated tabs
 * (e.g. Packages on a site/MCP-only workspace) are tucked away by default.
 */
export function getWorkspaceCapabilities(
  project: ProjectSummary & {
    gitRepo?: string | null;
    stackPreset?: string | null;
    hasRevenue?: boolean;
    enabledModules?: readonly string[] | null;
  },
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
  // a workspace with packages (with or without Git, e.g. Git + npm) and no MCP/Web preset
  // is treated as a focused package workspace (hiding Web Audit, SEO & Web Analytics clutter).
  const explicitWebPreset = project.stackPreset === "saas" || project.stackPreset === "desktop";
  const isPackageOnly = hasPackages && !hasMcp && !explicitWebPreset;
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
    explicitModules: project.enabledModules ?? null,
  };
}

/**
 * Determines whether a sidebar nav item should be shown in Focused mode
 * by consulting the central module registry instead of a hardcoded switch table.
 */
export function isNavRequirementSatisfied(
  req: WorkspaceNavRequirement,
  caps: WorkspaceCapabilities
): boolean {
  if (caps.isDemo || req === "always") return true;
  const mod = getModuleDefinition(req);
  if (!mod) return false;
  return isModuleEnabledForCapabilities(mod, caps, caps.explicitModules);
}
