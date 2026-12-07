"use client";

import React, { useState } from "react";
import { HeartPulse, ExternalLink, Gauge } from "lucide-react";
import {
  AreaChart,
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type { LoadedWorkspaceReady } from "@/lib/dashboard/load-workspace";
import { WorkspaceShell } from "../WorkspaceShell";
import { UptimeMonitorsCard } from "../widgets/UptimeMonitorsCard";
import { SlaCompliancePanel } from "../widgets/SlaCompliancePanel";
import { SyntheticsPanel } from "../widgets/SyntheticsPanel";
import { CronHeartbeatsPanel } from "../widgets/CronHeartbeatsPanel";
import { MaintenanceWindowsPanel } from "../widgets/MaintenanceWindowsPanel";

export function UptimeFullView({ workspace }: { workspace: LoadedWorkspaceReady }) {
  const { initialData, projects, customDomain, storageTier, user, isDemo } = workspace;
  const project = initialData.project;
  const summary = initialData.uptimeSummary;
  const monitors = summary?.monitors || [];
  const allChecks = summary?.recentChecks || [];

  const [selectedMonitorId, setSelectedMonitorId] = useState<string>(
    monitors[0]?.id || "all"
  );

  const activeMonitor = monitors.find((m) => m.id === selectedMonitorId);
  const filteredChecks =
    selectedMonitorId === "all"
      ? allChecks
      : allChecks.filter((c) => c.monitorId === selectedMonitorId);

  const regionalLatencyData = Array.from(
    filteredChecks.reduce((groups, check) => {
      const region = check.edgeRegion || "global-edge";
      const values = groups.get(region) || [];
      values.push(check.latencyMs);
      groups.set(region, values);
      return groups;
    }, new Map<string, number[]>()).entries()
  )
    .map(([region, values]) => {
      const sorted = [...values].sort((a, b) => a - b);
      const quantile = (pct: number) => sorted[Math.min(sorted.length - 1, Math.ceil((pct / 100) * sorted.length) - 1)];
      return { region, p50: quantile(50), p95: quantile(95), samples: sorted.length };
    })
    .sort((a, b) => b.p95 - a.p95);

  const chartData = filteredChecks.slice(-40).map((c) => ({
    time: c.checkedAt
      ? new Date(c.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "",
    latencyMs: c.latencyMs,
    statusCode: c.statusCode || 0,
  }));

  return (
    <WorkspaceShell
      currentProject={{ ...project, telemetryApiKey: project.telemetryApiKey }}
      projects={projects}
      storageTier={storageTier}
      customDomain={customDomain}
      isDemo={isDemo}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
              <HeartPulse className="w-6 h-6 text-emerald-400" />
              <span>Uptime &amp; Per-Endpoint P95 Latency History</span>
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Edge heartbeat checks for your APIs and apps &bull; Inspect per-endpoint P95 latency &amp; HTTP status history.
            </p>
          </div>
          {customDomain && (
            <a
              href={`https://${customDomain}`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-emerald-300"
            >
              <span>Open Status Portal</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>

        <UptimeMonitorsCard
          projectId={project.id}
          initialSummary={summary || null}
          isDemo={isDemo}
        />

        {/* Per-Endpoint P95 Latency History Drilldown */}
        <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Gauge className="w-4 h-4 text-purple-400" />
                <span>
                  Per-Endpoint Latency History{" "}
                  {activeMonitor ? `— ${activeMonitor.name} (P95: ${activeMonitor.p95LatencyMs}ms)` : ""}
                </span>
              </h2>
              <p className="text-xs text-zinc-400">
                Select any monitor to inspect its dedicated response-time curve and probe samples
              </p>
            </div>
            {monitors.length > 0 && (
              <select
                value={selectedMonitorId}
                onChange={(e) => setSelectedMonitorId(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
              >
                <option value="all">All Endpoints Combined</option>
                {monitors.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.uptimePercent}% • P95 {m.p95LatencyMs}ms)
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="h-52 min-w-0">
            {chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 480, height: 208 }}>
                <AreaChart data={chartData}>
                  <XAxis dataKey="time" tick={{ fill: "#71717a", fontSize: 10 }} />
                  <YAxis tick={{ fill: "#71717a", fontSize: 10 }} width={40} unit="ms" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#09090b",
                      borderColor: "#27272a",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="latencyMs"
                    name="Latency (ms)"
                    stroke="#a855f7"
                    fill="#a855f725"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full rounded-xl bg-zinc-950/60 border border-zinc-800/70 flex items-center justify-center text-xs text-zinc-500">
                Add a /health probe above and run Ping Now to record per-endpoint P95 latency history.
              </div>
            )}
          </div>
        </div>

        {regionalLatencyData.length > 0 && (
          <section className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-white">Latency by edge region</h2>
                <p className="text-[11px] text-zinc-500">P50 and P95 · {filteredChecks.length} recent probes</p>
              </div>
              <span className="shrink-0 text-[10px] font-mono text-zinc-500">ms</span>
            </div>
            <div className="min-w-0" style={{ height: Math.max(150, regionalLatencyData.length * 42) }} role="img" aria-label="P50 and P95 latency by edge region">
              <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height: Math.max(150, regionalLatencyData.length * 42) }}>
                <BarChart data={regionalLatencyData} layout="vertical" margin={{ top: 4, right: 20, bottom: 4, left: 8 }}>
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tick={{ fill: "#71717a", fontSize: 10 }} tickLine={false} axisLine={{ stroke: "#3f3f46" }} unit="ms" />
                  <YAxis type="category" dataKey="region" width={100} tick={{ fill: "#a1a1aa", fontSize: 10 }} tickLine={false} axisLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", borderRadius: "8px", fontSize: "12px" }} />
                  <Bar dataKey="p50" name="P50" fill="#22d3ee" radius={[0, 4, 4, 0]} />
                  <Bar dataKey="p95" name="P95" fill="#a78bfa" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        <CronHeartbeatsPanel projectId={project.id} isDemo={isDemo} />

        <MaintenanceWindowsPanel projectId={project.id} isDemo={isDemo} />

        <SlaCompliancePanel
          projectId={project.id}
          projectSlug={project.slug}
          subdomain={user?.subdomain || undefined}
          isDemo={isDemo}
        />

        <SyntheticsPanel projectId={project.id} isDemo={isDemo} />
      </div>
    </WorkspaceShell>
  );
}
