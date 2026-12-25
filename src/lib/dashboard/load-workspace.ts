import { cache } from "react";
import { cookies } from "next/headers";
import { db } from "@/db";
import {
  projects,
  errorEvents,
  pageviews,
  dashboardWidgets,
  projectReleases,
  uptimeMonitors,
  uptimeChecks,
  projectConnectors,
  dailyMetrics,
  sourceMaps,
} from "@/db/schema";
import { eq, desc, and, gte } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth";
import { withEdgeCache } from "@/lib/integrations/cached";
import { getPlanDefinition } from "@/lib/billing/plans";
import {
  listAccessibleProjects,
  roleAllowsSecurityAdmin,
  roleAllowsWrite,
  type OrgRole,
} from "@/lib/security/rbac";
import { getUserGitHubAccessToken } from "@/lib/security/github-ownership";
import { DP_GRID_COOKIE_NAME, parseGridCookiePayload } from "@/lib/layout/grid-cookie";
import { decryptSecret } from "@/lib/security/crypto";
import { fetchGitHubRepoStats } from "@/lib/integrations/github";
import { resolveProjectGitConfig } from "@/lib/integrations/git-provider";
import { fetchNpmStats } from "@/lib/integrations/npm";
import { fetchPyPiStats } from "@/lib/integrations/pypi";
import { fetchRustCrateStats } from "@/lib/integrations/crates";
import { fetchGoModuleStats } from "@/lib/integrations/go";
import { fetchDockerRepoStats } from "@/lib/integrations/docker";
import { fetchVsCodeStats } from "@/lib/integrations/vscode";
import { fetchMcpStats } from "@/lib/integrations/mcp";
import { fetchRevenueStats } from "@/lib/integrations/revenue";
import { computeP95Latency, computeUptimeBasisPoints } from "@/lib/monitors/checker";
import { aggregateWebVitals, type RawWebVitalSample, type RumWebVitalsSummary } from "@/lib/analytics/rum-vitals";
import { enqueueProjectSnapshotRefresh, readProjectSnapshots } from "@/lib/dashboard/snapshots";
import { loadAnalyticsSummarySql } from "@/lib/analytics/rollup";
import type { ProjectSummary } from "@/components/dashboard/ProjectWorkspaceSwitcher";
import type { DashboardData } from "@/components/dashboard/DragDropGrid";
import {
  DEMO_PROJECT_ID,
  buildFallbackDemoProject,
  isOfficialDockerBaseImage,
  isPublicDemoProject,
  isSyntheticProbeError,
} from "@/lib/security/demo-project";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { attachSessionShare } from "@/lib/metrics/daily-delta";
import { parseEnabledModulesJson } from "@/lib/dashboard/project-modules";
import { securitySummaryKey } from "@/lib/integrations/registry-adapter";
import {
  DEMO_WEB_VITAL_SAMPLES,
  applyDemoProjectDefaults,
  buildDemoAnalyticsSummary,
  buildDemoDockerStats,
  buildDemoErrors,
  buildDemoExtraPackages,
  buildDemoGitHubStats,
  buildDemoGoStats,
  buildDemoMcpStats,
  buildDemoPyPiStats,
  buildDemoReleases,
  buildDemoRevenueStats,
  buildDemoRustStats,
  buildDemoUptimeSummary,
  buildDemoVsCodeStats,
} from "@/lib/dashboard/demo-telemetry";

export interface LoadedWorkspaceReady {
  status: "ready";
  user: any | null;
  activeProject: any;
  initialData: DashboardData & {
    project: DashboardData["project"] & {
      stackPreset?: string;
      mcpAllowedTools?: string[] | null;
      hasNpmToken?: boolean;
      hasGithubToken?: boolean;
    };
    connectors?: Array<{
      id: string;
      category: string;
      provider: string;
      label: string;
      targetUrl: string | null;
      identifier: string | null;
      metadataJson: string | null;
      hasCredentials: boolean;
      lastSyncedAt: string | null;
    }>;
    packageSecurity?: Record<string, import("@/lib/integrations/deps-dev").DepsDevAdvisorySummary>;
    extraPackages?: import("@/lib/integrations/registry-adapter").ExtraPackageSnapshot[];
    customMetrics?: Array<{
      metricName: string;
      latestValue: number;
      samples: number;
      lastRecordedAt: string;
    }>;
    sourceMaps?: Array<{
      id: string;
      version: string;
      filePath: string;
      sizeBytes: number;
      createdAt: string;
    }>;
    githubHistory?: {
      starsDaily: Array<{ date: string; stars: number }>;
      clonesDaily: Array<{ date: string; count: number; uniques: number }>;
      viewsDaily: Array<{ date: string; count: number; uniques: number }>;
    };
    packageHistory?: Array<{
      date: string;
      npm: number;
      pypi: number;
      crates: number;
      docker: number;
      go: number;
      nuget?: number;
      rubygems?: number;
      packagist?: number;
      pubdev?: number;
      hex?: number;
      anaconda?: number;
      cran?: number;
      homebrew?: number;
    }>;
    analyticsSummary?: DashboardData["analyticsSummary"] & {
      dau?: number | null;
      wau?: number | null;
      mau?: number | null;
      dailyCohorts?: Array<{ date: string; web: number; appCli: number; total: number }>;
      topPages?: Array<{ path: string; count: number }>;
      topCustomEvents?: Array<{ event: string; count: number }>;
      webVitals?: RumWebVitalsSummary;
    };
    staleSnapshots?: boolean;
    snapshotUpdatedAt?: string | null;
  };
  projects: ProjectSummary[];
  customDomain: string | null;
  storageTier: string;
  accessRole: import("@/lib/security/rbac").OrgRole;
  isDemo: boolean;
}

export type LoadedWorkspaceResult =
  | { status: "auth_gate" }
  | { status: "onboarding"; user: any }
  | LoadedWorkspaceReady;

export type DashboardLoadScope =
  | "full"
  | "overview"
  | "github"
  | "packages"
  | "analytics"
  | "crashes"
  | "uptime"
  | "revenue"
  | "settings"
  | "minimal";

export interface DashboardShellMeta {
  user: {
    id: string;
    githubUsername: string;
    storageTier: string;
    customDomain: string | null;
    customDomainVerified: boolean;
  } | null;
  projects: ProjectSummary[];
  demoProject: ProjectSummary | null;
  storageTier: string;
  customDomain: string | null;
}

function toProjectSummary(p: any, includeTelemetryKey = false): ProjectSummary {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    githubRepo: p.githubRepo,
    gitRepo: p.gitRepo ?? null,
    npmPackage: p.npmPackage,
    pypiPackage: p.pypiPackage,
    rustCrate: p.rustCrate,
    goModule: p.goModule,
    dockerImage: p.dockerImage,
    vscodeExtension: p.vscodeExtension ?? null,
    mcpServerName: p.mcpServerName ?? null,
    stackPreset: p.stackPreset ?? "saas",
    enabledModules: parseEnabledModulesJson(p.enabledModulesJson),
    hasRevenue: Boolean(p.stripeApiKey || p.dodoPaymentsApiKey || p.githubSponsorsUsername),
    telemetryApiKey: includeTelemetryKey ? p.telemetryApiKey : null,
    theme: p.theme ?? "obsidian",
    customCss: p.customCss ?? "",
  };
}

/**
 * Lightweight per-request deduplicated loader for `dashboard/layout.tsx`.
 * Zero external API calls and zero heavy telemetry queries so switching
 * sidebar tabs keeps the sidebar mounted with minimal latency.
 */
export const loadDashboardShellMeta = cache(async (): Promise<DashboardShellMeta> => {
  const user = await getCurrentUser();

  if (user) {
    const userProjects = await listAccessibleProjects(user).catch(() => []);
    return {
      user: {
        id: user.id,
        githubUsername: user.githubUsername,
        storageTier: user.storageTier || "free",
        customDomain: user.customDomain,
        customDomainVerified: user.customDomainVerified,
      },
      projects: userProjects.map((p) =>
        toProjectSummary(p, roleAllowsSecurityAdmin((p as any).accessRole || "viewer"))
      ),
      demoProject: null,
      storageTier: user.storageTier || "free",
      customDomain: user.customDomainVerified ? user.customDomain : null,
    };
  }

  const demoRows = isPublicDemoProject(DEMO_PROJECT_ID)
    ? await db
        .select()
        .from(projects)
        .where(eq(projects.id, DEMO_PROJECT_ID))
        .limit(1)
        .catch(() => [])
    : [];

  const resolvedDemo =
    demoRows[0] ||
    (isPublicDemoProject(DEMO_PROJECT_ID)
      ? applyDemoProjectDefaults(buildFallbackDemoProject())
      : null);

  return {
    user: null,
    projects: [],
    demoProject: resolvedDemo ? toProjectSummary(resolvedDemo, false) : null,
    storageTier: "free",
    customDomain: null,
  };
});

export async function loadDashboardWorkspace(
  searchParams?: {
    project?: string;
    demo?: string;
  },
  options?: {
    scope?: DashboardLoadScope;
  }
): Promise<LoadedWorkspaceResult> {
  const scope: DashboardLoadScope = options?.scope || "full";
  const requestedProject = searchParams?.project;
  const PUBLIC_SHOWCASE_SLUGS = new Set(["devpulse", "devshelf"]);
  const isDemoRequested =
    searchParams?.demo === "1" ||
    Boolean(requestedProject && PUBLIC_SHOWCASE_SLUGS.has(requestedProject.toLowerCase()));

  const user = await getCurrentUser();

  if (!user && !isDemoRequested) {
    return { status: "auth_gate" };
  }

  let activeProject: any = null;
  let userProjects: any[] = [];
  let isDemoView = false;

  if (user) {
    try {
      userProjects = await listAccessibleProjects(user);
    } catch (dbErr) {
      console.error("Database query error fetching user projects:", dbErr);
      userProjects = [];
    }

    if (userProjects.length === 0) {
      return { status: "onboarding", user };
    }

    if (requestedProject) {
      activeProject =
        userProjects.find(
          (p) => p.slug === requestedProject || p.id === requestedProject
        ) || null;
    }

    if (!activeProject) {
      activeProject = userProjects[0];
    }
  } else if (isDemoRequested) {
    isDemoView = true;
    await ensurePhase4Schema().catch(() => {});
    try {
      const targetSlug = requestedProject?.toLowerCase();
      if (targetSlug && PUBLIC_SHOWCASE_SLUGS.has(targetSlug)) {
        const matched = await db
          .select()
          .from(projects)
          .where(and(eq(projects.slug, targetSlug), eq(projects.isPublic, true)))
          .limit(1);
        activeProject = matched[0] || null;
      }
      if (!activeProject && isPublicDemoProject(DEMO_PROJECT_ID)) {
        const demoRows = await db
          .select()
          .from(projects)
          .where(eq(projects.id, DEMO_PROJECT_ID))
          .limit(1);
        activeProject = demoRows[0] || null;
      }
    } catch {
      activeProject = null;
    }

    if (!activeProject && isPublicDemoProject(DEMO_PROJECT_ID)) {
      activeProject = buildFallbackDemoProject();
    }

    if (!activeProject) {
      return { status: "auth_gate" };
    }
  }

  if (isDemoView && activeProject) {
    activeProject = applyDemoProjectDefaults(activeProject);
  }

  const planDef = getPlanDefinition(user?.storageTier || "free");
  const retentionCutoffIso = new Date(
    Date.now() - planDef.historyDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const needAll = scope === "full" || scope === "overview";
  const needGithub = needAll || scope === "github";
  const needPackages = needAll || scope === "packages";
  const needAnalytics = needAll || scope === "analytics";
  const needCrashes = needAll || scope === "crashes";
  const needUptime = needAll || scope === "uptime";
  const needRevenue = needAll || scope === "revenue";
  const needSettings = needAll || scope === "settings";
  const needConnectors = needRevenue || needPackages || needSettings || needGithub;
  const needDailyMetrics = needGithub || needPackages || needRevenue || needAnalytics;
  const needExternal = needGithub || needPackages || needRevenue;

  // Single parallel DB wave (~40-100ms total): snapshots + connectors + hot indexed telemetry tables
  const [
    initialSnapshotBundle,
    rawConnectors,
    rawErrors,
    rawWidgets,
    rawReleases,
    rawMonitors,
    rawUptimeChecks,
    rawDailyMetrics,
    analyticsSummarySql,
    rawSourceMaps,
  ] = await Promise.all([
    needExternal ? readProjectSnapshots(activeProject.id) : Promise.resolve(null),
    needConnectors
      ? db
          .select()
          .from(projectConnectors)
          .where(eq(projectConnectors.projectId, activeProject.id))
          .orderBy(desc(projectConnectors.createdAt))
          .limit(30)
          .catch(() => [])
      : Promise.resolve([]),
    needCrashes
      ? db
          .select()
          .from(errorEvents)
          .where(
            and(
              eq(errorEvents.projectId, activeProject.id),
              gte(errorEvents.createdAt, retentionCutoffIso)
            )
          )
          .orderBy(desc(errorEvents.createdAt))
          .limit(60)
          .catch(() => [])
      : Promise.resolve([]),
    needAll
      ? db
          .select()
          .from(dashboardWidgets)
          .where(eq(dashboardWidgets.projectId, activeProject.id))
          .catch(() => [])
      : Promise.resolve([]),
    needGithub || needCrashes || needPackages
      ? db
          .select()
          .from(projectReleases)
          .where(eq(projectReleases.projectId, activeProject.id))
          .orderBy(desc(projectReleases.releasedAt))
          .limit(10)
          .catch(() => [])
      : Promise.resolve([]),
    needUptime
      ? db
          .select()
          .from(uptimeMonitors)
          .where(eq(uptimeMonitors.projectId, activeProject.id))
          .orderBy(desc(uptimeMonitors.createdAt))
          .limit(15)
          .catch(() => [])
      : Promise.resolve([]),
    needUptime
      ? db
          .select()
          .from(uptimeChecks)
          .where(eq(uptimeChecks.projectId, activeProject.id))
          .orderBy(desc(uptimeChecks.checkedAt))
          .limit(120)
          .catch(() => [])
      : Promise.resolve([]),
    needDailyMetrics
      ? db
          .select()
          .from(dailyMetrics)
          .where(eq(dailyMetrics.projectId, activeProject.id))
          .orderBy(desc(dailyMetrics.date))
          .limit(180)
          .catch(() => [])
      : Promise.resolve([]),
    needAnalytics
      ? loadAnalyticsSummarySql(activeProject.id, retentionCutoffIso).catch(() => null)
      : Promise.resolve(null),
    needCrashes || needSettings
      ? db
          .select()
          .from(sourceMaps)
          .where(eq(sourceMaps.projectId, activeProject.id))
          .orderBy(desc(sourceMaps.createdAt))
          .limit(40)
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  // Strictly read Turso snapshots on SSR (never stall SSR across Cloudflare's 6-socket cap);
  // enqueue async Queue/waitUntil refresh if empty or stale.
  const snapshotBundle = initialSnapshotBundle;
  if (needExternal && (!snapshotBundle || snapshotBundle.presentKeys.size === 0 || snapshotBundle.isStale)) {
    await enqueueProjectSnapshotRefresh(activeProject.id, {
      userIdForOAuth: user?.id || null,
    }).catch(() => {});
  }

  let githubStats = needGithub ? snapshotBundle?.githubStats ?? null : null;
  if (isDemoView && needGithub && (!githubStats || githubStats.stars <= 1)) {
    githubStats = buildDemoGitHubStats(activeProject.githubRepo || "RitualDev-Lab/devpulse");
  }

  let npmStats = needPackages ? snapshotBundle?.npmStats ?? null : null;
  if (
    isDemoView &&
    needPackages &&
    activeProject.npmPackage &&
    (!npmStats || (npmStats.downloadsLastMonth === 0 && npmStats.downloadsLastWeek === 0))
  ) {
    const demoDailyCounts = [190, 210, 205, 225, 218, 232, 240, 248, 265, 278, 290, 310, 335, 362];
    const nowMs = Date.now();
    const dailyHistory = demoDailyCounts.map((downloads, i) => ({
      date: new Date(nowMs - (demoDailyCounts.length - 1 - i) * 86_400_000).toISOString().slice(0, 10),
      downloads,
    }));
    npmStats = {
      packageName: npmStats?.packageName || activeProject.npmPackage,
      latestVersion: npmStats?.latestVersion || "1.4.2",
      description: npmStats?.description || "Zero-bloat DevPulse telemetry, RUM, and crash capture SDK",
      license: npmStats?.license || "MIT",
      downloadsLastDay: 362,
      downloadsLastWeek: 2088,
      downloadsLastMonth: 18420,
      dailyHistory,
      totalReleases: npmStats?.totalReleases || 18,
      daysSinceLastRelease: npmStats?.daysSinceLastRelease ?? 3,
      dependenciesCount: npmStats?.dependenciesCount ?? 0,
    };
  }

  let pypiStats = needPackages ? snapshotBundle?.pypiStats ?? null : null;
  if (isDemoView && needPackages && activeProject.pypiPackage && (!pypiStats || pypiStats.downloadsLastMonth === 0)) {
    pypiStats = buildDemoPyPiStats(activeProject.pypiPackage);
  }

  let rustStats = needPackages ? snapshotBundle?.rustStats ?? null : null;
  if (isDemoView && needPackages && activeProject.rustCrate && (!rustStats || rustStats.totalDownloads === 0)) {
    rustStats = buildDemoRustStats(activeProject.rustCrate);
  }

  let goStats = needPackages ? snapshotBundle?.goStats ?? null : null;
  if (isDemoView && needPackages && activeProject.goModule && !goStats) {
    goStats = buildDemoGoStats(activeProject.goModule);
  }

  const rawDockerStats = needPackages ? snapshotBundle?.dockerStats ?? null : null;
  let dockerStats =
    rawDockerStats &&
    (isOfficialDockerBaseImage(activeProject.dockerImage) ||
      isOfficialDockerBaseImage(rawDockerStats.imageName) ||
      (isPublicDemoProject(activeProject.id) && rawDockerStats.pullCount > 100_000_000))
      ? null
      : rawDockerStats;
  if (isDemoView && needPackages && activeProject.dockerImage && (!dockerStats || dockerStats.pullCount === 0)) {
    dockerStats = buildDemoDockerStats(activeProject.dockerImage);
  }

  let vscodeStats = needPackages ? snapshotBundle?.vscodeStats ?? null : null;
  if (isDemoView && needPackages && activeProject.vscodeExtension && (!vscodeStats || vscodeStats.installs === 0)) {
    vscodeStats = buildDemoVsCodeStats(activeProject.vscodeExtension);
  }

  let mcpStats = needPackages ? snapshotBundle?.mcpStats ?? null : null;
  if (isDemoView && needPackages && activeProject.mcpServerName && !mcpStats) {
    mcpStats = buildDemoMcpStats(activeProject.mcpServerName);
  }

  let revenueStats = needRevenue ? snapshotBundle?.revenueStats ?? null : null;
  if (isDemoView && needRevenue && (!revenueStats || revenueStats.mrr === 0)) {
    revenueStats = buildDemoRevenueStats();
  }

  const packageSecurity = needPackages ? snapshotBundle?.packageSecurity ?? {} : {};
  let extraPackages = needPackages ? snapshotBundle?.extraPackages ?? [] : [];
  if (isDemoView && needPackages && extraPackages.length === 0) {
    extraPackages = buildDemoExtraPackages();
  }
  const staleSnapshots = Boolean(needExternal && snapshotBundle?.isStale);
  const snapshotUpdatedAt = snapshotBundle?.snapshotUpdatedAt ?? null;

  const cookieStore = needAll ? await cookies().catch(() => null) : null;
  const cookieLayout = needAll
    ? parseGridCookiePayload(cookieStore?.get(DP_GRID_COOKIE_NAME)?.value, activeProject.id)
    : null;

  const dbLayout = (rawWidgets || []).map((w) => ({
    id: w.widgetType,
    title: w.title,
    x: w.positionX,
    y: w.positionY,
    w: w.width,
    h: w.height,
    isVisible: w.isVisible,
  }));

  const initialLayout =
    cookieLayout && cookieLayout.length > 0 && (isDemoView || dbLayout.length === 0)
      ? cookieLayout
      : dbLayout;

  const filteredRawErrors = isDemoView
    ? (rawErrors || []).filter((e) => !isSyntheticProbeError(e.errorName, e.message))
    : rawErrors || [];

  const mappedErrors = filteredRawErrors.map((err, idx) => {
    let resolvedBreadcrumbs = err.breadcrumbsJson;
    let resolvedStackTrace = err.stackTrace;
    if (isDemoView && idx === 0 && !resolvedStackTrace) {
      resolvedStackTrace = [
        `${err.errorName}: ${err.message}`,
        `    at processPaymentQuote (src/app/api/billing/quote/route.ts:48:15)`,
        `    at checkoutHandler (src/components/checkout/CheckoutForm.tsx:112:9)`,
        `    at Object.applyMiddleware (node_modules/next/dist/compiled/next-server/app-route.runtime.prod.js:18:4210)`,
        `    at node_modules/next/dist/server/lib/router-server.js:312:12`,
        `    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)`,
      ].join("\n");
    }
    if (isDemoView && idx === 0 && !resolvedBreadcrumbs) {
      const baseMs = Date.parse(err.createdAt) || Date.now();
      resolvedBreadcrumbs = JSON.stringify([
        {
          category: "replay",
          level: "navigation",
          message: "Route -> /dashboard/checkout?plan=pro",
          data: { offsetMs: -4200, detail: "Client-side App Router transition" },
          timestamp: new Date(baseMs - 4200).toISOString(),
        },
        {
          category: "replay",
          level: "click",
          message: "button#apply-promo.btn-primary (Click)",
          data: { offsetMs: -2650, detail: "domNode: <button data-promo='OSS2026'>" },
          timestamp: new Date(baseMs - 2650).toISOString(),
        },
        {
          category: "replay",
          level: "network",
          message: "POST /api/v1/billing/quote -> 200 OK (114ms)",
          data: { offsetMs: -1400, detail: "x-edge-pop: SJC" },
          timestamp: new Date(baseMs - 1400).toISOString(),
        },
        {
          category: "replay",
          level: "console",
          message: "[devpulse] Feature flag checkout_v3=enabled evaluated",
          data: { offsetMs: -420, detail: "variant=canary-50" },
          timestamp: new Date(baseMs - 420).toISOString(),
        },
        {
          category: "replay",
          level: "error",
          message: `${err.errorName}: ${err.message.slice(0, 96)}`,
          data: { offsetMs: 0, detail: "Uncaught runtime exception captured" },
          timestamp: new Date(baseMs).toISOString(),
        },
      ]);
    }
    return {
      id: err.id,
      errorName: err.errorName,
      message: err.message,
      stackTrace: resolvedStackTrace,
      runtime: err.runtime,
      version: err.version,
      os: err.os,
      environment: err.environment,
      status: err.status,
      attachmentUrl: err.attachmentUrl,
      r2ObjectKey: err.r2ObjectKey,
      payloadSizeBytes: err.payloadSizeBytes,
      storageProvider: err.storageProvider,
      reporterEmail: err.reporterEmail,
      breadcrumbsJson: resolvedBreadcrumbs,
      commitSha: err.commitSha,
      traceId: err.traceId,
      aiGroupKey: err.aiGroupKey,
      aiGroupTitle: err.aiGroupTitle,
      aiRootCause: err.aiRootCause,
      aiFixSuggestion: err.aiFixSuggestion,
      aiCodeSnippet: err.aiCodeSnippet,
      isRegression: err.isRegression,
      affectedUsersCount: err.affectedUsersCount,
      countryCode: err.countryCode,
      routePath: err.routePath,
      estimatedLostRevenueCents: err.estimatedLostRevenueCents,
      impactScore: err.impactScore,
      platform: err.platform,
      errorCategory: err.errorCategory,
      deviceModel: err.deviceModel,
      appBuild: err.appBuild,
      flagKey: err.flagKey,
      flagVariant: err.flagVariant,
      githubIssueNumber: err.githubIssueNumber,
      githubIssueUrl: err.githubIssueUrl,
      githubPrNumber: err.githubPrNumber,
      githubPrUrl: err.githubPrUrl,
      createdAt: err.createdAt,
    };
  });

  const errors = isDemoView && mappedErrors.length === 0 ? buildDemoErrors() : mappedErrors;

  const analyticsSummary =
    isDemoView &&
    (!analyticsSummarySql ||
      analyticsSummarySql.totalPageviews < 50 ||
      analyticsSummarySql.topCountries.length === 0)
      ? buildDemoAnalyticsSummary()
      : analyticsSummarySql || {
          totalPageviews: 0,
          dau: null,
          wau: null,
          mau: null,
          uniqueReferrers: 0,
          topReferrers: [],
          topCountries: [],
          topPaths: [],
          topPages: [],
          topCustomEvents: [],
          topOs: [],
          dailySeries: [],
          dailyCohorts: [],
          sources: { web: 0, app: 0 },
          devices: { desktop: 0, mobile: 0 },
        };

  const effectiveRole: OrgRole = isDemoView
    ? "viewer"
    : ((activeProject?.accessRole as OrgRole) || "owner");
  const canManageSecrets = !isDemoView && roleAllowsSecurityAdmin(effectiveRole);
  const canSeeWebhookStatus = !isDemoView && roleAllowsWrite(effectiveRole);

  const resolvedGit = resolveProjectGitConfig({
    githubRepo: activeProject.githubRepo,
    connectors: rawConnectors,
  });

  const initialData = {
    project: {
      id: activeProject.id,
      name: activeProject.name,
      slug: activeProject.slug,
      githubRepo: activeProject.githubRepo,
      gitProvider: resolvedGit?.provider || null,
      gitBaseUrl: resolvedGit?.baseUrl || null,
      gitRepo: resolvedGit?.repoSlug || activeProject.githubRepo || null,
      npmPackage: activeProject.npmPackage,
      pypiPackage: activeProject.pypiPackage,
      rustCrate: activeProject.rustCrate,
      goModule: activeProject.goModule,
      dockerImage: activeProject.dockerImage,
      vscodeExtension: activeProject.vscodeExtension,
      mcpServerName: activeProject.mcpServerName,
      mcpAllowedTools: (() => {
        try {
          const tools: unknown = activeProject.mcpAllowedToolsJson ? JSON.parse(activeProject.mcpAllowedToolsJson) : null;
          return Array.isArray(tools) ? tools.filter((tool): tool is string => typeof tool === "string") : null;
        } catch {
          return [];
        }
      })(),
      stackPreset: activeProject.stackPreset || "saas",
      enabledModules: parseEnabledModulesJson(activeProject.enabledModulesJson),
      hasNpmToken: canSeeWebhookStatus ? Boolean(activeProject.npmTokenEncrypted) : false,
      hasGithubToken: canSeeWebhookStatus ? Boolean(activeProject.githubTokenEncrypted) : false,
      telemetryApiKey: canManageSecrets ? activeProject.telemetryApiKey : null,
      publicWriteKey: activeProject.publicWriteKey || activeProject.slug,
      hasTelemetryApiKey: Boolean(activeProject.telemetryApiKey),
      // Strictly gate raw webhook URLs, bot tokens, routing keys, and billing keys out of RSC payloads
      discordWebhookUrl: null,
      slackWebhookUrl: null,
      telegramBotToken: null,
      telegramChatId: null,
      genericWebhookUrl: null,
      pagerdutyRoutingKey: null,
      teamsWebhookUrl: null,
      notificationEmail: null,
      hasDiscordWebhook: canSeeWebhookStatus ? Boolean(activeProject.discordWebhookUrl) : false,
      hasSlackWebhook: canSeeWebhookStatus ? Boolean(activeProject.slackWebhookUrl) : false,
      hasTelegramWebhook: canSeeWebhookStatus
        ? Boolean(activeProject.telegramBotToken && activeProject.telegramChatId)
        : false,
      hasGenericWebhook: canSeeWebhookStatus ? Boolean(activeProject.genericWebhookUrl) : false,
      hasPagerDuty: canSeeWebhookStatus ? Boolean(activeProject.pagerdutyRoutingKey) : false,
      hasOpsgenieApiKey: canSeeWebhookStatus ? Boolean(activeProject.opsgenieApiKeyEncrypted) : false,
      hasTeamsWebhook: canSeeWebhookStatus ? Boolean(activeProject.teamsWebhookUrl) : false,
      hasNotificationEmail: canSeeWebhookStatus ? Boolean(activeProject.notificationEmail) : false,
      emailProvider: canSeeWebhookStatus ? activeProject.emailProvider : "resend",
      hasEmailApiKey: canSeeWebhookStatus ? Boolean(activeProject.emailApiKeyEncrypted) : false,
      digestEnabled: canSeeWebhookStatus ? activeProject.digestEnabled : false,
      stripeApiKey: canManageSecrets && activeProject.stripeApiKey ? "••••••••" : null,
      dodoPaymentsApiKey: canManageSecrets && activeProject.dodoPaymentsApiKey ? "••••••••" : null,
      hasStripeKey: canManageSecrets ? Boolean(activeProject.stripeApiKey) : false,
      hasDodoKey: canManageSecrets ? Boolean(activeProject.dodoPaymentsApiKey) : false,
      theme: activeProject.theme,
      customCss: activeProject.customCss,
    },
    githubStats,
    npmStats,
    pypiStats,
    rustStats,
    goStats,
    dockerStats,
    vscodeStats,
    mcpStats,
    revenueStats,
    packageSecurity: (() => {
      if (!isDemoView) return packageSecurity;
      const seeded = { ...(packageSecurity || {}) };
      if (activeProject.npmPackage) {
        const k = securitySummaryKey("NPM", activeProject.npmPackage);
        if (!seeded[k]) {
          seeded[k] = {
            system: "NPM",
            packageName: activeProject.npmPackage,
            defaultVersion: npmStats?.latestVersion || "1.0.0",
            advisoryCount: 0,
            licenses: [npmStats?.license || "MIT"],
            scorecardOverall: 8.4,
            sourceRepo: "github.com/RitualDev-Lab/devpulse",
          };
        }
      }
      if (activeProject.pypiPackage) {
        const k = securitySummaryKey("PYPI", activeProject.pypiPackage);
        if (!seeded[k]) {
          seeded[k] = {
            system: "PYPI",
            packageName: activeProject.pypiPackage,
            defaultVersion: pypiStats?.latestVersion || "1.0.0",
            advisoryCount: 0,
            licenses: ["Apache-2.0"],
            scorecardOverall: 7.9,
            sourceRepo: "github.com/RitualDev-Lab/devpulse",
          };
        }
      }
      if (activeProject.rustCrate) {
        const k = securitySummaryKey("CARGO", activeProject.rustCrate);
        if (!seeded[k]) {
          seeded[k] = {
            system: "CARGO",
            packageName: activeProject.rustCrate,
            defaultVersion: rustStats?.maxVersion || "0.9.1",
            advisoryCount: 0,
            licenses: ["MIT"],
            scorecardOverall: 8.1,
            sourceRepo: "github.com/RitualDev-Lab/devpulse",
          };
        }
      }
      if (activeProject.goModule) {
        const k = securitySummaryKey("GO", activeProject.goModule);
        if (!seeded[k]) {
          seeded[k] = {
            system: "GO",
            packageName: activeProject.goModule,
            defaultVersion: goStats?.latestVersion || "v0.4.0",
            advisoryCount: 0,
            licenses: ["BSD-3-Clause"],
            scorecardOverall: 8.0,
            sourceRepo: "github.com/RitualDev-Lab/devpulse",
          };
        }
      }
      return seeded;
    })(),
    extraPackages,
    staleSnapshots,
    snapshotUpdatedAt,
    analyticsSummary: (() => {
      const vitalSamples: RawWebVitalSample[] = [];
      for (const m of rawDailyMetrics || []) {
        if (!m.metadataJson) continue;
        try {
          const meta = JSON.parse(m.metadataJson);
          if (meta?.kind === "web_vital" && meta.vitalMetric) {
            const metric = String(meta.vitalMetric).toUpperCase();
            if (metric === "LCP" || metric === "INP" || metric === "CLS" || metric === "TTFB") {
              vitalSamples.push({
                metric,
                value: Number(meta.vitalValue ?? m.value),
                route: typeof meta.route === "string" ? meta.route : "/",
                country: typeof meta.country === "string" ? meta.country : "Global",
                browser: typeof meta.browser === "string" ? meta.browser : "other",
                release: typeof meta.release === "string" ? meta.release : "unreleased",
              });
            }
          }
        } catch {
          // ignore
        }
      }
      if (isDemoView && vitalSamples.length === 0) {
        vitalSamples.push(...DEMO_WEB_VITAL_SAMPLES);
      }
      return {
        ...analyticsSummary,
        webVitals: aggregateWebVitals(vitalSamples),
      };
    })(),
    uptimeSummary:
      isDemoView && (!rawMonitors || rawMonitors.length === 0)
        ? buildDemoUptimeSummary(activeProject.id)
        : {
            monitors: (rawMonitors || []).map((m) => ({
              id: m.id,
              name: m.name,
              url: m.url,
              lastStatus: m.lastStatus,
              lastStatusCode: m.lastStatusCode,
              lastLatencyMs: m.lastLatencyMs,
              p95LatencyMs: m.p95LatencyMs,
              uptimePercent: (m.uptimeBasisPoints / 100).toFixed(2),
              lastCheckedAt: m.lastCheckedAt,
            })),
            recentChecks: (rawUptimeChecks || []).slice(0, 100).reverse(),
            overallP95Ms: computeP95Latency((rawUptimeChecks || []).map((c) => c.latencyMs)),
            overallUptimePercent: (
              computeUptimeBasisPoints((rawUptimeChecks || []).map((c) => c.status)) / 100
            ).toFixed(2),
          },
    sourceMaps: (rawSourceMaps || []).map((s) => ({
      id: s.id,
      version: s.version,
      filePath: s.filePath,
      sizeBytes: s.sizeBytes,
      createdAt: s.createdAt,
    })),
    githubHistory: (() => {
      const starsDaily: Array<{ date: string; stars: number }> = [];
      const clonesDaily: Array<{ date: string; count: number; uniques: number }> = [];
      const viewsDaily: Array<{ date: string; count: number; uniques: number }> = [];
      for (const m of rawDailyMetrics || []) {
        if (m.source !== "github") continue;
        let meta: any = {};
        try {
          meta = m.metadataJson ? JSON.parse(m.metadataJson) : {};
        } catch {
          meta = {};
        }
        if (m.metricType === "stars") starsDaily.push({ date: m.date, stars: m.value });
        if (m.metricType === "clones") clonesDaily.push({ date: m.date, count: m.value, uniques: Number(meta.uniques || 0) });
        if (m.metricType === "views") viewsDaily.push({ date: m.date, count: m.value, uniques: Number(meta.uniques || 0) });
      }
      if (isDemoView && starsDaily.length === 0 && githubStats) {
        const baseStars = Math.max(20, githubStats.stars - 28);
        const dates = githubStats.trafficViews?.daily.map((d) => d.date) || [];
        dates.forEach((date, idx) => {
          starsDaily.push({ date, stars: baseStars + Math.round((idx / Math.max(1, dates.length - 1)) * 28) });
        });
      }
      if (isDemoView && clonesDaily.length === 0 && githubStats?.trafficClones?.daily) {
        clonesDaily.push(...githubStats.trafficClones.daily);
      }
      if (isDemoView && viewsDaily.length === 0 && githubStats?.trafficViews?.daily) {
        viewsDaily.push(...githubStats.trafficViews.daily);
      }
      return {
        starsDaily: starsDaily.sort((a, b) => a.date.localeCompare(b.date)),
        clonesDaily: clonesDaily.sort((a, b) => a.date.localeCompare(b.date)),
        viewsDaily: viewsDaily.sort((a, b) => a.date.localeCompare(b.date)),
      };
    })(),
    packageHistory: (() => {
      type PackageHistoryRow = {
        date: string;
        npm: number;
        pypi: number;
        crates: number;
        docker: number;
        go: number;
        nuget?: number;
        rubygems?: number;
        packagist?: number;
        pubdev?: number;
        hex?: number;
        anaconda?: number;
        cran?: number;
        homebrew?: number;
      };
      const dayMap: Record<string, PackageHistoryRow> = {};
      const ensure = (d: string) => {
        if (!dayMap[d]) dayMap[d] = { date: d, npm: 0, pypi: 0, crates: 0, docker: 0, go: 0 };
        return dayMap[d];
      };
      for (const h of npmStats?.dailyHistory || []) {
        ensure(h.date).npm = h.downloads;
      }
      for (const h of pypiStats?.dailyHistory || []) {
        ensure(h.date).pypi = h.downloads;
      }
      for (const h of rustStats?.dailyHistory || []) {
        ensure(h.date).crates = h.downloads;
      }
      for (const extra of extraPackages || []) {
        if (extra.provider === "cran" && Array.isArray(extra.dailyHistory)) {
          for (const h of extra.dailyHistory) {
            if (h.date) {
              const row = ensure(h.date);
              row.cran = (row.cran || 0) + h.downloads;
            }
          }
        }
      }
      const tier1Keys = new Set([
        "nuget",
        "rubygems",
        "packagist",
        "pubdev",
        "hex",
        "anaconda",
        "cran",
        "homebrew",
      ] as const);
      for (const m of rawDailyMetrics || []) {
        if (m.source === "npm" && !ensure(m.date).npm) ensure(m.date).npm = m.value;
        if (m.source === "pypi" && !ensure(m.date).pypi) ensure(m.date).pypi = m.value;
        if (m.source === "crates" && !ensure(m.date).crates) ensure(m.date).crates = m.value;
        if (m.source === "docker") ensure(m.date).docker = m.value;
        if (m.source === "go") ensure(m.date).go = m.value;
        if (tier1Keys.has(m.source as any)) {
          const k = m.source as "nuget" | "rubygems" | "packagist" | "pubdev" | "hex" | "anaconda" | "cran" | "homebrew";
          const row = ensure(m.date);
          if (!row[k]) row[k] = m.value;
        }
      }
      if (isDemoView) {
        const sortedRows = Object.values(dayMap).sort((a, b) => a.date.localeCompare(b.date));
        sortedRows.forEach((row, idx) => {
          if (!row.docker) row.docker = 180 + idx * 14;
          if (!row.go) row.go = 48 + idx * 4;
          if (!row.nuget) row.nuget = 74 + idx * 5;
          if (!row.homebrew) row.homebrew = 112 + idx * 8;
        });
      }
      return Object.values(dayMap).sort((a, b) => a.date.localeCompare(b.date)).slice(-30);
    })(),
    connectors: (rawConnectors || []).map((c) => ({
      id: c.id,
      category: c.category,
      provider: c.provider,
      label: c.label,
      targetUrl: c.targetUrl,
      identifier: c.identifier,
      metadataJson: c.metadataJson,
      hasCredentials: Boolean(c.credentialsEncrypted),
      lastSyncedAt: c.lastSyncedAt,
    })),
    customMetrics: (() => {
      const map = new Map<string, { metricName: string; latestValue: number; samples: number; lastRecordedAt: string }>();
      for (const m of rawDailyMetrics || []) {
        if (!m.metadataJson) continue;
        try {
          const meta = JSON.parse(m.metadataJson);
          if (meta?.kind !== "custom_metric" || !meta.metricName) continue;
          const prev = map.get(meta.metricName);
          if (!prev) {
            map.set(meta.metricName, {
              metricName: String(meta.metricName),
              latestValue: Number(meta.metricValue ?? m.value),
              samples: 1,
              lastRecordedAt: m.createdAt,
            });
          } else {
            prev.samples += 1;
          }
        } catch {
          // ignore malformed metadataJson
        }
      }
      return Array.from(map.values());
    })(),
    errors,
    releases:
      isDemoView && (!rawReleases || rawReleases.length === 0)
        ? buildDemoReleases()
        : attachSessionShare(rawReleases || []).map((r) => {
            const sessions = Math.max(r.totalSessions, r.crashCount);
            const crashFreeRate =
              sessions > 0
                ? Number(Math.max(0, ((sessions - r.crashCount) / sessions) * 100).toFixed(2))
                : null;
            return {
              id: r.id,
              version: r.version,
              commitSha: r.commitSha,
              commitAuthor: r.commitAuthor,
              commitMessage: r.commitMessage,
              branch: r.branch,
              source: r.source,
              totalSessions: r.totalSessions,
              sessionSharePct: r.sessionSharePct,
              crashCount: r.crashCount,
              crashFreeRate,
              releasedAt: r.releasedAt,
            };
          }),
    initialLayout,
  };

  const projectSummaries: ProjectSummary[] = userProjects.map((p) =>
    toProjectSummary(p, !isDemoView && roleAllowsSecurityAdmin((p as any).accessRole || "viewer"))
  );

  return {
    status: "ready",
    user,
    activeProject: initialData.project,
    initialData,
    projects: projectSummaries,
    customDomain: user?.customDomainVerified ? user.customDomain : null,
    storageTier: user?.storageTier || "free",
    accessRole: effectiveRole,
    isDemo: isDemoView,
  };
}
