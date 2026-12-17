import type {
  DevPulseModuleDefinition,
  ModuleIconKey,
  ModuleId,
  ModuleIngestEndpoint,
  ModuleNavGroup,
  ModuleWidgetDef,
} from "./types";
import { overviewModule } from "./overview";
import { gitModule } from "./git";
import { packagesModule } from "./packages";
import { analyticsModule } from "./analytics";
import { crashesModule } from "./crashes";
import { tracesModule } from "./traces";
import { logsModule } from "./logs";
import { uptimeModule } from "./uptime";
import { securityModule } from "./security";
import { defenseModule } from "./defense";
import { mcpModule } from "./mcp";
import { flagsModule } from "./flags";
import { feedbackModule } from "./feedback";
import { revenueModule } from "./revenue";
import { adminModule } from "./admin";
import { settingsModule } from "./settings";

export type {
  DevPulseModuleDefinition,
  ModuleCapabilityKey,
  ModuleCapabilityRule,
  ModuleIconKey,
  ModuleId,
  ModuleIngestEndpoint,
  ModuleNavGroup,
  ModuleSnapshotKey,
  ModuleSourceField,
  ModuleWidgetDef,
} from "./types";

export const NAV_GROUP_ORDER: readonly ModuleNavGroup[] = [
  "Core",
  "Observability",
  "Security & AI",
  "Platform",
];

/**
 * Single authoritative registry of all DevPulse modules.
 * Adding a new module only requires creating its module folder and adding one entry here.
 */
export const MODULE_REGISTRY: readonly DevPulseModuleDefinition[] = [
  overviewModule,
  gitModule,
  packagesModule,
  analyticsModule,
  crashesModule,
  tracesModule,
  logsModule,
  uptimeModule,
  securityModule,
  defenseModule,
  mcpModule,
  flagsModule,
  feedbackModule,
  revenueModule,
  adminModule,
  settingsModule,
];

export const MODULE_BY_ID: Record<ModuleId, DevPulseModuleDefinition> = Object.fromEntries(
  MODULE_REGISTRY.map((mod) => [mod.id, mod])
) as Record<ModuleId, DevPulseModuleDefinition>;

export function isValidModuleId(value: string): value is ModuleId {
  return Object.prototype.hasOwnProperty.call(MODULE_BY_ID, value);
}

export function getModuleDefinition(
  id: string,
  registry: readonly DevPulseModuleDefinition[] = MODULE_REGISTRY
): DevPulseModuleDefinition | null {
  return registry.find((m) => m.id === id) ?? null;
}

export interface ModuleCapabilityFlags {
  hasGit: boolean;
  hasPackages: boolean;
  hasMcp: boolean;
  hasRevenue: boolean;
  hasSiteOrApp: boolean;
  isDemo: boolean;
}

export interface RegistryNavItem {
  id: ModuleId | string;
  href: string;
  label: string;
  iconKey: ModuleIconKey;
  exact?: boolean;
  order: number;
}

export interface RegistryNavGroup {
  title: ModuleNavGroup;
  items: RegistryNavItem[];
}

export function getNavGroupsFromRegistry(
  registry: readonly DevPulseModuleDefinition[] = MODULE_REGISTRY
): RegistryNavGroup[] {
  return NAV_GROUP_ORDER.map((groupTitle) => ({
    title: groupTitle,
    items: registry
      .filter((mod) => mod.navGroup === groupTitle)
      .slice()
      .sort((a, b) => a.navPage.order - b.navPage.order)
      .map((mod) => ({
        id: mod.id,
        href: mod.navPage.href,
        label: mod.navPage.label,
        iconKey: mod.navPage.iconKey,
        exact: mod.navPage.exact,
        order: mod.navPage.order,
      })),
  })).filter((g) => g.items.length > 0);
}

/**
 * Evaluates whether a registered module should be visible/enabled for the current workspace.
 * Supports explicit module lists (from devpulse.json or user toggles) as well as automatic
 * capability detection.
 */
export function isModuleEnabledForCapabilities(
  moduleDef: DevPulseModuleDefinition,
  caps: ModuleCapabilityFlags,
  explicitModules?: readonly string[] | null
): boolean {
  if (caps.isDemo) return true;
  if (!moduleDef.optional) return true;

  if (explicitModules && explicitModules.length > 0) {
    return explicitModules.includes(moduleDef.id);
  }

  const rule = moduleDef.activation;
  if (rule.hiddenByDefault) return false;
  if (rule.always) return true;
  if (rule.anyOf && rule.anyOf.length > 0) {
    return rule.anyOf.some((key) => Boolean(caps[key]));
  }
  return false;
}

export interface ResolveWidgetsInput {
  project: Record<string, unknown>;
  hasGithubStats: boolean;
  hasRevenueStats: boolean;
  showWebAnalytics: boolean;
  showUptimeMonitors: boolean;
  showReleaseHealth: boolean;
  isPublicPortal?: boolean;
  enabledModules?: readonly string[] | null;
}

function isWidgetConditionMet(widget: ModuleWidgetDef, input: ResolveWidgetsInput): boolean {
  if (input.isPublicPortal && widget.hideOnPublicPortal) return false;

  const hasField = (field?: string) => {
    if (!field) return false;
    const v = input.project[field];
    return typeof v === "string" ? v.trim().length > 0 : Boolean(v);
  };

  switch (widget.conditionKey) {
    case "has_source_field":
      return hasField(widget.sourceField);
    case "has_git_or_stats":
      return Boolean(input.project.githubRepo || input.project.gitRepo || input.hasGithubStats);
    case "has_revenue_or_key":
      return Boolean(
        input.hasRevenueStats || input.project.stripeApiKey || input.project.dodoPaymentsApiKey
      );
    case "show_web_analytics":
      return input.showWebAnalytics;
    case "show_uptime_monitors":
      return input.showUptimeMonitors;
    case "show_release_health":
      return input.showReleaseHealth;
    case "always":
    default:
      return true;
  }
}

export function resolveAvailableWidgetsFromRegistry(
  input: ResolveWidgetsInput,
  registry: readonly DevPulseModuleDefinition[] = MODULE_REGISTRY
): Array<{ id: string; title: string; defaultW: number; defaultH: number }> {
  const seen = new Set<string>();
  const widgets: Array<{ id: string; title: string; defaultW: number; defaultH: number }> = [];
  const hasExplicitModules = Boolean(input.enabledModules && input.enabledModules.length > 0);

  for (const mod of registry) {
    if (hasExplicitModules && mod.optional && !input.enabledModules!.includes(mod.id)) {
      continue;
    }
    for (const widget of mod.widgets) {
      if (seen.has(widget.id)) continue;
      if (!isWidgetConditionMet(widget, input)) continue;
      seen.add(widget.id);
      widgets.push({
        id: widget.id,
        title: widget.title,
        defaultW: widget.defaultW,
        defaultH: widget.defaultH,
      });
    }
  }

  return widgets;
}

export function collectIngestEndpointsForModules(
  moduleIds?: readonly string[] | null,
  registry: readonly DevPulseModuleDefinition[] = MODULE_REGISTRY
): Array<{ moduleId: string; endpoint: ModuleIngestEndpoint }> {
  const activeSet = moduleIds && moduleIds.length > 0 ? new Set(moduleIds) : null;
  const rows: Array<{ moduleId: string; endpoint: ModuleIngestEndpoint }> = [];
  for (const mod of registry) {
    if (activeSet && !activeSet.has(mod.id)) continue;
    for (const endpoint of mod.ingestEndpoints) {
      rows.push({ moduleId: mod.id, endpoint });
    }
  }
  return rows;
}
