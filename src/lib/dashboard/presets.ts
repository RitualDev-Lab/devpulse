import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { MODULE_BY_ID, type ModuleId } from "@/lib/modules/registry";

/**
 * Role-Aware Stack Presets for DevPulse Workspaces
 * Named module sets that auto-select dashboard modules, widgets, and onboarding snippets.
 */

export type StackPresetId = "saas" | "package" | "desktop" | "mcp";

export interface StackPresetDefinition {
  id: StackPresetId;
  name: string;
  tagline: string;
  badge: string;
  /** Named set of enabled modules for this preset. */
  modules: readonly ModuleId[];
  recommendedWidgets: Array<{ id: string; title: string; defaultW: number; defaultH: number }>;
  snippetTitle: string;
  buildSnippet: (apiKey: string, slug: string) => string;
}

function resolveWidgetsFromModules(
  moduleIds: readonly ModuleId[],
  preferredOrder?: readonly string[]
): Array<{ id: string; title: string; defaultW: number; defaultH: number }> {
  const byWidgetId = new Map<string, { id: string; title: string; defaultW: number; defaultH: number }>();
  for (const modId of moduleIds) {
    const mod = MODULE_BY_ID[modId];
    if (!mod) continue;
    for (const w of mod.widgets) {
      if (!byWidgetId.has(w.id)) {
        byWidgetId.set(w.id, {
          id: w.id,
          title: w.title,
          defaultW: w.defaultW,
          defaultH: w.defaultH,
        });
      }
    }
  }
  if (!preferredOrder || preferredOrder.length === 0) {
    return Array.from(byWidgetId.values());
  }
  const ordered: Array<{ id: string; title: string; defaultW: number; defaultH: number }> = [];
  for (const id of preferredOrder) {
    const found = byWidgetId.get(id);
    if (found) ordered.push(found);
  }
  return ordered;
}

const SAAS_MODULES: readonly ModuleId[] = [
  "overview",
  "analytics",
  "uptime",
  "revenue",
  "crashes",
  "traces",
  "logs",
  "feedback",
  "flags",
  "defense",
  "settings",
];

const PACKAGE_MODULES: readonly ModuleId[] = [
  "overview",
  "packages",
  "git",
  "security",
  "crashes",
  "feedback",
  "settings",
];

const DESKTOP_MODULES: readonly ModuleId[] = [
  "overview",
  "git",
  "packages",
  "crashes",
  "uptime",
  "feedback",
  "settings",
];

const MCP_MODULES: readonly ModuleId[] = [
  "overview",
  "mcp",
  "git",
  "traces",
  "uptime",
  "crashes",
  "settings",
];

export const STACK_PRESETS: Record<StackPresetId, StackPresetDefinition> = {
  saas: {
    id: "saas",
    name: "SaaS / Next.js Web App",
    tagline: "Web analytics, API uptime probes, revenue MRR & source-mapped crashes",
    badge: "Web + Revenue",
    modules: SAAS_MODULES,
    recommendedWidgets: resolveWidgetsFromModules(SAAS_MODULES, [
      "web_analytics",
      "uptime_monitors",
      "revenue_stats",
      "error_stream",
      "release_health",
    ]),
    snippetTitle: "Next.js / Browser SDK + Pageview Beacon",
    buildSnippet: (apiKey) =>
      `npm install @ritualdev-lab/devpulse-js @ritualdev-lab/devpulse-next\n\nimport { init, trackEvent } from "@ritualdev-lab/devpulse-js";\ninit({ apiKey: "${apiKey}", release: "v1.0.0" });\ntrackEvent("pageview", { path: window.location.pathname });`,
  },
  package: {
    id: "package",
    name: "npm / PyPI / CLI Package",
    tagline: "Daily registry downloads, GitHub PR/Issue triage, CLI crash telemetry",
    badge: "OSS Package",
    modules: PACKAGE_MODULES,
    recommendedWidgets: resolveWidgetsFromModules(PACKAGE_MODULES, [
      "npm_downloads",
      "github_stats",
      "release_health",
      "error_stream",
      "telemetry_setup",
    ]),
    snippetTitle: "CLI / Node / Python Package Telemetry",
    buildSnippet: (apiKey) =>
      `npm install @ritualdev-lab/devpulse-js   # or: pip install devpulse-sdk\n\nimport { init, trackEvent } from "@ritualdev-lab/devpulse-js";\ninit({ apiKey: "${apiKey}", runtime: "cli" });\ntrackEvent("cli_run", { sourceType: "cli" });`,
  },
  desktop: {
    id: "desktop",
    name: "Desktop / Rust / Electron",
    tagline: "Crates.io downloads, DWARF + .map symbolication, native OS metrics",
    badge: "Native + DWARF",
    modules: DESKTOP_MODULES,
    recommendedWidgets: resolveWidgetsFromModules(DESKTOP_MODULES, [
      "github_stats",
      "rust_crates",
      "release_health",
      "error_stream",
      "uptime_monitors",
    ]),
    snippetTitle: "Electron / Rust DWARF + Source Maps CI",
    buildSnippet: (apiKey, slug) =>
      `# 1. Track desktop heartbeat:\ncurl -X POST ${PUBLIC_APP_URL}/api/v1/analytics -H "Content-Type: application/json" -d '{"apiKey":"${apiKey}","sourceType":"desktop","eventName":"app_launch","os":"Windows 11"}'\n\n# 2. Upload Rust .dwarf.json / SymCache / JS .map:\nnpx @ritualdev-lab/devpulse-cli upload-sourcemaps --key ${apiKey} --release v1.0.0 --dir ./dist # (${slug})`,
  },
  mcp: {
    id: "mcp",
    name: "AI / MCP Tooling",
    tagline: "MCP Server registry installs, tool latency monitoring & runtime crashes",
    badge: "AI / MCP",
    modules: MCP_MODULES,
    recommendedWidgets: resolveWidgetsFromModules(MCP_MODULES, [
      "mcp_stats",
      "github_stats",
      "uptime_monitors",
      "error_stream",
      "telemetry_setup",
    ]),
    snippetTitle: "MCP Tool Call Telemetry & Errors",
    buildSnippet: (apiKey) =>
      `import { init, addBreadcrumb, captureException } from "@ritualdev-lab/devpulse-js";\ninit({ apiKey: "${apiKey}", runtime: "mcp-server" });\naddBreadcrumb({ category: "custom", level: "info", message: "mcp.tool:search_docs" });\ncaptureException(err);`,
  },
};

export function normalizeStackPreset(raw?: string | null): StackPresetId {
  if (raw === "package" || raw === "desktop" || raw === "mcp" || raw === "saas") {
    return raw;
  }
  return "saas";
}

export function getPresetModuleSet(raw?: string | null): readonly ModuleId[] {
  return STACK_PRESETS[normalizeStackPreset(raw)].modules;
}
