import type { AnalyticsSummarySql } from "@/lib/analytics/rollup";
import type { RawWebVitalSample } from "@/lib/analytics/rum-vitals";
import type { DockerRepoStats } from "@/lib/integrations/docker";
import type { GitHubRepoStats } from "@/lib/integrations/github";
import type { GoModuleStats } from "@/lib/integrations/go";
import type { McpServerStats } from "@/lib/integrations/mcp";
import type { PyPiStats } from "@/lib/integrations/pypi";
import type { ExtraPackageSnapshot } from "@/lib/integrations/registry-adapter";
import type { RevenueStats } from "@/lib/integrations/revenue";
import type { RustCrateStats } from "@/lib/integrations/crates";
import type { VsCodeStats } from "@/lib/integrations/vscode";

function recentDates(days: number): string[] {
  const now = Date.now();
  return Array.from({ length: days }, (_, idx) =>
    new Date(now - (days - 1 - idx) * 86_400_000).toISOString().slice(0, 10)
  );
}

function isoHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

export function applyDemoProjectDefaults<
  T extends {
    githubRepo?: string | null;
    npmPackage?: string | null;
    pypiPackage?: string | null;
    rustCrate?: string | null;
    goModule?: string | null;
    dockerImage?: string | null;
    vscodeExtension?: string | null;
    mcpServerName?: string | null;
    isPublic?: boolean;
  },
>(proj: T): T {
  return {
    ...proj,
    githubRepo: proj.githubRepo || "RitualDev-Lab/devpulse",
    npmPackage: proj.npmPackage || "@ritualdev-lab/devpulse-js",
    pypiPackage: proj.pypiPackage || "devpulse-sdk",
    rustCrate: proj.rustCrate || "devpulse-sdk",
    goModule: proj.goModule || "github.com/ritualdev-lab/devpulse-go",
    dockerImage: proj.dockerImage || "ritualdev/devpulse",
    vscodeExtension: proj.vscodeExtension || "ritualdev-lab.devpulse-vscode",
    mcpServerName: proj.mcpServerName || "@ritualdev-lab/devpulse-mcp",
  };
}

export function buildDemoGitHubStats(repoSlug: string): GitHubRepoStats {
  const [owner = "RitualDev-Lab", repo = "devpulse"] = repoSlug.split("/");
  const dates = recentDates(14);
  const viewCounts = [820, 910, 880, 960, 1040, 1180, 1120, 1290, 1340, 1410, 1520, 1480, 1610, 1740];
  const cloneCounts = [190, 215, 204, 230, 248, 275, 260, 298, 312, 336, 355, 342, 380, 412];
  return {
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    description:
      "Open-source developer telemetry, multi-registry downloads, AI crash triage & edge observability.",
    stars: 1480,
    forks: 194,
    openIssuesCount: 12,
    totalOpenIssuesAndPrs: 16,
    openPrCount: 4,
    prReviewVelocityHours: 3.4,
    staleIssuesCount: 2,
    freshIssuesCount: 10,
    dependabotAlertsCount: 0,
    defaultBranch: "main",
    license: "MIT",
    latestRelease: {
      tagName: "v1.4.2",
      publishedAt: isoHoursAgo(36),
      name: "v1.4.2 — Edge WebGL2 Globe, MCP Policy Audit & PyPI Parity",
    },
    trafficClones: {
      count: cloneCounts.reduce((a, b) => a + b, 0),
      uniques: 1840,
      daily: dates.map((date, i) => ({
        date,
        count: cloneCounts[i],
        uniques: Math.round(cloneCounts[i] * 0.68),
      })),
    },
    trafficViews: {
      count: viewCounts.reduce((a, b) => a + b, 0),
      uniques: 6420,
      daily: dates.map((date, i) => ({
        date,
        count: viewCounts[i],
        uniques: Math.round(viewCounts[i] * 0.56),
      })),
    },
    pulls: [
      {
        id: 1042,
        number: 184,
        title: "feat(globe): add Fresnel atmospheric scatter + animated POP beacon rings",
        state: "open",
        draft: false,
        author: "divyanshujethi",
        htmlUrl: `https://github.com/${owner}/${repo}/pull/184`,
        headRef: "feat/webgl-globe-bloom",
        baseRef: "main",
        createdAt: isoHoursAgo(9),
        updatedAt: isoHoursAgo(2),
      },
      {
        id: 1041,
        number: 183,
        title: "perf(ingest): coalesce Turso batch writes inside Cloudflare waitUntil",
        state: "open",
        draft: false,
        author: "Ritual-Dev-Git",
        htmlUrl: `https://github.com/${owner}/${repo}/pull/183`,
        headRef: "perf/batch-ingest",
        baseRef: "main",
        createdAt: isoHoursAgo(22),
        updatedAt: isoHoursAgo(5),
      },
    ],
    recentIssues: [
      {
        id: 2048,
        number: 182,
        title: "Support OpenTelemetry OTLP HTTP protobuf spans on edge gateway",
        state: "open",
        createdAt: isoHoursAgo(18),
        isPullRequest: false,
        author: "alex-chen-oss",
        htmlUrl: `https://github.com/${owner}/${repo}/issues/182`,
        ageDays: 1,
        isStale: false,
      },
      {
        id: 2047,
        number: 179,
        title: "Add Python 3.13 wheel trove classifiers to devpulse-sdk PyPI release pipeline",
        state: "open",
        createdAt: isoHoursAgo(54),
        isPullRequest: false,
        author: "priya-ml",
        htmlUrl: `https://github.com/${owner}/${repo}/issues/179`,
        ageDays: 2,
        isStale: false,
      },
    ],
  };
}

export function buildDemoPyPiStats(packageName: string): PyPiStats {
  const dates = recentDates(14);
  const daily = [138, 152, 146, 168, 179, 192, 184, 210, 224, 236, 251, 268, 282, 310];
  return {
    packageName,
    downloadsLastDay: 310,
    downloadsLastWeek: 1781,
    downloadsLastMonth: 6340,
    dailyHistory: dates.map((date, i) => ({ date, downloads: daily[i] })),
    pythonVersions: [
      { version: "3.12", downloads: 2980, percentage: 47.0 },
      { version: "3.11", downloads: 1965, percentage: 31.0 },
      { version: "3.13", downloads: 824, percentage: 13.0 },
      { version: "3.10", downloads: 571, percentage: 9.0 },
    ],
    systems: [
      { system: "Linux", downloads: 4438 },
      { system: "Darwin", downloads: 1268 },
      { system: "Windows", downloads: 634 },
    ],
    latestVersion: "1.4.2",
    totalReleases: 14,
    description: "Zero-overhead DevPulse telemetry, RUM & MCP call tracing SDK for Python",
    author: "RitualDev Lab",
    requiresDist: ["httpx>=0.27.0", "typing-extensions>=4.11.0"],
  };
}

export function buildDemoRustStats(crateName: string): RustCrateStats {
  const dates = recentDates(14);
  const daily = [64, 71, 68, 79, 84, 92, 88, 97, 105, 112, 119, 126, 134, 145];
  return {
    crateName,
    totalDownloads: 14820,
    recentDownloads: 3420,
    maxVersion: "0.9.4",
    reverseDependencies: 19,
    dailyHistory: dates.map((date, i) => ({ date, downloads: daily[i] })),
    categories: ["development-tools::debugging", "web-programming::http-client"],
    description: "Rust crash reporter, trace propagator & OTLP exporter for DevPulse",
    homepage: "https://devpulse.ritualdev.in",
    repository: "https://github.com/RitualDev-Lab/devpulse",
    updatedAt: isoHoursAgo(40),
  };
}

export function buildDemoGoStats(modulePath: string): GoModuleStats {
  return {
    modulePath,
    latestVersion: "v0.4.2",
    publishedAt: isoHoursAgo(48),
    versionCount: 11,
    recentVersions: ["v0.4.2", "v0.4.1", "v0.4.0", "v0.3.8", "v0.3.5"],
    pkgGoDevUrl: `https://pkg.go.dev/${modulePath}`,
    proxyUrl: `https://proxy.golang.org/${modulePath}/@latest`,
  };
}

export function buildDemoDockerStats(imageName: string): DockerRepoStats {
  const [namespace = "ritualdev", repository = "devpulse"] = imageName.split("/");
  return {
    imageName,
    namespace,
    repository,
    pullCount: 41850,
    starCount: 128,
    lastUpdated: isoHoursAgo(12),
    description: "Multi-arch DevPulse Edge Collector & OpenTelemetry Bridge container image",
    tags: [
      { name: "1.4.2-alpine", sizeBytes: 24_800_000, lastUpdated: isoHoursAgo(12) },
      { name: "1.4.2", sizeBytes: 48_200_000, lastUpdated: isoHoursAgo(12) },
      { name: "latest", sizeBytes: 24_800_000, lastUpdated: isoHoursAgo(12) },
    ],
    hubUrl: `https://hub.docker.com/r/${namespace}/${repository}`,
  };
}

export function buildDemoVsCodeStats(extensionId: string): VsCodeStats {
  const [publisher = "ritualdev-lab", name = "devpulse-vscode"] = extensionId.split(".");
  return {
    extensionId,
    name,
    publisher,
    displayName: "DevPulse Telemetry & Live Trace Lens",
    description: "Inline crash stack traces, AI root-cause hints & release health right in VS Code",
    installs: 5240,
    vsMarketplaceInstalls: 4310,
    openVsxInstalls: 930,
    averageRating: 4.9,
    reviewCount: 47,
    version: "1.3.0",
    marketplaceUrl: `https://marketplace.visualstudio.com/items?itemName=${extensionId}`,
    openVsxUrl: `https://open-vsx.org/extension/${publisher}/${name}`,
  };
}

export function buildDemoMcpStats(serverName: string): McpServerStats {
  return {
    serverName,
    displayName: "DevPulse MCP Gateway",
    description: "Expose live project crashes, deploy readiness & package SBOMs to AI coding agents",
    protocolVersion: "2025-03-26",
    toolsCount: 7,
    resourcesCount: 4,
    promptsCount: 3,
    transport: "streamable-http",
    registries: {
      mcpshelf: true,
      glama: true,
      smithery: true,
    },
    supportedClients: ["Cursor", "Claude Desktop", "Windsurf", "Antigravity IDE", "VS Code Copilot"],
    registryUrl: "https://smithery.ai/server/@ritualdev-lab/devpulse-mcp",
    status: "verified",
  };
}

export function buildDemoExtraPackages(): ExtraPackageSnapshot[] {
  const dates = recentDates(7);
  return [
    {
      connectorId: "demo_pkg_homebrew",
      provider: "homebrew",
      label: "devpulse-cli (Homebrew)",
      identifier: "devpulse-cli",
      latestVersion: "1.4.2",
      metricLabel: "30d Installs",
      metricValue: 4120,
      secondaryLabel: "Formula Tap",
      secondaryValue: "ritualdev/tap",
      dailyHistory: dates.map((date, i) => ({ date, downloads: 120 + i * 9 })),
      url: "https://formulae.brew.sh/formula/devpulse-cli",
    },
    {
      connectorId: "demo_pkg_nuget",
      provider: "nuget",
      label: "RitualDev.DevPulse (.NET)",
      identifier: "RitualDev.DevPulse",
      latestVersion: "1.2.1",
      metricLabel: "30d Downloads",
      metricValue: 2680,
      secondaryLabel: "Target",
      secondaryValue: "net8.0 / net9.0",
      dailyHistory: dates.map((date, i) => ({ date, downloads: 78 + i * 5 })),
      url: "https://www.nuget.org/packages/RitualDev.DevPulse",
    },
    {
      connectorId: "demo_pkg_rubygems",
      provider: "rubygems",
      label: "devpulse-ruby",
      identifier: "devpulse-ruby",
      latestVersion: "0.8.3",
      metricLabel: "30d Downloads",
      metricValue: 1890,
      secondaryLabel: "Runtime",
      secondaryValue: "Ruby >= 3.2",
      dailyHistory: dates.map((date, i) => ({ date, downloads: 54 + i * 4 })),
      url: "https://rubygems.org/gems/devpulse-ruby",
    },
    {
      connectorId: "demo_pkg_packagist",
      provider: "packagist",
      label: "ritualdev/devpulse-php",
      identifier: "ritualdev/devpulse-php",
      latestVersion: "1.1.0",
      metricLabel: "30d Installs",
      metricValue: 1430,
      secondaryLabel: "Composer",
      secondaryValue: "PHP >= 8.2",
      dailyHistory: dates.map((date, i) => ({ date, downloads: 40 + i * 3 })),
      url: "https://packagist.org/packages/ritualdev/devpulse-php",
    },
  ];
}

export function buildDemoRevenueStats(): RevenueStats {
  const dates = recentDates(14);
  const dailyAmounts = [142, 168, 155, 194, 210, 185, 224, 198, 236, 248, 220, 265, 218, 227];
  return {
    mrr: 2450,
    totalRevenue: 18420,
    netVolume30Days: 2890,
    payingCustomers: 68,
    activeSubscriptions: 68,
    currency: "USD",
    normalizedUsdMrr: 2450,
    provider: "hybrid",
    isDemo: true,
    history: dates.map((date, i) => ({ date, amount: dailyAmounts[i] })),
    recentTransactions: [
      {
        id: "tx_demo_01",
        customer: "acme-cloud-ops@example.dev",
        amount: 99,
        currency: "USD",
        provider: "dodo",
        status: "succeeded",
        date: isoHoursAgo(2),
      },
      {
        id: "tx_demo_02",
        customer: "infra-team@vectordb.io",
        amount: 29,
        currency: "USD",
        provider: "stripe",
        status: "succeeded",
        date: isoHoursAgo(7),
      },
      {
        id: "tx_demo_03",
        customer: "eng@agentstack.ai",
        amount: 99,
        currency: "USD",
        provider: "dodo",
        status: "succeeded",
        date: isoHoursAgo(16),
      },
      {
        id: "tx_demo_04",
        customer: "founder@fastqueue.dev",
        amount: 29,
        currency: "USD",
        provider: "stripe",
        status: "succeeded",
        date: isoHoursAgo(28),
      },
    ],
    providerBreakdown: [
      {
        provider: "dodo",
        label: "Dodo Payments (Global MoR)",
        mrr: 1490,
        totalRevenue: 11240,
        payingCustomers: 41,
        activeSubscriptions: 41,
        currency: "USD",
      },
      {
        provider: "stripe",
        label: "Stripe Billing",
        mrr: 960,
        totalRevenue: 7180,
        payingCustomers: 27,
        activeSubscriptions: 27,
        currency: "USD",
      },
    ],
  };
}

export function buildDemoAnalyticsSummary(): AnalyticsSummarySql {
  const dates = recentDates(14);
  const webHits = [1940, 2120, 2080, 2340, 2490, 2610, 2520, 2790, 2940, 3120, 3260, 3180, 3440, 3690];
  const appHits = [420, 460, 445, 510, 540, 590, 560, 625, 670, 710, 745, 730, 790, 840];
  return {
    totalPageviews: 42860,
    dau: 1840,
    wau: 8920,
    mau: 24650,
    uniqueReferrers: 42,
    topReferrers: [
      { referrer: "github.com", count: 14280 },
      { referrer: "npmjs.com", count: 8640 },
      { referrer: "news.ycombinator.com", count: 5910 },
      { referrer: "pypi.org", count: 4720 },
      { referrer: "google.com", count: 4150 },
    ],
    topCountries: [
      { country: "US", count: 14820 },
      { country: "IN", count: 8640 },
      { country: "DE", count: 5290 },
      { country: "GB", count: 3840 },
      { country: "JP", count: 2980 },
      { country: "SG", count: 2410 },
      { country: "CA", count: 2120 },
      { country: "BR", count: 1640 },
    ],
    topPaths: [
      { path: "/", count: 15420 },
      { path: "/docs/sdk-quickstart", count: 9180 },
      { path: "/dashboard?demo=1", count: 7640 },
      { path: "/ossinsight-alternative", count: 5490 },
      { path: "/dashboard/packages?demo=1", count: 5130 },
    ],
    topPages: [
      { path: "/", count: 15420 },
      { path: "/docs/sdk-quickstart", count: 9180 },
      { path: "/dashboard?demo=1", count: 7640 },
      { path: "/ossinsight-alternative", count: 5490 },
      { path: "/dashboard/packages?demo=1", count: 5130 },
    ],
    topCustomEvents: [
      { event: "sdk_initialized", count: 8420 },
      { event: "badge_copied", count: 3190 },
      { event: "mcp_tool_invoked", count: 2640 },
      { event: "checkout_started", count: 612 },
    ],
    topOs: [
      { os: "macOS", count: 16840 },
      { os: "Linux", count: 13420 },
      { os: "Windows", count: 9860 },
      { os: "iOS", count: 2740 },
    ],
    dailySeries: dates.map((date, i) => ({
      date,
      hits: webHits[i] + appHits[i],
    })),
    dailyCohorts: dates.map((date, i) => ({
      date,
      web: webHits[i],
      appCli: appHits[i],
      total: webHits[i] + appHits[i],
    })),
    sources: { web: 34260, app: 8600 },
    devices: { desktop: 38120, mobile: 4740 },
  };
}

export const DEMO_WEB_VITAL_SAMPLES: RawWebVitalSample[] = [
  { metric: "LCP", value: 1380, route: "/", country: "US", browser: "chrome", release: "v1.4.2" },
  { metric: "INP", value: 74, route: "/", country: "US", browser: "chrome", release: "v1.4.2" },
  { metric: "CLS", value: 0.028, route: "/", country: "US", browser: "chrome", release: "v1.4.2" },
  { metric: "TTFB", value: 185, route: "/", country: "US", browser: "chrome", release: "v1.4.2" },
  { metric: "LCP", value: 2420, route: "/dashboard/crashes", country: "DE", browser: "firefox", release: "v1.4.1" },
  { metric: "INP", value: 136, route: "/dashboard/crashes", country: "DE", browser: "firefox", release: "v1.4.1" },
  { metric: "CLS", value: 0.044, route: "/checkout", country: "IN", browser: "safari", release: "v1.4.2" },
  { metric: "TTFB", value: 365, route: "/checkout", country: "IN", browser: "safari", release: "v1.4.2" },
];

export function buildDemoUptimeSummary(projectId: string) {
  const latencies = [38, 42, 41, 46, 39, 44, 52, 47, 43, 40, 39, 45, 48, 41, 37, 42, 44, 49, 43, 40];
  const recentChecks = latencies.map((latencyMs, i) => ({
    id: `chk_demo_${i + 1}`,
    monitorId: i % 3 === 0 ? "mon_demo_api" : i % 3 === 1 ? "mon_demo_edge" : "mon_demo_mcp",
    projectId,
    status: (i === 6 ? "degraded" : "up") as "up" | "degraded" | "down",
    statusCode: 200,
    latencyMs,
    edgeRegion: ["iad", "bom", "fra", "sin"][i % 4],
    errorMessage: null as string | null,
    checkedAt: new Date(Date.now() - (latencies.length - 1 - i) * 300_000).toISOString(),
  }));

  return {
    monitors: [
      {
        id: "mon_demo_edge",
        name: "Global Edge Gateway",
        url: "https://devpulse.ritualdev.in/api/health",
        lastStatus: "up" as const,
        lastStatusCode: 200,
        lastLatencyMs: 41,
        p95LatencyMs: 52,
        uptimePercent: "99.98",
        lastCheckedAt: isoHoursAgo(0.1),
      },
      {
        id: "mon_demo_api",
        name: "Telemetry Ingest Pipeline",
        url: "https://devpulse.ritualdev.in/api/v1/ingest",
        lastStatus: "up" as const,
        lastStatusCode: 200,
        lastLatencyMs: 44,
        p95LatencyMs: 64,
        uptimePercent: "99.94",
        lastCheckedAt: isoHoursAgo(0.1),
      },
      {
        id: "mon_demo_mcp",
        name: "MCP Streamable HTTP Hub",
        url: "https://devpulse.ritualdev.in/api/v1/mcp",
        lastStatus: "up" as const,
        lastStatusCode: 200,
        lastLatencyMs: 39,
        p95LatencyMs: 58,
        uptimePercent: "99.96",
        lastCheckedAt: isoHoursAgo(0.1),
      },
    ],
    recentChecks,
    overallP95Ms: 52,
    overallUptimePercent: "99.96",
  };
}

export function buildDemoErrors() {
  const t1 = isoHoursAgo(1.5);
  const t2 = isoHoursAgo(5.2);
  const t3 = isoHoursAgo(14.0);
  const crumbs1 = JSON.stringify([
    {
      category: "replay",
      level: "navigation",
      message: "Route -> /dashboard/checkout?plan=pro",
      data: { offsetMs: -4200, detail: "App Router transition" },
      timestamp: new Date(Date.parse(t1) - 4200).toISOString(),
    },
    {
      category: "replay",
      level: "click",
      message: "button#apply-promo.btn-primary (Click)",
      data: { offsetMs: -2400, detail: "domNode: <button data-promo='OSS2026'>" },
      timestamp: new Date(Date.parse(t1) - 2400).toISOString(),
    },
    {
      category: "replay",
      level: "network",
      message: "POST /api/v1/billing/quote -> 504 Gateway Timeout (2812ms)",
      data: { offsetMs: -400, detail: "x-edge-pop: FRA" },
      timestamp: new Date(Date.parse(t1) - 400).toISOString(),
    },
    {
      category: "replay",
      level: "error",
      message: "UpstreamTimeoutError: Stripe webhook signature check exceeded 2800ms at edge POP",
      data: { offsetMs: 0, detail: "Unhandled async exception captured" },
      timestamp: t1,
    },
  ]);

  return [
    {
      id: "err_demo_01",
      errorName: "UpstreamTimeoutError",
      message: "Stripe webhook signature check exceeded 2800ms at edge POP",
      stackTrace: [
        "UpstreamTimeoutError: Stripe webhook signature check exceeded 2800ms at edge POP",
        "    at processPaymentQuote (src/app/api/billing/quote/route.ts:48:15)",
        "    at checkoutHandler (src/components/checkout/CheckoutForm.tsx:112:9)",
        "    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)",
      ].join("\n"),
      runtime: "node-edge",
      version: "1.4.2",
      os: "Linux",
      environment: "production",
      status: "unresolved" as const,
      attachmentUrl: null,
      r2ObjectKey: null,
      payloadSizeBytes: 2480,
      storageProvider: "r2",
      reporterEmail: "checkout-canary@ritualdev.in",
      breadcrumbsJson: crumbs1,
      commitSha: "6481e92a1f",
      traceId: "tr_demo_99184a",
      aiGroupKey: "grp_billing_quote_timeout",
      aiGroupTitle: "Billing Quote Upstream Latency Spike (FRA Edge)",
      aiRootCause:
        "Synchronous Stripe price tax lookup waited on cold connection handshake in FRA edge worker.",
      aiFixSuggestion:
        "Reuse pooled keep-alive fetch with 1200ms AbortSignal timeout and serve stale cached FX quote on fallback.",
      aiCodeSnippet:
        "const quote = await fetchWithTimeout(stripeTaxUrl, { timeoutMs: 1200, staleFallback: cachedQuote });",
      isRegression: true,
      affectedUsersCount: 18,
      countryCode: "DE",
      routePath: "/dashboard/checkout",
      estimatedLostRevenueCents: 14900,
      impactScore: 86,
      platform: "web",
      errorCategory: "network",
      deviceModel: "Chrome 131 · Desktop",
      appBuild: "2026.12.07",
      flagKey: "checkout_v3",
      flagVariant: "canary-50",
      githubIssueNumber: 181,
      githubIssueUrl: "https://github.com/RitualDev-Lab/devpulse/issues/181",
      githubPrNumber: null,
      githubPrUrl: null,
      createdAt: t1,
    },
    {
      id: "err_demo_02",
      errorName: "PyPiRateLimitWarning",
      message: "pypistats.org returned HTTP 429 during scheduled hourly mirror refresh",
      stackTrace: [
        "PyPiRateLimitWarning: pypistats.org returned HTTP 429 during scheduled hourly mirror refresh",
        "    at fetchPyPiStats (src/lib/integrations/pypi.ts:57:11)",
        "    at refreshProjectSnapshots (src/lib/sync/snapshot-orchestrator.ts:144:7)",
      ].join("\n"),
      runtime: "cloudflare-worker",
      version: "1.4.2",
      os: "Linux",
      environment: "production",
      status: "resolved" as const,
      attachmentUrl: null,
      r2ObjectKey: null,
      payloadSizeBytes: 1320,
      storageProvider: "turso",
      reporterEmail: null,
      breadcrumbsJson: null,
      commitSha: "6481e92a1f",
      traceId: "tr_demo_77412b",
      aiGroupKey: "grp_pypi_429_backoff",
      aiGroupTitle: "PyPI Upstream Retry-After Backoff Triggered",
      aiRootCause: "Concurrent mirror calls without Retry-After jitter exceeded pypistats burst allowance.",
      aiFixSuggestion: "Respect Retry-After header via createConcurrencyLimiter(4) and retain previous Turso snapshot.",
      aiCodeSnippet: null,
      isRegression: false,
      affectedUsersCount: 3,
      countryCode: "US",
      routePath: "/api/cron/sync",
      estimatedLostRevenueCents: 0,
      impactScore: 28,
      platform: "worker",
      errorCategory: "rate_limit",
      deviceModel: "Edge Isolate",
      appBuild: "2026.12.07",
      flagKey: null,
      flagVariant: null,
      githubIssueNumber: null,
      githubIssueUrl: null,
      githubPrNumber: 183,
      githubPrUrl: "https://github.com/RitualDev-Lab/devpulse/pull/183",
      createdAt: t2,
    },
    {
      id: "err_demo_03",
      errorName: "McpAllowlistDeniedError",
      message: "Agent client 'cursor-agent-v2' blocked invoking unapproved tool 'drop_workspace_tables'",
      stackTrace: [
        "McpAllowlistDeniedError: Agent client 'cursor-agent-v2' blocked invoking unapproved tool",
        "    at enforceMcpPolicy (src/app/api/v1/mcp/route.ts:88:19)",
      ].join("\n"),
      runtime: "mcp-gateway",
      version: "1.4.1",
      os: "Darwin",
      environment: "production",
      status: "ignored" as const,
      attachmentUrl: null,
      r2ObjectKey: null,
      payloadSizeBytes: 980,
      storageProvider: "turso",
      reporterEmail: null,
      breadcrumbsJson: null,
      commitSha: "9d4c218e",
      traceId: "tr_demo_51209c",
      aiGroupKey: "grp_mcp_policy_block",
      aiGroupTitle: "MCP Policy Guardrail Blocked Disallowed Tool",
      aiRootCause: "Zero-trust MCP allowlist intentionally denied destructive tool not listed in project policy.",
      aiFixSuggestion: "Expected security control — review allowlist in /dashboard/mcp if read-only inspection is desired.",
      aiCodeSnippet: null,
      isRegression: false,
      affectedUsersCount: 1,
      countryCode: "IN",
      routePath: "/api/v1/mcp",
      estimatedLostRevenueCents: 0,
      impactScore: 15,
      platform: "ai-agent",
      errorCategory: "security",
      deviceModel: "Cursor MCP Client",
      appBuild: "2026.12.05",
      flagKey: "mcp_strict_policy",
      flagVariant: "enforced",
      githubIssueNumber: null,
      githubIssueUrl: null,
      githubPrNumber: null,
      githubPrUrl: null,
      createdAt: t3,
    },
  ];
}

export function buildDemoReleases() {
  return [
    {
      id: "rel_demo_142",
      version: "1.4.2",
      commitSha: "6481e92a1f",
      commitAuthor: "divyanshujethi",
      commitMessage: "feat(viz): atmospheric 3D WebGL globe, bloom topology & PyPI parity",
      branch: "main",
      source: "github_release",
      totalSessions: 14820,
      sessionSharePct: 68.4,
      crashCount: 4,
      crashFreeRate: 99.97,
      releasedAt: isoHoursAgo(36),
    },
    {
      id: "rel_demo_141",
      version: "1.4.1",
      commitSha: "9d4c218e3b",
      commitAuthor: "Ritual-Dev-Git",
      commitMessage: "fix(ingest): sanitize OTLP trace span attributes & deduplicate breadcrumbs",
      branch: "main",
      source: "github_release",
      totalSessions: 5210,
      sessionSharePct: 24.1,
      crashCount: 9,
      crashFreeRate: 99.83,
      releasedAt: isoHoursAgo(120),
    },
    {
      id: "rel_demo_140",
      version: "1.4.0",
      commitSha: "4f2a881c0e",
      commitAuthor: "divyanshujethi",
      commitMessage: "feat(sbom): live OSV advisory severity scan + OpenSSF Scorecard cache",
      branch: "main",
      source: "github_release",
      totalSessions: 1620,
      sessionSharePct: 7.5,
      crashCount: 6,
      crashFreeRate: 99.63,
      releasedAt: isoHoursAgo(240),
    },
  ];
}
