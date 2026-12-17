export type ModuleId =
  | "overview"
  | "git"
  | "packages"
  | "analytics"
  | "crashes"
  | "traces"
  | "logs"
  | "uptime"
  | "security"
  | "defense"
  | "mcp"
  | "flags"
  | "feedback"
  | "revenue"
  | "admin"
  | "settings";

export type ModuleNavGroup = "Core" | "Observability" | "Security & AI" | "Platform";

export type ModuleIconKey =
  | "layout-grid"
  | "git-branch"
  | "package"
  | "bar-chart"
  | "bug"
  | "workflow"
  | "scroll-text"
  | "heart-pulse"
  | "shield-alert"
  | "sparkles"
  | "bot"
  | "flag"
  | "message-square"
  | "credit-card"
  | "building"
  | "settings";

export type ModuleSourceField =
  | "githubRepo"
  | "gitRepo"
  | "npmPackage"
  | "pypiPackage"
  | "rustCrate"
  | "goModule"
  | "dockerImage"
  | "vscodeExtension"
  | "mcpServerName"
  | "stripeApiKey"
  | "dodoPaymentsApiKey";

export type ModuleCapabilityKey =
  | "hasGit"
  | "hasPackages"
  | "hasMcp"
  | "hasRevenue"
  | "hasSiteOrApp";

export interface ModuleCapabilityRule {
  /** Always visible even on minimal focused workspaces. */
  always?: boolean;
  /** Tucked behind "All tools" unless explicitly enabled or running in demo mode. */
  hiddenByDefault?: boolean;
  /** Enabled when any of these workspace capability flags are true. */
  anyOf?: readonly ModuleCapabilityKey[];
}

export interface ModuleIngestEndpoint {
  method: "GET" | "POST";
  path: string;
  protocol: string;
  description: string;
}

export type ModuleSnapshotKey =
  | "github"
  | "npm"
  | "pypi"
  | "crates"
  | "go"
  | "docker"
  | "vscode"
  | "mcp";

export interface ModuleWidgetDef {
  id: string;
  title: string;
  defaultW: number;
  defaultH: number;
  /** Underlying project field that provides data for this widget (if ecosystem-specific). */
  sourceField?: ModuleSourceField;
  /** Snapshot bucket key used by sync / preset summaries. */
  snapshotKey?: ModuleSnapshotKey;
  /** Hide on unauthenticated public status/dashboard portals. */
  hideOnPublicPortal?: boolean;
  /** Dynamic condition evaluated against loaded workspace data. */
  conditionKey?:
    | "always"
    | "has_source_field"
    | "has_git_or_stats"
    | "has_revenue_or_key"
    | "show_web_analytics"
    | "show_uptime_monitors"
    | "show_release_health";
}

export interface DevPulseModuleDefinition {
  id: ModuleId;
  label: string;
  description: string;
  navGroup: ModuleNavGroup;
  /** Whether users can toggle this module on/off in presets and devpulse.json. */
  optional: boolean;
  requiredSources: readonly ModuleSourceField[];
  ingestEndpoints: readonly ModuleIngestEndpoint[];
  navPage: {
    href: string;
    label: string;
    iconKey: ModuleIconKey;
    exact?: boolean;
    order: number;
  };
  activation: ModuleCapabilityRule;
  widgets: readonly ModuleWidgetDef[];
}
