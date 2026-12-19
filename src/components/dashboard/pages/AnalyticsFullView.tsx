"use client";

import React, { useState } from "react";
import { BarChart3, Users, Globe, Laptop, ChevronDown, ChevronUp } from "lucide-react";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type { LoadedWorkspaceReady } from "@/lib/dashboard/load-workspace";
import { WorkspaceShell } from "../WorkspaceShell";
import { useWorkspaceData } from "../WorkspaceCacheContext";
import { WebAnalyticsCard } from "../widgets/WebAnalyticsCard";
import { InteractiveGlobeCard } from "../widgets/InteractiveGlobeCard";
import { LanguageSdkTabs } from "../LanguageSdkTabs";
import { ExternalAnalyticsHub } from "../ExternalAnalyticsHub";
import { EngagementAnalyticsPanel } from "../EngagementAnalyticsPanel";
import { UnifiedBreakdownPanel } from "../UnifiedBreakdownPanel";
import { RumWebVitalsPanel } from "../widgets/RumWebVitalsPanel";
import { NlExplorerPanel } from "../widgets/NlExplorerPanel";
import { SeoAuditCard } from "../widgets/SeoAuditCard";
import { SearchConsoleCard } from "../widgets/SearchConsoleCard";
import { IntelligenceAnomaliesCard } from "../widgets/IntelligenceAnomaliesCard";
import { ChartTableToggle } from "../widgets/ChartTableToggle";
import { SearchRevenueAttributionPanel } from "../SearchRevenueAttributionPanel";
import { formatMetricNumber } from "@/lib/charts/formatters";

export function AnalyticsFullView({ workspace }: { workspace: LoadedWorkspaceReady }) {
  const { projects, customDomain, storageTier, isDemo } = workspace;
  const initialData = useWorkspaceData(workspace.initialData);
  const project = initialData.project;
  const summary = initialData.analyticsSummary;
  const [showAdvancedTools, setShowAdvancedTools] = useState(false);
  const dailySeries = summary?.dailySeries || [];
  const cohortSeries =
    summary?.dailyCohorts && summary.dailyCohorts.length > 0
      ? summary.dailyCohorts
      : dailySeries.map((d) => ({ date: d.date, web: d.hits, appCli: 0, total: d.hits }));

  return (
    <WorkspaceShell
      currentProject={{ ...project, telemetryApiKey: project.telemetryApiKey }}
      projects={projects}
      storageTier={storageTier}
      customDomain={customDomain}
      isDemo={isDemo}
    >
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <BarChart3 className="w-6 h-6 text-cyan-400" />
            <span>Daily Users &amp; App/Web Telemetry</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Track daily active sessions, web pageviews, desktop/CLI launches, custom events, OS, and geography.
          </p>
        </div>

        <IntelligenceAnomaliesCard projectId={project.id} isDemo={isDemo} />

        {/* DAU / WAU / MAU + Platform Cohort KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="p-4 rounded-2xl bg-zinc-900/90 border border-zinc-800">
            <div className="text-xs text-zinc-400 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-emerald-400" /> DAU (Today)
            </div>
            <div className="text-2xl font-bold text-white mt-1">
              {summary?.dau == null ? "No data" : summary.dau.toLocaleString()}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-zinc-900/90 border border-zinc-800">
            <div className="text-xs text-zinc-400 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-cyan-400" /> WAU (7-Day)
            </div>
            <div className="text-2xl font-bold text-white mt-1">
              {summary?.wau == null ? "No data" : summary.wau.toLocaleString()}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-zinc-900/90 border border-zinc-800">
            <div className="text-xs text-zinc-400 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-indigo-400" /> MAU (30-Day)
            </div>
            <div className="text-2xl font-bold text-white mt-1">
              {summary?.mau == null ? "No data" : summary.mau.toLocaleString()}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-zinc-900/90 border border-zinc-800">
            <div className="text-xs text-zinc-400 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-indigo-400" /> Web Traffic
            </div>
            <div className="text-2xl font-bold text-white mt-1">
              {(summary?.sources?.web || 0).toLocaleString()}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-zinc-900/90 border border-zinc-800">
            <div className="text-xs text-zinc-400 flex items-center gap-1.5">
              <Laptop className="w-3.5 h-3.5 text-purple-400" /> App / CLI Events
            </div>
            <div className="text-2xl font-bold text-white mt-1">
              {(summary?.sources?.app || 0).toLocaleString()}
            </div>
          </div>
        </div>

        {/* Full-Width Daily Web vs Desktop/CLI Active Users Chart */}
        <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">Daily Web vs. Desktop / CLI Active Users (30-Day)</h2>
              <p className="text-xs text-zinc-400">
                Total events: {(summary?.totalPageviews || 0).toLocaleString()} &bull; Mobile share:{" "}
                {summary && summary.totalPageviews > 0
                  ? `${Math.round(((summary.devices?.mobile || 0) / summary.totalPageviews) * 100)}%`
                  : "0%"}
              </p>
            </div>
          </div>
          <ChartTableToggle
            sourceLabel={isDemo ? "Demo Telemetry Snapshot" : "First-Party Beacons"}
            windowLabel="Last 30 Days (UTC)"
            columns={[
              { key: "date", label: "Date" },
              { key: "web", label: "Web Active" },
              { key: "appCli", label: "Desktop / CLI" },
              { key: "total", label: "Total" },
            ]}
            rows={cohortSeries as unknown as Array<Record<string, unknown>>}
          >
            <div className="h-56 min-w-0">
              {cohortSeries.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height: 224 }}>
                  <AreaChart data={cohortSeries}>
                    <XAxis dataKey="date" tick={{ fill: "var(--chart-axis)", fontSize: 10 }} />
                    <YAxis
                      tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                      width={36}
                      tickFormatter={(v: number | undefined) => formatMetricNumber(v)}
                    />
                    <Tooltip
                      formatter={(val: unknown) => formatMetricNumber(val as number | undefined)}
                      contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", borderRadius: "8px", fontSize: "12px" }}
                    />
                    <Area type="monotone" dataKey="web" name="Web Active" stroke="var(--chart-1)" fill="#06b6d425" strokeWidth={2} />
                    <Area type="monotone" dataKey="appCli" name="Desktop / CLI" stroke="var(--chart-4)" fill="#a855f725" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full rounded-xl bg-zinc-950/60 border border-zinc-800/70 flex items-center justify-center text-xs text-zinc-500">
                  Send a pageview or app event using Test Ping or trackMetric below to populate daily user charts.
                </div>
              )}
            </div>
          </ChartTableToggle>
        </div>

        {/* Interactive Traffic Globe + Platform & Device Split Donut */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-8">
            <InteractiveGlobeCard
              title="Global Audience Traffic Globe"
              subtitle="Live edge country distribution for web pageviews & SDK sessions"
              mode="traffic"
              points={(summary?.topCountries || []).map((c) => ({
                code: c.country,
                count: c.count,
              }))}
              emptyMessage="Send traffic via the Native <script> tag or SDK to see live visitor countries on the globe."
            />
          </div>

          <div className="xl:col-span-4 p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 flex flex-col justify-between space-y-3">
            <div>
              <h2 className="text-sm font-bold text-white">Device &amp; Platform Split</h2>
              <p className="text-xs text-zinc-400">Desktop vs Mobile &amp; Web vs App ratios</p>
            </div>
            {(() => {
              const desktop = summary?.devices?.desktop || 0;
              const mobile = summary?.devices?.mobile || 0;
              const deviceTotal = desktop + mobile;
              const pieData =
                deviceTotal > 0
                  ? [
                      { name: "Desktop", value: desktop, color: "#22d3ee" },
                      { name: "Mobile", value: mobile, color: "#a855f7" },
                    ]
                  : [];
              return (
                <div className="space-y-3">
                  <div className="h-44 min-w-0">
                    {pieData.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 260, height: 176 }}>
                        <PieChart>
                          <Pie
                            data={pieData}
                            dataKey="value"
                            nameKey="name"
                            innerRadius={44}
                            outerRadius={68}
                            paddingAngle={4}
                            stroke="none"
                          >
                            {pieData.map((entry) => (
                              <Cell key={entry.name} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", borderRadius: "8px", fontSize: "12px" }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full rounded-xl bg-zinc-950/60 border border-zinc-800/70 flex items-center justify-center text-xs text-zinc-500">
                        Waiting for device telemetry
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800">
                      <span className="text-zinc-400 block text-[10px]">DESKTOP</span>
                      <span className="text-cyan-300 font-bold text-sm">{desktop.toLocaleString()}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800">
                      <span className="text-zinc-400 block text-[10px]">MOBILE</span>
                      <span className="text-purple-300 font-bold text-sm">{mobile.toLocaleString()}</span>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        {/* Graphical Top Pages & Top Custom Events Bar Charts */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">Top Pages (Hits)</h3>
            {(summary?.topPages || []).length === 0 ? (
              <p className="text-xs text-zinc-500">No web pageviews recorded yet.</p>
            ) : (
              <div className="h-52 min-w-0">
                <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 380, height: 208 }}>
                  <BarChart
                    layout="vertical"
                    data={(summary?.topPages || []).slice(0, 6).map((p) => ({
                      label: p.path.length > 26 ? `${p.path.slice(0, 24)}…` : p.path,
                      count: p.count,
                    }))}
                    margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                  >
                    <XAxis type="number" tick={{ fill: "#71717a", fontSize: 10 }} />
                    <YAxis type="category" dataKey="label" width={115} tick={{ fill: "#d4d4d8", fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", borderRadius: "8px", fontSize: "12px" }}
                    />
                    <Bar dataKey="count" name="Pageviews" fill="#22d3ee" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
          <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">Top Custom Events</h3>
            {(summary?.topCustomEvents || []).length === 0 ? (
              <p className="text-xs text-zinc-500">No custom events recorded yet.</p>
            ) : (
              <div className="h-52 min-w-0">
                <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 380, height: 208 }}>
                  <BarChart
                    layout="vertical"
                    data={(summary?.topCustomEvents || []).slice(0, 6).map((ev) => ({
                      label: ev.event.length > 26 ? `${ev.event.slice(0, 24)}…` : ev.event,
                      count: ev.count,
                    }))}
                    margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                  >
                    <XAxis type="number" tick={{ fill: "#71717a", fontSize: 10 }} />
                    <YAxis type="category" dataKey="label" width={115} tick={{ fill: "#d4d4d8", fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", borderRadius: "8px", fontSize: "12px" }}
                    />
                    <Bar dataKey="count" name="Events" fill="#a855f7" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>

        <WebAnalyticsCard summary={summary || null} projectSlug={project.slug} />
        <RumWebVitalsPanel summary={summary?.webVitals || null} />
        <SearchRevenueAttributionPanel projectId={project.id} isDemo={isDemo} />
        <NlExplorerPanel projectId={project.id} isDemo={isDemo} />

        {(initialData.customMetrics || []).length > 0 && (
          <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
            <h2 className="text-sm font-bold text-white">
              Custom Application Metrics (<code className="text-cyan-300">trackMetric</code>)
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(initialData.customMetrics || []).map((m) => (
                <div key={m.metricName} className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800">
                  <div className="text-xs font-mono text-cyan-300 truncate">{m.metricName}</div>
                  <div className="text-2xl font-bold text-white mt-1">{m.latestValue}</div>
                  <div className="text-[10px] text-zinc-500 mt-0.5">{m.samples} sample(s)</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Collapsible Secondary Web Audit, Search Console & Multi-Language SDK Tools */}
        <div className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-4 space-y-4">
          <button
            type="button"
            onClick={() => setShowAdvancedTools((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-left text-xs font-semibold text-zinc-200 hover:text-white transition"
          >
            <span>
              Web SEO Audit, Google Search Console, Engagement &amp; External Analyzers
            </span>
            <span className="inline-flex items-center gap-1 text-cyan-300 font-mono text-[11px]">
              {showAdvancedTools ? (
                <>
                  <span>Hide extra tools</span>
                  <ChevronUp className="w-4 h-4" />
                </>
              ) : (
                <>
                  <span>Expand tools</span>
                  <ChevronDown className="w-4 h-4" />
                </>
              )}
            </span>
          </button>

          {showAdvancedTools && (
            <div className="space-y-5 pt-2 border-t border-zinc-800/80">
              <SeoAuditCard projectId={project.id} isDemo={isDemo} />
              <SearchConsoleCard projectId={project.id} isDemo={isDemo} />
              <EngagementAnalyticsPanel projectId={project.id} isDemo={isDemo} />
              <UnifiedBreakdownPanel projectId={project.id} view="downloads" isDemo={isDemo} />
              <ExternalAnalyticsHub
                projectId={project.id}
                projectSlug={project.slug}
                publicWriteKey={project.publicWriteKey}
                telemetryApiKey={project.telemetryApiKey}
                isDemo={isDemo}
              />
              <LanguageSdkTabs
                apiKey={project.telemetryApiKey}
                projectSlug={project.slug}
                isDemo={isDemo}
              />
            </div>
          )}
        </div>
      </div>
    </WorkspaceShell>
  );
}
