"use client";

import React, { useEffect, useState } from "react";
import { Activity, AlertTriangle, ArrowDown, ArrowUp, Loader2, RefreshCw } from "lucide-react";
import type { AnomalyKind, IntelligenceAnomalyReport } from "@/lib/intelligence/anomalies";
import { Plotly3DCard } from "@/components/charts/Plotly3DCard";
import { buildAnomalySurface3DFigure } from "@/lib/charts/plotly-builders";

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
              {report.anomalies.length === 0 ? <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 text-xs text-zinc-300">No signals crossed the anomaly threshold for {report.currentDate}.<div className="mt-1 text-[11px] text-zinc-500">Available data sources: {availableSources.length ? availableSources.map((source) => KIND_LABELS[source as AnomalyKind]).join(", ") : "none yet"}.</div></div> : <div className="space-y-2">
                {report.anomalies.map((anomaly) => <div key={anomaly.key} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5"><span className={`rounded-md p-1.5 ${anomaly.severity === "critical" ? "bg-rose-500/15 text-rose-300" : "bg-amber-500/15 text-amber-300"}`}><AlertTriangle className="h-4 w-4" /></span><div className="min-w-0"><div className="truncate text-xs font-semibold text-zinc-100">{anomaly.label}</div><div className="text-[11px] text-zinc-500">{KIND_LABELS[anomaly.kind]} · {anomaly.currentDate} · {anomaly.severity}</div></div></div>
                  <div className="text-right"><div className="flex items-center justify-end gap-1 text-sm font-semibold text-zinc-100">{anomaly.direction === "increase" ? <ArrowUp className="h-3.5 w-3.5 text-amber-300" /> : <ArrowDown className="h-3.5 w-3.5 text-sky-300" />}{anomaly.currentValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div><div className="text-[10px] text-zinc-500">baseline {anomaly.baselineMean.toLocaleString(undefined, { maximumFractionDigits: 2 })} · {anomaly.zScore.toFixed(1)}σ</div></div>
                </div>)}
              </div>}
              {report.anomalies.length > 0 && (
                <Plotly3DCard
                  title="3D Cross-Signal Sigma Surface"
                  subtitle="Baseline deviation horizon across anomalous signals (|z| >= 2.5σ)"
                  height={280}
                  buildFigure={(palette) => buildAnomalySurface3DFigure(report.anomalies, palette)}
                />
              )}
              <div className="space-y-1 text-[10px] text-zinc-500"><p>Baseline: preceding {report.baselineDays} completed days · excludes today · generated {new Date(report.generatedAt).toLocaleString()}.</p><p>{report.caveats[1]} Revenue is grouped by currency. Data availability: {availableSources.length ? availableSources.map((source) => KIND_LABELS[source as AnomalyKind]).join(", ") : "no sources"}.</p></div>
            </> : null}
    </section>
  );
}
