"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Gauge,
  GitCommit,
  Loader2,
  ShieldAlert,
  TrendingDown,
  Zap,
} from "lucide-react";
import type { CommitToProductionReport } from "@/lib/analytics/commit-impact";

export function CommitImpactPanel({
  projectId,
  isDemo,
}: {
  projectId: string;
  isDemo?: boolean;
}) {
  const [report, setReport] = useState<CommitToProductionReport | null>(null);
  const [loading, setLoading] = useState(false);

  const loadImpact = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/projects/commit-impact?projectId=${encodeURIComponent(projectId)}${isDemo ? "&demo=1" : ""}`
      );
      if (res.ok) {
        setReport((await res.json()) as CommitToProductionReport);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId, isDemo]);

  useEffect(() => {
    void loadImpact();
  }, [loadImpact]);

  if (loading && !report) {
    return (
      <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 flex items-center justify-center gap-2 text-xs text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
        <span>Correlating commits &amp; releases with production crashes, LCP &amp; package downloads...</span>
      </div>
    );
  }

  if (!report) return null;

  return (
    <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Zap className="w-4 h-4 text-indigo-400" />
            <span>Commit-to-Production Impact Graph</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Every release &amp; commit paired with new crash groups, p75 LCP delta, dependency risk delta, and registry download lift.
          </p>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono">
          <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300">
            {report.summary.totalReleases} release(s)
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300">
            {report.summary.totalNewCrashGroups} new crash group(s)
          </span>
          {report.summary.totalLostRevenueCents > 0 && (
            <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-200">
              ${Math.round(report.summary.totalLostRevenueCents / 100).toLocaleString()} revenue risk
            </span>
          )}
        </div>
      </div>

      {report.cards.length === 0 ? (
        <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-500">
          Push a GitHub release webhook or tag telemetry events with <code className="text-cyan-300">release</code> to populate Commit-to-Production Impact cards.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {report.cards.slice(0, 6).map((c) => (
            <div
              key={c.id}
              className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold text-white flex items-center gap-1">
                      <GitCommit className="w-3.5 h-3.5 text-cyan-400" />
                      {c.version}
                    </span>
                    {c.commitSha && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                        {c.commitSha.slice(0, 7)}
                      </span>
                    )}
                    {c.commitAuthor && (
                      <span className="text-[10px] text-zinc-500">by @{c.commitAuthor}</span>
                    )}
                  </div>
                  {c.commitMessage && (
                    <p className="text-xs text-zinc-400 truncate mt-1">{c.commitMessage}</p>
                  )}
                </div>

                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 border ${
                    c.verdict === "critical"
                      ? "bg-red-500/20 text-red-300 border-red-500/40"
                      : c.verdict === "regression"
                      ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                      : "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                  }`}
                >
                  {c.verdict === "healthy" ? (
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Healthy
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> {c.verdict}
                    </span>
                  )}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="p-2 rounded-lg bg-zinc-900/90 border border-zinc-800">
                  <div className="text-[10px] text-zinc-500">New Crash Groups</div>
                  <div
                    className={`font-mono font-bold ${
                      c.newCrashGroups > 0 ? "text-rose-300" : "text-emerald-300"
                    }`}
                  >
                    {c.newCrashGroups} ({c.totalCrashes} ev)
                  </div>
                </div>

                <div className="p-2 rounded-lg bg-zinc-900/90 border border-zinc-800">
                  <div className="text-[10px] text-zinc-500 flex items-center gap-1">
                    <Gauge className="w-2.5 h-2.5 text-cyan-400" /> LCP p75 Delta
                  </div>
                  <div
                    className={`font-mono font-bold ${
                      c.lcpDeltaMs !== null && c.lcpDeltaMs >= 300
                        ? "text-amber-300"
                        : "text-zinc-200"
                    }`}
                  >
                    {c.lcpDeltaMs !== null
                      ? `${c.lcpDeltaMs > 0 ? "+" : ""}${c.lcpDeltaMs}ms`
                      : c.lcpP75Ms !== null
                      ? `${Math.round(c.lcpP75Ms)}ms`
                      : "n/a"}
                  </div>
                </div>

                <div className="p-2 rounded-lg bg-zinc-900/90 border border-zinc-800">
                  <div className="text-[10px] text-zinc-500 flex items-center gap-1">
                    <ShieldAlert className="w-2.5 h-2.5 text-amber-400" /> Dep Risk Delta
                  </div>
                  <div
                    className={`font-mono font-bold ${
                      c.depRiskDelta > 0 ? "text-amber-300" : "text-emerald-300"
                    }`}
                  >
                    {c.depRiskDelta > 0 ? `+${c.depRiskDelta}` : c.depRiskDelta} (avg {c.avgDepRiskScore})
                  </div>
                </div>

                <div className="p-2 rounded-lg bg-zinc-900/90 border border-zinc-800">
                  <div className="text-[10px] text-zinc-500 flex items-center gap-1">
                    <Download className="w-2.5 h-2.5 text-emerald-400" /> Download Lift
                  </div>
                  <div className="font-mono font-bold text-zinc-200">
                    {c.packageDownloadLiftPct !== null
                      ? `${c.packageDownloadLiftPct > 0 ? "+" : ""}${c.packageDownloadLiftPct}%`
                      : c.lostRevenueCents > 0
                      ? `-$${Math.round(c.lostRevenueCents / 100)}`
                      : "n/a"}
                  </div>
                </div>
              </div>

              {c.lostRevenueCents > 0 && (
                <div className="text-[11px] font-mono text-rose-300 flex items-center gap-1">
                  <TrendingDown className="w-3.5 h-3.5" />
                  <span>
                    Estimated ${Math.round(c.lostRevenueCents / 100).toLocaleString()} lost revenue attributed to this release
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
