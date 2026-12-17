import type { ProjectSummary } from "@/components/dashboard/ProjectWorkspaceSwitcher";
import {
  MODULE_REGISTRY,
  collectIngestEndpointsForModules,
  getNavGroupsFromRegistry,
  isModuleEnabledForCapabilities,
  isValidModuleId,
  resolveAvailableWidgetsFromRegistry,
  type DevPulseModuleDefinition,
  type ModuleId,
  type RegistryNavGroup,
} from "@/lib/modules/registry";
import { getPresetModuleSet } from "./presets";
import { getWorkspaceCapabilities, type WorkspaceCapabilities } from "./workspace-nav";

export type ProjectModuleInput = ProjectSummary & {
  gitRepo?: string | null;
  stackPreset?: string | null;
  hasRevenue?: boolean;
  enabledModules?: readonly string[] | null;
};

export interface ModularProfileTemplate {
  id: "web_only" | "git_packages" | "mcp_only" | "full";
  label: string;
  description: string;
  preset: "saas" | "package" | "mcp";
  modules: readonly ModuleId[];
}

export const MODULAR_PROFILE_TEMPLATES: readonly ModularProfileTemplate[] = [
  {
    id: "web_only",
    label: "Web / App SDK Only",
    description: "Web/app traffic, crashes, uptime & feature flags — no Git or npm clutter.",
    preset: "saas",
    modules: ["overview", "analytics", "crashes", "uptime", "flags", "feedback", "settings"],
  },
  {
    id: "git_packages",
    label: "Git + npm / Packages Only",
    description: "Daily downloads, Git stars/PRs, SBOM CVEs & crashes — no Web Audit or SEO.",
    preset: "package",
    modules: ["overview", "git", "packages", "security", "crashes", "settings"],
  },
  {
    id: "mcp_only",
    label: "MCP / AI Agents Only",
    description: "MCP tool calls, traces, crashes & uptime — no package registries or web analytics.",
    preset: "mcp",
    modules: ["overview", "mcp", "traces", "crashes", "uptime", "settings"],
  },
  {
    id: "full",
    label: "All-in-One Full Stack",
    description: "Enable every optional module (Git, Packages, Web, Traces, Logs, Security, Revenue).",
    preset: "saas",
    modules: MODULE_REGISTRY.filter((m) => m.id !== "admin").map((m) => m.id),
  },
];

export function parseEnabledModulesJson(raw: unknown): ModuleId[] | null {
  if (!raw) return null;
  let list: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      list = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list)) return null;
  const clean = Array.from(
    new Set(
      list.filter((item): item is ModuleId => typeof item === "string" && isValidModuleId(item))
    )
  );
  return clean.length > 0 ? clean : null;
}

export function normalizeEnabledModulesSelection(raw: readonly string[]): ModuleId[] {
  const valid = raw.filter((item): item is ModuleId => isValidModuleId(item));
  return Array.from(new Set<ModuleId>(["overview", ...valid, "settings"]));
}

export function serializeEnabledModulesJson(raw: readonly string[]): string {
  return JSON.stringify(normalizeEnabledModulesSelection(raw));
}

/**
 * Resolves the authoritative set of enabled module IDs for a workspace.
 * Reads explicit `enabledModules` (e.g. from devpulse.json) when provided,
 * otherwise evaluates capability requirements across MODULE_REGISTRY.
 */
export function resolveProjectModuleIds(
  project: ProjectModuleInput,
  isDemo = false,
  registry: readonly DevPulseModuleDefinition[] = MODULE_REGISTRY
): ModuleId[] {
  const caps = getWorkspaceCapabilities(project, isDemo);
  return registry
    .filter((mod) => isModuleEnabledForCapabilities(mod, caps, project.enabledModules))
    .map((mod) => mod.id);
}

/**
 * Resolves the module IDs suggested by a stack preset, keeping mandatory core modules.
 */
export function getRecommendedModulesForPreset(preset?: string | null): ModuleId[] {
  return Array.from(new Set<ModuleId>(["overview", ...getPresetModuleSet(preset), "settings"]));
}

export function getProjectModules(
  project: ProjectModuleInput,
  isDemo = false,
  registry: readonly DevPulseModuleDefinition[] = MODULE_REGISTRY
): DevPulseModuleDefinition[] {
  const activeIds = new Set(resolveProjectModuleIds(project, isDemo, registry));
  return registry.filter((mod) => activeIds.has(mod.id));
}

export function getFocusedNavGroupsForWorkspace(
  caps: WorkspaceCapabilities,
  currentPathname: string,
  showAllNavTabs: boolean,
  registry: readonly DevPulseModuleDefinition[] = MODULE_REGISTRY
): Array<RegistryNavGroup & { totalItemsCount?: number }> {
  const groups = getNavGroupsFromRegistry(registry);
  return groups
    .map((group) => {
      const items = group.items.filter((item) => {
        const active = item.exact
          ? currentPathname === item.href
          : currentPathname.startsWith(item.href);
        if (showAllNavTabs || active) return true;
        const mod = registry.find((m) => m.id === item.id);
        return mod ? isModuleEnabledForCapabilities(mod, caps, caps.explicitModules) : false;
      });
      return { ...group, items };
    })
    .filter((group) => group.items.length > 0);
}

export function getProjectIngestEndpoints(project: ProjectModuleInput, isDemo = false) {
  const moduleIds = resolveProjectModuleIds(project, isDemo);
  return collectIngestEndpointsForModules(moduleIds);
}

export { resolveAvailableWidgetsFromRegistry };
