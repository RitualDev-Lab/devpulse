"use client";

import React, { useEffect, useState } from "react";
import { Activity, AlertTriangle, ArrowDown, ArrowUp, Loader2, RefreshCw } from "lucide-react";
import type { AnomalyKind, IntelligenceAnomalyReport } from "@/lib/intelligence/anomalies";

const KIND_LABELS: Record<AnomalyKind, string> = {
  errors: "Errors",
  traffic: "Traffic",
  downloads: "Downloads",
  revenue: "Revenue",
};

export function IntelligenceAnomaliesCard({ projectId, isDemo = false }: { projectId: string; isDemo?: boolean }) {
  const [result, setResult] = useState<{ projectId: string; report?: IntelligenceAnomalyReport; error?: string } | null>(null);
  const [loading, setLoading] = useState(!isDemo);
  const [refresh, setRefresh] = useState(0);
  const current = result?.projectId === projectId ? result : null;
  const report = current?.report ?? null;
  const error = current?.error ?? null;
  const pending = !isDemo && (loading || !current);

  useEffect(() => {
    if (isDemo) return;
    const controller = new AbortController();
    fetch(`/api/v1/projects/intelligence/anomalies?projectId=${encodeURIComponent(projectId)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Could not load anomaly report.");
        setResult({ projectId, report: body as IntelligenceAnomalyReport });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setResult({ projectId, error: cause instanceof Error ? cause.message : "Could not load anomaly report." });
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [projectId, isDemo, refresh]);

  const availableSources = report ? Object.entries(report.sources).filter(([, available]) => available).map(([source]) => source) : [];

  return (
    <section className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-4" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-white"><Activity className="h-4 w-4 text-amber-400" />Cross-signal anomaly watch</h2>
          <p className="mt-1 text-xs text-zinc-400">Completed UTC daily buckets across errors, traffic, downloads, and gross revenue.</p>
        </div>
        {!isDemo && <button type="button" onClick={() => { setLoading(true); setRefresh((value) => value + 1); }} disabled={loading} className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-50" aria-label="Refresh anomaly report"><RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />Refresh</button>}
      </div>
      {isDemo ? <p className="text-xs text-zinc-500">Connect a project to analyze real, project-scoped signals.</p>
        : pending && !report ? <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-3.5 w-3.5 animate-spin" />Comparing yesterday with the 28-day baseline…</p>
          : error ? <p role="alert" className="text-xs text-rose-300">{error}</p>
            : report ? <>
              {report.anomalies.length === 0 ? <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 text-xs text-zinc-300">No signals crossed the anomaly threshold for {report.currentDate}.<div className="mt-1 text-[11px] text-zinc-500">Available data sources: {availableSources.length ? availableSources.map((source) => KIND_LABELS[source as AnomalyKind]).join(", ") : "none yet"}.</div></div> : <>
                <div className="space-y-2">
                  {report.anomalies.map((anomaly) => <div key={anomaly.key} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5"><span className={`rounded-md p-1.5 ${anomaly.severity === "critical" ? "bg-rose-500/15 text-rose-300" : "bg-amber-500/15 text-amber-300"}`}><AlertTriangle className="h-4 w-4" /></span><div className="min-w-0"><div className="truncate text-xs font-semibold text-zinc-100">{anomaly.label}</div><div className="text-[11px] text-zinc-500">{KIND_LABELS[anomaly.kind]} · {anomaly.currentDate} · {anomaly.severity}</div></div></div>
                    <div className="text-right"><div className="flex items-center justify-end gap-1 text-sm font-semibold text-zinc-100">{anomaly.direction === "increase" ? <ArrowUp className="h-3.5 w-3.5 text-amber-300" /> : <ArrowDown className="h-3.5 w-3.5 text-sky-300" />}{anomaly.currentValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div><div className="text-[10px] text-zinc-500">baseline {anomaly.baselineMean.toLocaleString(undefined, { maximumFractionDigits: 2 })} · {anomaly.zScore.toFixed(1)}σ</div></div>
                  </div>)}
                </div>
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/45 p-3" role="img" aria-label={`Anomaly deviation from baseline in standard deviations; ${report.anomalies.length} signals exceed the 2.5 sigma threshold`}>
                  <div className="mb-2 flex items-center justify-between text-[10px]">
                    <span className="font-medium text-zinc-300">Deviation from baseline</span>
                    <span className="text-zinc-500">σ · trigger at 2.5</span>
                  </div>
                  <div className="space-y-2">
                    {report.anomalies.map((anomaly) => {
                      const deviation = Math.abs(anomaly.zScore);
                      const width = `${Math.min(50, (deviation / 5) * 50)}%`;
                      return (
                        <div key={`${anomaly.key}-deviation`} className="grid grid-cols-[minmax(72px,1fr)_3fr_36px] items-center gap-2 text-[10px]">
                          <span className="truncate text-zinc-400">{anomaly.label}</span>
                          <div className="relative h-1.5 rounded-full bg-zinc-800" aria-hidden="true">
                            <span className="absolute inset-y-0 left-1/4 w-px bg-zinc-600" />
                            <span className="absolute inset-y-0 left-1/2 w-px bg-zinc-500" />
                            <span className="absolute inset-y-0 left-3/4 w-px bg-zinc-600" />
                            <span className={`absolute inset-y-0 ${anomaly.direction === "decrease" ? "rounded-l-full" : "rounded-r-full"} ${anomaly.severity === "critical" ? "bg-rose-400" : "bg-amber-300"}`} style={{ left: anomaly.direction === "decrease" ? `calc(50% - ${width})` : "50%", width }} />
                          </div>
                          <span className="text-right font-mono text-zinc-300">{deviation.toFixed(1)}σ</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>}
              <details className="text-[10px] text-zinc-500">
                <summary className="w-fit cursor-pointer select-none hover:text-zinc-300">Coverage &amp; method</summary>
                <div className="mt-1 space-y-1">
                  <p>Baseline: preceding {report.baselineDays} completed days · excludes today · generated {new Date(report.generatedAt).toLocaleString()}.</p>
                  <p>{report.caveats[1]} Revenue is grouped by currency. Data availability: {availableSources.length ? availableSources.map((source) => KIND_LABELS[source as AnomalyKind]).join(", ") : "no sources"}.</p>
                </div>
              </details>
            </> : null}
    </section>
  );
}
