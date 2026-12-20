"use client";

import React, { useState } from "react";
import { Sparkles, Play, Code2, Loader2, ShieldCheck, Grid3X3, Users } from "lucide-react";
import {
  buildExplorerSqlTemplates,
  type RetentionCohortReport,
} from "@/lib/analytics/retention-cohorts";

interface ExploreResponse {
  source?: string;
  executionEngine?: string;
  intentLabel?: string;
  description?: string;
  sql?: string;
  columns?: string[];
  rows?: Array<Record<string, unknown>>;
  retentionReport?: RetentionCohortReport;
  anomalyReport?: {
    currentDate: string;
    baselineDays: number;
    anomalies: Array<{ key: string; kind: string; label: string; direction: string; currentValue: number; baselineMean: number; zScore: number; severity: string }>;
    sources: Record<string, boolean>;
    caveats: string[];
  };
  error?: string;
}

const PRESET_PROMPTS = [
  "Show top crash routes and unresolved error hits",
  "Summarize MCP AI agent calls and token cost",
  "Show daily package registry download velocity",
  "Show cross-signal anomalies from the 28-day baseline",
  "List daily web active users by country",
];

export function NlExplorerPanel({
  projectId,
  isDemo = false,
}: {
  projectId: string;
  isDemo?: boolean;
}) {
  const templates = buildExplorerSqlTemplates(projectId);
  const [mode, setMode] = useState<"nl" | "sql" | "retention">("nl");
  const [prompt, setPrompt] = useState(PRESET_PROMPTS[0]);
  const [customSql, setCustomSql] = useState(templates[0].sql);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ExploreResponse | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  const runExplore = async (payload: Record<string, unknown>) => {
    setLoading(true);
    setRequestError(null);
    try {
      const res = await fetch("/api/v1/explore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, isDemo, ...payload }),
      });
      const json = (await res.json()) as ExploreResponse;
      setResult(json);
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Could not run analytics query.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-purple-400" />
            <span>Telemetry SQL Explorer, Retention &amp; Cohorts</span>
          </h2>
          <p className="text-xs text-zinc-400">
            Query with plain English or sandboxed read-only SQL (ClickHouse <code className="text-cyan-300">readonly=1</code> / Postgres <code className="text-cyan-300">READ ONLY</code> + AST guard).
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMode("nl")}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
              mode === "nl"
                ? "bg-purple-600/20 border-purple-500/45 text-purple-200"
                : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            AI Prompt
          </button>
          <button
            type="button"
            onClick={() => setMode("sql")}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
              mode === "sql"
                ? "bg-cyan-600/20 border-cyan-500/45 text-cyan-200"
                : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Sandboxed SQL
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("retention");
              void runExplore({ template: "retention_matrix" });
            }}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
              mode === "retention"
                ? "bg-emerald-600/20 border-emerald-500/45 text-emerald-200"
                : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Retention &amp; Cohorts
          </button>
          <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
            <ShieldCheck className="w-3 h-3" /> Read-Only
          </span>
        </div>
      </div>

      {mode === "nl" && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {PRESET_PROMPTS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setPrompt(preset);
                  void runExplore({ prompt: preset });
                }}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 transition"
              >
                {preset}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (prompt.trim()) void runExplore({ prompt: prompt.trim() });
            }}
            className="flex flex-wrap sm:flex-nowrap gap-2"
          >
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask about errors, MCP calls, downloads, or traffic..."
              className="flex-1 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-purple-500"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-60 text-xs font-semibold text-white transition"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>Run Query</span>
            </button>
          </form>
        </>
      )}

      {mode === "sql" && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setCustomSql(tpl.sql)}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-cyan-200 transition"
                title={tpl.description}
              >
                {tpl.label}
              </button>
            ))}
          </div>
          <textarea
            rows={5}
            value={customSql}
            onChange={(e) => setCustomSql(e.target.value)}
            className="w-full p-3 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-xs text-cyan-200 focus:outline-none focus:border-cyan-500"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-500">
              Enforces single <code className="text-zinc-300">SELECT</code>, allowlisted telemetry table, and <code className="text-zinc-300">project_id = &apos;{projectId}&apos;</code>.
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={() => void runExplore({ sql: customSql })}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-xs font-semibold text-white transition"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>Execute SQL</span>
            </button>
          </div>
        </div>
      )}

      {requestError && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
          {requestError}
        </div>
      )}
      {result?.error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
          {result.error}
        </div>
      )}

      {result?.retentionReport && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Grid3X3 className="w-3.5 h-3.5 text-emerald-400" />
              <span>N-Day Retention Matrix</span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-zinc-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-950 text-zinc-400 border-b border-zinc-800 font-mono">
                  <tr>
                    <th className="px-3 py-2">Cohort</th>
                    <th className="px-3 py-2">Users</th>
                    {result.retentionReport.dayOffsets.map((d) => (
                      <th key={d} className="px-3 py-2">D{d}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {result.retentionReport.retentionMatrix.map((row) => (
                    <tr key={row.cohortDate} className="hover:bg-zinc-950/60">
                      <td className="px-3 py-2 font-mono text-zinc-200">{row.cohortDate}</td>
                      <td className="px-3 py-2 font-mono text-zinc-400">{row.users}</td>
                      {row.offsets.map((cell) => (
                        <td key={cell.dayOffset} className="px-3 py-2 font-mono">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] ${
                              cell.pct >= 50
                                ? "bg-emerald-500/25 text-emerald-200"
                                : cell.pct >= 20
                                  ? "bg-cyan-500/20 text-cyan-200"
                                  : "bg-zinc-900 text-zinc-400"
                            }`}
                          >
                            {cell.pct}%
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-cyan-400" />
              <span>Behavioral User Cohorts</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {result.retentionReport.behavioralCohorts.map((c) => (
                <div key={c.id} className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{c.name}</span>
                    <span className="text-xs font-mono text-cyan-300">
                      {c.userCount.toLocaleString()} ({c.sharePct}%)
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400">{c.description}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("sql");
                      setCustomSql(c.sqlTemplate);
                    }}
                    className="text-[10px] font-mono text-indigo-300 hover:underline"
                  >
                    Open cohort SQL →
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {result && !result.error && !result.retentionReport && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="font-semibold text-white">{result.intentLabel}</span>
              {result.description && (
                <span className="text-zinc-400 ml-2">— {result.description}</span>
              )}
            </div>
            <span className="text-[10px] font-mono text-zinc-500">
              {result.executionEngine || result.source}
            </span>
          </div>

          {result.sql && (
            <pre className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-[11px] font-mono text-cyan-300 overflow-x-auto flex items-start gap-2">
              <Code2 className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
              <code>{result.sql}</code>
            </pre>
          )}

          {result.anomalyReport && (
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-300">
              {result.anomalyReport.anomalies.length === 0
                ? "No anomalies detected against baseline."
                : `${result.anomalyReport.anomalies.length} cross-signal anomaly indicator(s) detected.`}
            </div>
          )}

          {result.rows && (
            <div className="overflow-x-auto rounded-xl border border-zinc-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-950 text-zinc-400 border-b border-zinc-800 font-mono">
                  <tr>
                    {(result.columns || Object.keys(result.rows[0] || {})).map((col) => (
                      <th key={col} className="px-3 py-2">{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {result.rows.length === 0 ? (
                    <tr>
                      <td className="px-3 py-3 text-zinc-500" colSpan={Math.max(1, (result.columns || []).length)}>
                        No matching rows found in this window.
                      </td>
                    </tr>
                  ) : (
                    result.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-zinc-950/60">
                        {(result.columns || Object.keys(row)).map((col) => (
                          <td key={col} className="px-3 py-2 text-zinc-200 font-mono">
                            {row[col] == null ? "—" : String(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
