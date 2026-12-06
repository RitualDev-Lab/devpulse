"use client";

import React, { useState } from "react";
import type { SiteAuditReport } from "@/lib/seo/audit/engine";
import { formatMetricNumber } from "@/lib/charts/formatters";

type AuditResponse = { trafficWindowDays: number; report: SiteAuditReport };

const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 100;

const SEVERITY_CLASS: Record<string, string> = {
  critical: "text-red-500 bg-red-500/15 border-red-500/40",
  high: "text-red-400 bg-red-500/10 border-red-500/30",
  medium: "text-amber-400 bg-amber-500/10 border-amber-500/30",
  low: "text-zinc-300 bg-zinc-500/10 border-zinc-500/30",
};

export function SeoAuditCard({ projectId, isDemo = false }: { projectId: string; isDemo?: boolean }) {
  const [startUrl, setStartUrl] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AuditResponse | null>(null);

  async function waitForReport(runId: string): Promise<AuditResponse> {
    for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      const res = await fetch(
        `/api/v1/projects/seo-audit?projectId=${encodeURIComponent(projectId)}&runId=${encodeURIComponent(runId)}`
      );
      const data = (await res.json().catch(() => ({}))) as {
        trafficWindowDays?: number;
        run?: { status: string; error: string | null; report: SiteAuditReport | null };
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Audit failed");
      if (data.run?.status === "failed") throw new Error(data.run.error || "Audit failed");
      if (data.run?.status === "done" && data.run.report) {
        return { trafficWindowDays: data.trafficWindowDays ?? 30, report: data.run.report };
      }
    }
    throw new Error("The audit is taking longer than expected. Run it again later.");
  }

  async function runAudit(e: React.FormEvent) {
    e.preventDefault();
    if (isDemo || running) return;
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/projects/seo-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, startUrl: startUrl.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) throw new Error(data.error || "Audit failed");
      setResult(await waitForReport(data.runId));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Audit failed");
    } finally {
      setRunning(false);
    }
  }

  const report = result?.report;

  return (
    <section className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-zinc-100">SEO site audit</h3>
        <p className="text-xs text-zinc-500">
          Crawls up to 25 pages on the start URL&apos;s site and ranks fixes by page views from the last 30 days.
        </p>
      </div>

      {isDemo ? (
        <p className="text-xs text-zinc-500">Demo data: sign in and connect a project to run an audit.</p>
      ) : (
        <form onSubmit={runAudit} className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            required
            value={startUrl}
            onChange={(e) => setStartUrl(e.target.value)}
            placeholder="https://example.com"
            className="flex-1 bg-zinc-950 border border-zinc-800 rounded-md px-3 py-2 text-sm text-zinc-100"
          />
          <button
            type="submit"
            disabled={running}
            className="px-4 py-2 rounded-md bg-zinc-100 text-zinc-900 text-sm font-medium disabled:opacity-50"
          >
            {running ? "Crawling..." : "Run audit"}
          </button>
        </form>
      )}

      {error && <p className="text-xs text-red-400">{error}</p>}

      {report && (
        <div className="space-y-4">
          <p className="text-xs text-zinc-400">
            Checked {report.pagesChecked} page(s); {report.pagesUnchecked} not checked. {report.issues.length} issue(s) found.
          </p>

          {report.fixList.length === 0 ? (
            <p className="text-sm text-zinc-300">No issues found in the pages checked.</p>
          ) : (
            <ol className="space-y-2">
              {report.fixList.map((row) => (
                <li key={row.code} className="border border-zinc-800 rounded-lg p-3 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-[10px] uppercase tracking-wide px-2 py-0.5 rounded border ${SEVERITY_CLASS[row.severity] || SEVERITY_CLASS.low}`}>
                      {row.severity}
                    </span>
                    <span className="text-sm font-medium text-zinc-100">{row.title}</span>
                  </div>
                  <p className="text-xs text-zinc-400">{row.fix}</p>
                  <p className="text-xs text-zinc-500">
                    {row.affectedUrls} page(s) affected · {formatMetricNumber(row.affectedViews)} views in the last {result?.trafficWindowDays ?? 30} days
                  </p>
                  {row.examples.length > 0 && (
                    <p className="text-[11px] text-zinc-600 break-all">e.g. {row.examples.join(", ")}</p>
                  )}
                </li>
              ))}
            </ol>
          )}

          {report.caveats.length > 0 && (
            <ul className="list-disc pl-5 text-[11px] text-zinc-500 space-y-1">
              {report.caveats.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
