"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Cpu,
  Globe,
  Layers,
  Package,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import { InteractiveGlobeCard, type GlobeRegionPoint } from "@/components/dashboard/widgets/InteractiveGlobeCard";
import { ForceGraph3DCard } from "@/components/charts/ForceGraph3DCard";
import { EChartCard } from "@/components/charts/EChartCard";
import { Plotly3DCard } from "@/components/charts/Plotly3DCard";
import {
  buildFunnelSankeyOption,
  buildSbomSunburstOption,
  buildTrafficBar2DOption,
  buildTrafficBar3DOption,
} from "@/lib/charts/echarts-builders";
import {
  buildAnomalySurface3DFigure,
  buildWebVitals3DFigure,
} from "@/lib/charts/plotly-builders";
import {
  buildMcpAgent3DGraph,
  buildTopology3DGraph,
} from "@/lib/charts/three-graph";
import type { PublicShowcasePreview } from "@/lib/dashboard/public-preview";

type StackFocusId = "full" | "packages" | "mcp" | "site";
type EChartMode = "bar3d" | "sankey" | "sunburst";
type TopologyMode = "architecture" | "mcp";
type PlotlyMode = "vitals" | "anomaly";

const STACK_PROFILES: Record<
  StackFocusId,
  {
    label: string;
    shortDesc: string;
    activeTabs: string[];
    hiddenTabs: string[];
    demoHref: string;
    ctaLabel: string;
  }
> = {
  full: {
    label: "Full Stack HQ",
    shortDesc: "Repos, 23+ packages, traces, crashes, SEO, MCP & revenue in one workspace.",
    activeTabs: ["Overview", "Git & PRs", "Packages", "Traces", "Logs", "Crashes", "MCP", "Analytics", "Security", "Revenue"],
    hiddenTabs: [],
    demoHref: "/dashboard?demo=1",
    ctaLabel: "Open Full HQ Demo",
  },
  packages: {
    label: "Packages & OSS Only",
    shortDesc: "Publishing to npm, PyPI, Crates, Go or Docker? DevPulse auto-hides unrelated site/MCP tabs.",
    activeTabs: ["Overview", "Packages (23+)", "SBOM & CVEs", "GitHub Releases", "SVG Badges"],
    hiddenTabs: ["SEO Crawl", "MCP Server", "Stripe Billing"],
    demoHref: "/dashboard/packages?demo=1",
    ctaLabel: "Open Packages Demo",
  },
  mcp: {
    label: "MCP / AI Agents Only",
    shortDesc: "Running an MCP server? Track per-tool calls, token spend, p50 latency & allowlist blocks cleanly.",
    activeTabs: ["MCP Gateway", "Tool Traces", "Token Cost", "Allowlist Audit", "Error Stream"],
    hiddenTabs: ["Package Registries", "Google Search Console"],
    demoHref: "/dashboard/mcp?demo=1",
    ctaLabel: "Open MCP Analytics Demo",
  },
  site: {
    label: "Web App & SEO Only",
    shortDesc: "Cookieless <2KB analytics, Core Web Vitals RUM, Search Console queries & Stripe/Dodo MRR.",
    activeTabs: ["Traffic & UTM", "Core Web Vitals", "Crashes & Replay", "SEO & GSC", "Revenue & Flags"],
    hiddenTabs: ["23+ Registries", "Docker / Homebrew"],
    demoHref: "/dashboard/analytics?demo=1",
    ctaLabel: "Open Web Analytics Demo",
  },
};

const SAMPLE_GEO_TRAFFIC: GlobeRegionPoint[] = [
  { code: "US", count: 4820, subtitle: "US East & West · p50 42ms" },
  { code: "IN", count: 3640, subtitle: "Mumbai & Bengaluru · p50 38ms" },
  { code: "DE", count: 2290, subtitle: "Frankfurt EU Edge · p50 31ms" },
  { code: "GB", count: 1640, subtitle: "London Edge · p50 34ms" },
  { code: "JP", count: 1380, subtitle: "Tokyo · p50 44ms" },
  { code: "SG", count: 1120, subtitle: "Singapore APAC · p50 29ms" },
  { code: "BR", count: 780, subtitle: "Sao Paulo · p50 58ms" },
  { code: "CA", count: 740, subtitle: "Toronto · p50 41ms" },
];

const SAMPLE_GEO_ERRORS: GlobeRegionPoint[] = [
  { code: "US", count: 38, subtitle: "2 unhandled timeouts · symbolicated" },
  { code: "DE", count: 19, subtitle: "Rate-limit retry spike" },
  { code: "IN", count: 14, subtitle: "Webhook signature mismatch" },
  { code: "BR", count: 9, subtitle: "Upstream DNS latency" },
  { code: "JP", count: 6, subtitle: "Cold start > 800ms" },
];

const SAMPLE_DAILY_COHORTS = [
  { date: "2026-11-24", web: 1180, appCli: 420 },
  { date: "2026-11-25", web: 1340, appCli: 510 },
  { date: "2026-11-26", web: 1290, appCli: 495 },
  { date: "2026-11-27", web: 1520, appCli: 640 },
  { date: "2026-11-28", web: 1690, appCli: 710 },
  { date: "2026-11-29", web: 1610, appCli: 690 },
  { date: "2026-11-30", web: 1840, appCli: 830 },
  { date: "2026-12-01", web: 1970, appCli: 920 },
  { date: "2026-12-02", web: 2140, appCli: 980 },
  { date: "2026-12-03", web: 2260, appCli: 1090 },
];

const SAMPLE_FUNNEL = [
  { event: "docs_landing_view", users: 2400, conversionFromPrevious: null, conversionFromStart: null },
  { event: "cli_or_sdk_install", users: 1180, conversionFromPrevious: 49.2, conversionFromStart: 49.2 },
  { event: "project_connected", users: 620, conversionFromPrevious: 52.5, conversionFromStart: 25.8 },
  { event: "plan_upgraded", users: 148, conversionFromPrevious: 23.9, conversionFromStart: 6.2 },
];

const SAMPLE_SBOM_ENTRIES = [
  {
    packageName: "@ritualdev-lab/devpulse-js",
    version: "1.0.0",
    ecosystem: "npm",
    license: "MIT",
    spdxCompliant: true,
    advisoryCount: 0,
    scorecardOverall: 8.6,
    sourceRepo: "RitualDev-Lab/devpulse",
    vulnerabilities: [],
  },
  {
    packageName: "@ritualdev-lab/devpulse-cli",
    version: "1.0.0",
    ecosystem: "npm",
    license: "MIT",
    spdxCompliant: true,
    advisoryCount: 0,
    scorecardOverall: 8.5,
    sourceRepo: "RitualDev-Lab/devpulse",
    vulnerabilities: [],
  },
  {
    packageName: "@ritualdev-lab/devpulse-mcp",
    version: "1.0.0",
    ecosystem: "npm",
    license: "MIT",
    spdxCompliant: true,
    advisoryCount: 0,
    scorecardOverall: 8.4,
    sourceRepo: "RitualDev-Lab/devpulse",
    vulnerabilities: [],
  },
  {
    packageName: "legacy-xml-parser",
    version: "0.4.2",
    ecosystem: "npm",
    license: "Apache-2.0",
    spdxCompliant: true,
    advisoryCount: 1,
    scorecardOverall: 6.1,
    sourceRepo: null,
    vulnerabilities: [
      {
        id: "GHSA-demo-001",
        packageName: "legacy-xml-parser",
        ecosystem: "npm",
        version: "0.4.2",
        severity: "MEDIUM" as const,
        summary: "Sample transitive advisory",
        fixedVersion: "0.5.0",
        referenceUrl: "https://osv.dev",
      },
    ],
  },
  {
    packageName: "devpulse-sdk",
    version: "1.0.0",
    ecosystem: "pypi",
    license: "MIT",
    spdxCompliant: true,
    advisoryCount: 0,
    scorecardOverall: 8.4,
    sourceRepo: "RitualDev-Lab/devpulse",
    vulnerabilities: [],
  },
  {
    packageName: "otlp-fast-ingest",
    version: "0.9.1",
    ecosystem: "crates.io",
    license: "MIT",
    spdxCompliant: true,
    advisoryCount: 1,
    scorecardOverall: 7.2,
    sourceRepo: null,
    vulnerabilities: [
      {
        id: "RUSTSEC-demo-002",
        packageName: "otlp-fast-ingest",
        ecosystem: "crates.io",
        version: "0.9.1",
        severity: "HIGH" as const,
        summary: "Sample upgradeable crate alert",
        fixedVersion: "0.9.4",
        referenceUrl: "https://osv.dev",
      },
    ],
  },
  {
    packageName: "edge-agent-runtime",
    version: "1.4.0",
    ecosystem: "docker",
    license: "Apache-2.0",
    spdxCompliant: true,
    advisoryCount: 0,
    scorecardOverall: 8.1,
    sourceRepo: null,
    vulnerabilities: [],
  },
];

const SAMPLE_WEB_VITALS = [
  { key: "/dashboard", count: 142, lcpP75: 1380, inpP75: 82, clsP75: 0.03, ttfbP75: 120 },
  { key: "/docs", count: 118, lcpP75: 1120, inpP75: 56, clsP75: 0.02, ttfbP75: 95 },
  { key: "/ossinsight-alternative", count: 84, lcpP75: 1690, inpP75: 94, clsP75: 0.04, ttfbP75: 140 },
  { key: "/dashboard/traces", count: 64, lcpP75: 2680, inpP75: 215, clsP75: 0.08, ttfbP75: 210 },
  { key: "/report/ritual-core", count: 38, lcpP75: 4180, inpP75: 340, clsP75: 0.19, ttfbP75: 320 },
];

const SAMPLE_ANOMALIES = [
  {
    key: "anom_crashes",
    kind: "errors" as const,
    label: "Crash Burst (/api/webhook)",
    direction: "increase" as const,
    currentDate: "2026-12-03",
    currentValue: 48,
    baselineMean: 11.2,
    baselineStdDev: 10.8,
    zScore: 3.4,
    severity: "critical" as const,
  },
  {
    key: "anom_traffic",
    kind: "traffic" as const,
    label: "Docs Referral Surge",
    direction: "increase" as const,
    currentDate: "2026-12-03",
    currentValue: 2260,
    baselineMean: 1320,
    baselineStdDev: 408.7,
    zScore: 2.3,
    severity: "warning" as const,
  },
  {
    key: "anom_downloads",
    kind: "downloads" as const,
    label: "npm CLI Installs",
    direction: "increase" as const,
    currentDate: "2026-12-03",
    currentValue: 920,
    baselineMean: 480,
    baselineStdDev: 209.5,
    zScore: 2.1,
    severity: "warning" as const,
  },
];

const SAMPLE_TOPOLOGY_SNAPSHOT: import("@/lib/idp/topology").ServiceTopologySnapshot = {
  service: {
    kind: "Component",
    name: "devpulse-edge-ingest",
    description: "DevPulse Edge Telemetry Gateway",
    owner: "RitualDev-Lab",
    lifecycle: "production",
    system: "devpulse",
    type: "service",
    annotations: {},
    dependsOn: ["turso-libsql", "cloudflare-r2"],
    providesApis: ["otlp-v1", "badges-svg"],
  },
  codeowners: [{ pattern: "src/**", owners: ["@ritualdev-lab/core"] }],
  dora: {
    deployFrequencyPerWeek: 7.0,
    deployFrequencyTier: "Elite",
    leadTimeHours: 0.3,
    leadTimeTier: "Elite",
    changeFailureRatePct: 2.1,
    changeFailureTier: "Elite",
    mttrMinutes: 14,
    mttrTier: "Elite",
    overallTier: "Elite",
    windowDays: 30,
    sampleSize: 28,
  },
  defense: {
    totalBlocked24h: 142,
    engines: [
      { id: "def_ssrf", name: "SSRF DNS Guard", status: "enforced", blocked24h: 34, ruleVersion: "2.4" },
      { id: "def_scrub", name: "PII Scrubber (ingest-scrub)", status: "enforced", blocked24h: 108, ruleVersion: "3.1" },
    ],
  },
  nodes: [
    { id: "svc_ingest", kind: "service", label: "Edge Ingest Gateway", owner: "Core Platform" },
    { id: "def_scrub", kind: "defense_engine", label: "PII Scrubber (ingest-scrub)" },
    { id: "def_ssrf", kind: "defense_engine", label: "SSRF DNS Guard" },
    { id: "dep_turso", kind: "dependency", label: "Turso libSQL / DB-per-Tenant", owner: "Storage" },
    { id: "dep_r2", kind: "dependency", label: "Cloudflare R2 / BYOS S3", owner: "Storage" },
    { id: "api_otlp", kind: "api", label: "OTLP / Sentry v11 / Loki" },
    { id: "api_badges", kind: "api", label: "Edge SVG Badges & MCP" },
  ],
  edges: [
    { from: "svc_ingest", to: "api_otlp", relation: "providesApi" },
    { from: "svc_ingest", to: "dep_turso", relation: "dependsOn" },
    { from: "svc_ingest", to: "dep_r2", relation: "dependsOn" },
    { from: "dep_turso", to: "api_badges", relation: "providesApi" },
    { from: "svc_ingest", to: "def_scrub", relation: "protectedBy" },
    { from: "svc_ingest", to: "def_ssrf", relation: "protectedBy" },
  ],
};

const SAMPLE_MCP_TOOLS = [
  { toolName: "devpulse_summary", calls: 640, denied: 0, errors: 4, errorRatePercent: 0.6, avgDurationMs: 52, p50DurationMs: 48, p95DurationMs: 112, estimatedTokens: 92000, estimatedCostUsd: 0.142, attributedRevenueUsd: 42 },
  { toolName: "devpulse_crashes", calls: 410, denied: 0, errors: 12, errorRatePercent: 2.9, avgDurationMs: 81, p50DurationMs: 74, p95DurationMs: 185, estimatedTokens: 134000, estimatedCostUsd: 0.215, attributedRevenueUsd: 28 },
  { toolName: "devpulse_traces", calls: 295, denied: 0, errors: 5, errorRatePercent: 1.7, avgDurationMs: 104, p50DurationMs: 92, p95DurationMs: 240, estimatedTokens: 168000, estimatedCostUsd: 0.289, attributedRevenueUsd: 19 },
  { toolName: "devpulse_releases", calls: 185, denied: 0, errors: 0, errorRatePercent: 0, avgDurationMs: 40, p50DurationMs: 36, p95DurationMs: 78, estimatedTokens: 34000, estimatedCostUsd: 0.052, attributedRevenueUsd: 11 },
  { toolName: "devpulse_admin_drop", calls: 14, denied: 14, errors: 0, errorRatePercent: 100, avgDurationMs: 4, p50DurationMs: 4, p95DurationMs: 9, estimatedTokens: 1200, estimatedCostUsd: 0.001, attributedRevenueUsd: 0 },
];

export function HomeTelemetryShowcase({ preview }: { preview: PublicShowcasePreview }) {
  const [stackFocus, setStackFocus] = useState<StackFocusId>("full");
  const [globeMode, setGlobeMode] = useState<"traffic" | "errors">("traffic");
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [topologyMode, setTopologyMode] = useState<TopologyMode>("architecture");
  const [echartMode, setEchartMode] = useState<EChartMode>("bar3d");
  const [plotlyMode, setPlotlyMode] = useState<PlotlyMode>("vitals");
  const [showcase3D, setShowcase3D] = useState(true);

  const activeProfile = STACK_PROFILES[stackFocus];
  const globePoints = useMemo(
    () => (globeMode === "traffic" ? SAMPLE_GEO_TRAFFIC : SAMPLE_GEO_ERRORS),
    [globeMode]
  );

  const handleSelectStack = (next: StackFocusId) => {
    setStackFocus(next);
    if (next === "packages") {
      setEchartMode("sunburst");
      setTopologyMode("architecture");
    } else if (next === "mcp") {
      setTopologyMode("mcp");
      setEchartMode("bar3d");
    } else if (next === "site") {
      setEchartMode("sankey");
      setPlotlyMode("vitals");
    } else {
      setEchartMode("bar3d");
      setTopologyMode("architecture");
    }
  };

  return (
    <section
      id="showcase"
      className="max-w-7xl w-full mx-auto px-4 sm:px-6 pb-20 relative z-10 min-w-0 space-y-8"
    >
      <div className="p-1 rounded-3xl bg-gradient-to-b from-indigo-500/35 via-cyan-500/15 to-zinc-900/80 shadow-2xl overflow-hidden">
        <div className="rounded-[22px] bg-zinc-950 p-5 sm:p-8 space-y-6">
          {/* Top Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
            <div className="flex items-center gap-2.5">
              <div className="w-3 h-3 rounded-full bg-red-500/80" />
              <div className="w-3 h-3 rounded-full bg-yellow-500/80" />
              <div className="w-3 h-3 rounded-full bg-emerald-500/80" />
              <span className="ml-2 font-mono text-xs text-zinc-400">
                Interactive 3D &amp; 2D Visualization Engine
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-preview-mode={preview.mode}
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                  preview.mode === "live_demo"
                    ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                    : "bg-amber-500/10 text-amber-300 border-amber-500/20"
                }`}
              >
                {preview.mode === "live_demo" ? "● " : ""}
                {preview.badgeLabel}
              </span>
              <span className="text-xs font-semibold text-zinc-400">
                {preview.workspaceName} ({preview.repoSlug})
              </span>
            </div>
          </div>

          {/* Live Telemetry Snapshot Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-4 rounded-2xl bg-zinc-900/75 border border-zinc-800 space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                GitHub Stars
              </span>
              <div className="text-2xl font-extrabold text-white tabular-nums">
                {preview.stars.toLocaleString("en-US")}
              </div>
              <p className="text-[11px] text-zinc-400 tabular-nums">
                {preview.forks.toLocaleString("en-US")} forks &bull; {preview.openIssues.toLocaleString("en-US")} open issues
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-zinc-900/75 border border-zinc-800 space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                Registry Downloads
              </span>
              <div className="text-2xl font-extrabold text-cyan-300 tabular-nums">
                {preview.monthlyDownloads.toLocaleString("en-US")}
              </div>
              <p className="text-[11px] text-zinc-400 tabular-nums">
                {preview.npmMonthly.toLocaleString("en-US")} npm &bull; {preview.pypiMonthly.toLocaleString("en-US")} PyPI
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-zinc-900/75 border border-zinc-800 space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                Cookieless Events
              </span>
              <div className="text-2xl font-extrabold text-indigo-300 tabular-nums">
                {preview.pageviewsCount.toLocaleString("en-US")}
              </div>
              <p className="text-[11px] text-zinc-400">&lt;2 KB tracker &bull; rotating visitor hash</p>
            </div>

            <div className="p-4 rounded-2xl bg-zinc-900/75 border border-emerald-500/30 space-y-1">
              <span className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider">
                Stripe + Dodo MRR
              </span>
              <div className="text-2xl font-extrabold text-emerald-300 tabular-nums">
                ${preview.mrrDollars.toLocaleString("en-US")}
              </div>
              <p className="text-[11px] text-zinc-400 tabular-nums">
                {preview.activeSubscribers.toLocaleString("en-US")} active subs &bull; ${preview.revenue30dDollars.toLocaleString("en-US")} 30d
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-zinc-900/75 border border-rose-500/20 space-y-1 col-span-2 lg:col-span-1">
              <span className="text-[11px] font-semibold text-rose-300 uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                Latest Exception
              </span>
              <div className="text-xs font-semibold text-zinc-100 truncate" title={preview.recentCrashTitle}>
                {preview.recentCrashTitle}
              </div>
              <p className="text-[11px] text-zinc-400 truncate">{preview.recentCrashSubtext}</p>
            </div>
          </div>

          {/* Adaptive Stack Switcher */}
          <div className="p-4 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Adaptive Workspace Focus — Zero Unused Tabs</span>
                </div>
                <p className="text-xs text-zinc-400 mt-0.5">{activeProfile.shortDesc}</p>
              </div>
              <Link
                href={activeProfile.demoHref}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-xs font-semibold text-indigo-200 transition"
              >
                <span>{activeProfile.ctaLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="flex flex-wrap gap-2">
              {(Object.keys(STACK_PROFILES) as StackFocusId[]).map((key) => {
                const active = stackFocus === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleSelectStack(key)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                      active
                        ? "bg-indigo-600 text-white border-indigo-400 shadow-lg shadow-indigo-600/20"
                        : "bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700"
                    }`}
                  >
                    {STACK_PROFILES[key].label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-zinc-400 font-semibold">Shown in sidebar:</span>
              {activeProfile.activeTabs.map((tab) => (
                <span
                  key={tab}
                  className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 font-mono"
                >
                  {tab}
                </span>
              ))}
              {activeProfile.hiddenTabs.length > 0 && (
                <>
                  <span className="text-zinc-400 font-semibold ml-1">Auto-hidden:</span>
                  {activeProfile.hiddenTabs.map((tab) => (
                    <span
                      key={tab}
                      className="px-2 py-0.5 rounded-md bg-zinc-950 text-zinc-400 border border-zinc-800 line-through font-mono"
                    >
                      {tab}
                    </span>
                  ))}
                </>
              )}
            </div>
          </div>

          {/* 4-Engine Visualization Showcase Grid */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-zinc-300 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-cyan-400" />
                <span>
                  Interactive Visual Engines (deck.gl, Three.js R3F, Apache ECharts GL &amp; Plotly 3D)
                </span>
              </span>
              <div className="flex items-center gap-2.5">
                <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setShowcase3D(true)}
                    className={`px-2 py-0.5 rounded-md font-semibold ${
                      showcase3D ? "bg-indigo-600 text-white" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    3D WebGL
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowcase3D(false)}
                    className={`px-2 py-0.5 rounded-md font-semibold ${
                      !showcase3D ? "bg-cyan-400 text-zinc-950" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    2D Fast
                  </button>
                </div>
                <span className="text-[11px] text-zinc-400 font-mono hidden sm:inline">
                  Drag, rotate &amp; switch modes &bull; Auto 2D fallback
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              {/* 1. deck.gl Global Telemetry Globe */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-cyan-400" />
                    Global Edge Traffic &amp; Crash Arcs
                  </span>
                  <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setGlobeMode("traffic")}
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        globeMode === "traffic" ? "bg-cyan-400 text-zinc-950" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      Traffic
                    </button>
                    <button
                      type="button"
                      onClick={() => setGlobeMode("errors")}
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        globeMode === "errors" ? "bg-amber-400 text-zinc-950" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      Crashes
                    </button>
                  </div>
                </div>
                <InteractiveGlobeCard
                  points={globePoints}
                  mode={globeMode}
                  selectedCountry={selectedCountry}
                  onSelectCountry={setSelectedCountry}
                  vizModeOverride={showcase3D ? "rich" : "minimal"}
                  title={
                    globeMode === "traffic"
                      ? "Global Edge Visitor & Registry Arcs"
                      : "Regional Exception & Latency Hotspots"
                  }
                  subtitle={
                    globeMode === "traffic"
                      ? "Illustrative edge distribution across primary cloud POPs"
                      : "Simulated regional exception rate & upstream latency spikes"
                  }
                />
              </div>

              {/* 2. Three.js / R3F 3D Topology & MCP Graph */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-indigo-400" />
                    3D Dependency &amp; MCP Tool Constellation
                  </span>
                  <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setTopologyMode("architecture")}
                      className={`px-2 py-0.5 rounded-md font-medium ${
                        topologyMode === "architecture" ? "bg-indigo-600 text-white" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      Pipeline Graph
                    </button>
                    <button
                      type="button"
                      onClick={() => setTopologyMode("mcp")}
                      className={`px-2 py-0.5 rounded-md font-medium ${
                        topologyMode === "mcp" ? "bg-indigo-600 text-white" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      MCP Agent Tools
                    </button>
                  </div>
                </div>
                <ForceGraph3DCard
                  vizModeOverride={showcase3D ? "rich" : "minimal"}
                  title={
                    topologyMode === "architecture"
                      ? "Service, Storage & Security Guard Topology"
                      : "MCP Agent Gateway & Allowlist Constellation"
                  }
                  subtitle={
                    topologyMode === "architecture"
                      ? "Inspect how Edge Ingest, PII Scrubbing, Turso/R2 and OpenFGA connect"
                      : "Green = allowed tools, Red = blocked by MCP allowlist policy"
                  }
                  buildDataset={(palette) =>
                    topologyMode === "architecture"
                      ? buildTopology3DGraph(SAMPLE_TOPOLOGY_SNAPSHOT, palette)
                      : buildMcpAgent3DGraph(
                          "devpulse-mcp",
                          SAMPLE_MCP_TOOLS,
                          ["devpulse_summary", "devpulse_crashes", "devpulse_traces", "devpulse_releases"],
                          "allowlist",
                          palette
                        )
                  }
                />
              </div>

              {/* 3. Apache ECharts + ECharts GL Multi-Chart */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-emerald-400" />
                    Apache ECharts + ECharts GL Suite
                  </span>
                  <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setEchartMode("bar3d")}
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        echartMode === "bar3d" ? "bg-emerald-400 text-zinc-950" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      3D Velocity
                    </button>
                    <button
                      type="button"
                      onClick={() => setEchartMode("sankey")}
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        echartMode === "sankey" ? "bg-emerald-400 text-zinc-950" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      Sankey Funnel
                    </button>
                    <button
                      type="button"
                      onClick={() => setEchartMode("sunburst")}
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        echartMode === "sunburst" ? "bg-emerald-400 text-zinc-950" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      SBOM Sunburst
                    </button>
                  </div>
                </div>
                <EChartCard
                  title={
                    echartMode === "bar3d"
                      ? "Daily Web vs CLI / App Hit Velocity (3D)"
                      : echartMode === "sankey"
                        ? "Docs -> SDK Install -> Upgrade Sankey Flow"
                        : "Multi-Registry SBOM & OSV Vulnerability Sunburst"
                  }
                  subtitle={
                    echartMode === "bar3d"
                      ? "Sample daily distribution comparing cookieless Web hits vs SDK/CLI telemetry"
                      : echartMode === "sankey"
                        ? "Session-sequenced step progression and drop-off analysis"
                        : "Packages grouped by npm, PyPI, Crates.io & Docker with live OSV CVE rings"
                  }
                  badge={echartMode === "bar3d" ? (showcase3D ? "ECharts GL" : "ECharts 2D") : "ECharts 6"}
                  requiresGl={echartMode === "bar3d"}
                  vizModeOverride={showcase3D ? "rich" : "minimal"}
                  height={295}
                  fallbackOption={
                    echartMode === "bar3d"
                      ? (palette) => buildTrafficBar2DOption(SAMPLE_DAILY_COHORTS, palette)
                      : undefined
                  }
                  buildOption={(palette) => {
                    if (echartMode === "sankey") {
                      return buildFunnelSankeyOption(SAMPLE_FUNNEL, palette);
                    }
                    if (echartMode === "sunburst") {
                      return buildSbomSunburstOption(SAMPLE_SBOM_ENTRIES, palette);
                    }
                    return buildTrafficBar3DOption(SAMPLE_DAILY_COHORTS, palette);
                  }}
                />
              </div>

              {/* 4. Plotly 3D Statistical Clusters & Anomaly Surface */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-amber-400" />
                    Plotly 3D Statistical Intelligence
                  </span>
                  <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPlotlyMode("vitals")}
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        plotlyMode === "vitals" ? "bg-amber-400 text-zinc-950" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      Web Vitals 3D
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlotlyMode("anomaly")}
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        plotlyMode === "anomaly" ? "bg-amber-400 text-zinc-950" : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      Z-Score Surface
                    </button>
                  </div>
                </div>
                <Plotly3DCard
                  title={
                    plotlyMode === "vitals"
                      ? "Core Web Vitals 3D Cluster (LCP × INP × CLS)"
                      : "Cross-Signal 28-Day Z-Score Anomaly Surface"
                  }
                  subtitle={
                    plotlyMode === "vitals"
                      ? "Plots route performance against Google's Good threshold wireframe box"
                      : "Detects abnormal bursts across crashes, traffic, and package downloads"
                  }
                  badge={showcase3D ? "Plotly GL3D" : "2D Matrix"}
                  vizModeOverride={showcase3D ? "rich" : "minimal"}
                  height={295}
                  buildFigure={(palette) =>
                    plotlyMode === "vitals"
                      ? buildWebVitals3DFigure(SAMPLE_WEB_VITALS, "Route", palette)
                      : buildAnomalySurface3DFigure(SAMPLE_ANOMALIES, palette)
                  }
                />
              </div>
            </div>
          </div>

          {/* Visual Data Flow Pipeline Strip */}
          <div className="pt-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-3">
              How Every Signal Moves Through DevPulse (End-to-End Architecture)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              {[
                {
                  step: "01",
                  title: "Capture Everywhere",
                  detail: "<2KB cookieless /tracker.js, 12 language SDKs, Sentry v11, OTLP, Loki & MCP stdio/SSE.",
                  accent: "text-cyan-300 border-cyan-500/25",
                  icon: Terminal,
                },
                {
                  step: "02",
                  title: "Edge Scrub & Isolate",
                  detail: "Regex + entropy PII scrubber, DNS-pinning SSRF guard, Turnstile & strict tenant boundary.",
                  accent: "text-indigo-300 border-indigo-500/25",
                  icon: ShieldCheck,
                },
                {
                  step: "03",
                  title: "Edge DB + R2 / BYOS",
                  detail: "Turso libSQL time-series + Cloudflare R2 source maps & replays (or bring your own S3).",
                  accent: "text-emerald-300 border-emerald-500/25",
                  icon: Layers,
                },
                {
                  step: "04",
                  title: "Visuals, Alerts & Badges",
                  detail: "WebGL 3D dashboards, Discord/Slack/PagerDuty pings, AI fix PRs & edge SVG badges.",
                  accent: "text-amber-300 border-amber-500/25",
                  icon: Activity,
                },
              ].map((stage) => {
                const Icon = stage.icon;
                return (
                  <div
                    key={stage.step}
                    className={`p-4 rounded-2xl bg-zinc-900/70 border ${stage.accent} space-y-1.5`}
                  >
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="inline-flex items-center gap-1.5 text-white">
                        <Icon className="w-3.5 h-3.5" />
                        {stage.title}
                      </span>
                      <span className="font-mono text-[10px] opacity-75">{stage.step}</span>
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">{stage.detail}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
