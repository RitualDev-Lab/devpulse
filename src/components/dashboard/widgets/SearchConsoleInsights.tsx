"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowUpRight, Eye, Link2, MousePointerClick, Percent, RefreshCw, Search, TrendingUp } from "lucide-react";

type RankRow = { query: string; clicks: number; impressions: number; ctr: number; position: number };
type DailyRow = { date: string; clicks: number; impressions: number; ctr: number; position: number };
type PageRow = { page: string; clicks: number; impressions: number; ctr: number; position: number };
type RankSummary = { totalClicks: number; totalImpressions: number; avgCtr: number; avgPosition: number };

type RankReport = {
  rows: RankRow[];
  daily?: DailyRow[];
  pages?: PageRow[];
  summary?: RankSummary;
  truncated: boolean;
  startDate: string;
  endDate: string;
};

type BacklinkRow = { sourceUrl: string; targetUrl: string | null; anchorText: string | null; linkCount: number | null };
type Backlinks = { rows?: BacklinkRow[]; importedAt?: string; totalRows?: number; truncated?: boolean };

const DAY_WINDOWS = [7, 28, 90] as const;

function shortenUrlLabel(raw: string): string {
  try {
    const u = new URL(raw);
    const combined = `${u.pathname}${u.search}`;
    return combined === "/" ? u.hostname : combined.length > 34 ? `${combined.slice(0, 32)}…` : combined;
  } catch {
    return raw.length > 34 ? `${raw.slice(0, 32)}…` : raw;
  }
}

export function SearchConsoleInsights({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  const [days, setDays] = useState<(typeof DAY_WINDOWS)[number]>(28);
  const [chartMode, setChartMode] = useState<"traffic" | "position">("traffic");
  const [activeTab, setActiveTab] = useState<"queries" | "pages">("queries");
  const [sortBy, setSortBy] = useState<"impressions" | "clicks" | "position">("impressions");
  const [searchFilter, setSearchFilter] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const [rank, setRank] = useState<RankReport | null>(null);
  const [links, setLinks] = useState<Backlinks | null>(null);
  const [loadingRank, setLoadingRank] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoadingRank(true);
    void Promise.all([
      fetch(`/api/v1/projects/search-console/rankings?projectId=${encodeURIComponent(projectId)}&days=${days}`).then(
        async (res) => {
          if (!res.ok) return null;
          return (await res.json()) as RankReport;
        }
      ),
      fetch(`/api/v1/projects/search-console/backlinks?projectId=${encodeURIComponent(projectId)}`).then(
        async (res) => {
          if (!res.ok) return null;
          return (await res.json()) as { imported: Backlinks | null };
        }
      ),
    ])
      .then(([ranking, backlinkData]) => {
        if (!active) return;
        setRank(ranking);
        setLinks(backlinkData?.imported ?? null);
      })
      .catch(() => {
        if (active) setError("Could not load Search Console insights");
      })
      .finally(() => {
        if (active) setLoadingRank(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, enabled, days, reloadTick]);

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch(`/api/v1/projects/search-console/backlinks?projectId=${encodeURIComponent(projectId)}`, {
        method: "POST",
        body: form,
      });
      const data = (await response.json().catch(() => ({}))) as { imported?: Backlinks; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not import backlinks CSV");
      setLinks(data.imported ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not import backlinks CSV");
    } finally {
      setBusy(false);
    }
  }

  const computedSummary = useMemo(() => {
    if (rank?.summary) return rank.summary;
    const rows = rank?.rows ?? [];
    const totalClicks = rows.reduce((s, r) => s + r.clicks, 0);
    const totalImpressions = rows.reduce((s, r) => s + r.impressions, 0);
    const avgCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
    const weighted = rows.reduce((s, r) => s + r.position * Math.max(1, r.impressions), 0);
    const denom = rows.reduce((s, r) => s + Math.max(1, r.impressions), 0);
    const avgPosition = denom > 0 ? Math.round((weighted / denom) * 10) / 10 : 0;
    return { totalClicks, totalImpressions, avgCtr, avgPosition };
  }, [rank]);

  const dailySeries = useMemo(() => {
    return (rank?.daily ?? []).map((d) => ({
      ...d,
      shortDate: d.date.slice(5),
      positionRounded: Math.round(d.position * 10) / 10,
      ctrPct: Math.round(d.ctr * 1000) / 10,
    }));
  }, [rank]);

  const sortedQueries = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    const filtered = (rank?.rows ?? []).filter((r) => !q || r.query.toLowerCase().includes(q));
    return [...filtered].sort((a, b) => {
      if (sortBy === "clicks") return b.clicks - a.clicks || b.impressions - a.impressions;
      if (sortBy === "position") return a.position - b.position;
      return b.impressions - a.impressions;
    });
  }, [rank, searchFilter, sortBy]);

  const sortedPages = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    const filtered = (rank?.pages ?? []).filter((p) => !q || p.page.toLowerCase().includes(q));
    return [...filtered].sort((a, b) => {
      if (sortBy === "clicks") return b.clicks - a.clicks || b.impressions - a.impressions;
      if (sortBy === "position") return a.position - b.position;
      return b.impressions - a.impressions;
    });
  }, [rank, searchFilter, sortBy]);

  const topBarData = useMemo(() => {
    if (activeTab === "pages") {
      return sortedPages.slice(0, 8).map((p) => ({
        label: shortenUrlLabel(p.page),
        impressions: p.impressions,
        clicks: p.clicks,
      }));
    }
    return sortedQueries.slice(0, 8).map((r) => ({
      label: r.query.length > 26 ? `${r.query.slice(0, 24)}…` : r.query,
      impressions: r.impressions,
      clicks: r.clicks,
    }));
  }, [activeTab, sortedPages, sortedQueries]);

  const backlinkBarData = useMemo(() => {
    return (links?.rows ?? []).slice(0, 8).map((row) => ({
      source: shortenUrlLabel(row.sourceUrl),
      links: row.linkCount ?? 1,
    }));
  }, [links]);

  if (!enabled) return null;

  return (
    <section className="bg-zinc-900/90 border border-zinc-800 rounded-2xl p-5 space-y-5">
      {/* Header & Window Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-cyan-400" />
            <span>Search Visibility &amp; Analytics</span>
          </h3>
          <p className="text-xs text-zinc-400">
            Daily impressions, organic clicks, CTR, average SERP position, and top landing pages.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 text-[11px]">
            {DAY_WINDOWS.map((win) => (
              <button
                key={win}
                type="button"
                onClick={() => setDays(win)}
                className={`px-2.5 py-1 rounded-lg font-medium transition ${
                  days === win
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {win}d
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            disabled={loadingRank}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-300 hover:text-white hover:border-zinc-700 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingRank ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {rank ? (
        <div className="space-y-5">
          <p className="text-[11px] text-zinc-500">
            Window: <span className="font-mono text-zinc-300">{rank.startDate} – {rank.endDate}</span> · query data may be sampled or withheld by Google.
          </p>

          {/* 4 KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Total Clicks</span>
                <MousePointerClick className="w-3.5 h-3.5 text-cyan-400" />
              </div>
              <div className="text-xl font-bold text-white tabular-nums">
                {computedSummary.totalClicks.toLocaleString()}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Total Impressions</span>
                <Eye className="w-3.5 h-3.5 text-indigo-400" />
              </div>
              <div className="text-xl font-bold text-white tabular-nums">
                {computedSummary.totalImpressions.toLocaleString()}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Average CTR</span>
                <Percent className="w-3.5 h-3.5 text-emerald-400" />
              </div>
              <div className="text-xl font-bold text-emerald-300 tabular-nums">
                {(computedSummary.avgCtr * 100).toFixed(2)}%
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Avg. Position</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-amber-400" />
              </div>
              <div className="text-xl font-bold text-amber-300 tabular-nums">
                #{computedSummary.avgPosition.toFixed(1)}
              </div>
            </div>
          </div>

          {/* Chart 1: Daily Clicks & Impressions OR Average Position Trend */}
          {dailySeries.length > 0 && (
            <div className="p-4 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-200">
                  {chartMode === "traffic"
                    ? "Daily Search Impressions & Clicks"
                    : "Daily Average Search Position (Lower = Better)"}
                </span>
                <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setChartMode("traffic")}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      chartMode === "traffic" ? "bg-cyan-600/25 text-cyan-200" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Clicks &amp; Impressions
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode("position")}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      chartMode === "position" ? "bg-amber-600/25 text-amber-200" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Avg. Position
                  </button>
                </div>
              </div>

              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {chartMode === "traffic" ? (
                    <AreaChart data={dailySeries} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="gscImpr" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#6366f1" stopOpacity={0.38} />
                          <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="gscClicks" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.4} />
                          <stop offset="95%" stopColor="#22d3ee" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                      <XAxis dataKey="shortDate" tick={{ fill: "#71717a", fontSize: 10 }} axisLine={false} tickLine={false} />
                      <YAxis yAxisId="left" tick={{ fill: "#71717a", fontSize: 10 }} axisLine={false} tickLine={false} width={38} />
                      <YAxis yAxisId="right" orientation="right" tick={{ fill: "#22d3ee", fontSize: 10 }} axisLine={false} tickLine={false} width={30} />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", borderRadius: 10, fontSize: 11 }}
                        labelStyle={{ color: "#e4e4e7", fontWeight: 600 }}
                      />
                      <Area yAxisId="left" type="monotone" dataKey="impressions" name="Impressions" stroke="#818cf8" strokeWidth={2} fillOpacity={1} fill="url(#gscImpr)" />
                      <Area yAxisId="right" type="monotone" dataKey="clicks" name="Clicks" stroke="#22d3ee" strokeWidth={2} fillOpacity={1} fill="url(#gscClicks)" />
                    </AreaChart>
                  ) : (
                    <LineChart data={dailySeries} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                      <XAxis dataKey="shortDate" tick={{ fill: "#71717a", fontSize: 10 }} axisLine={false} tickLine={false} />
                      <YAxis reversed domain={["auto", "auto"]} tick={{ fill: "#fbbf24", fontSize: 10 }} axisLine={false} tickLine={false} width={36} />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", borderRadius: 10, fontSize: 11 }}
                        labelStyle={{ color: "#e4e4e7", fontWeight: 600 }}
                      />
                      <Line type="monotone" dataKey="positionRounded" name="Avg Position" stroke="#fbbf24" strokeWidth={2.2} dot={{ r: 2.5 }} />
                    </LineChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Chart 2: Top Queries vs Top Pages Horizontal Bar Comparison + Filterable Table */}
          <div className="p-4 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setActiveTab("queries")}
                  className={`px-3 py-1 rounded-md font-medium ${
                    activeTab === "queries" ? "bg-indigo-600/25 text-indigo-200" : "text-zinc-400 hover:text-white"
                  }`}
                >
                  Top Queries ({sortedQueries.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("pages")}
                  className={`px-3 py-1 rounded-md font-medium ${
                    activeTab === "pages" ? "bg-indigo-600/25 text-indigo-200" : "text-zinc-400 hover:text-white"
                  }`}
                >
                  Landing Pages ({sortedPages.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchFilter}
                    onChange={(e) => setSearchFilter(e.target.value)}
                    placeholder="Filter query or URL…"
                    className="pl-7 pr-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 placeholder:text-zinc-500 w-44"
                  />
                </div>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as "impressions" | "clicks" | "position")}
                  aria-label="Sort search results"
                  className="bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-zinc-300"
                >
                  <option value="impressions">Sort: Impressions</option>
                  <option value="clicks">Sort: Clicks</option>
                  <option value="position">Sort: Best Position</option>
                </select>
              </div>
            </div>

            {topBarData.length > 0 && (
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={topBarData} layout="vertical" margin={{ top: 2, right: 16, left: 8, bottom: 2 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" horizontal={false} />
                    <XAxis type="number" tick={{ fill: "#71717a", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="label" width={150} tick={{ fill: "#d4d4d8", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", borderRadius: 10, fontSize: 11 }}
                    />
                    <Bar dataKey="impressions" name="Impressions" fill="#6366f1" radius={[0, 4, 4, 0]} />
                    <Bar dataKey="clicks" name="Clicks" fill="#22d3ee" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            {(activeTab === "queries" ? sortedQueries.slice(0, 12) : sortedPages.slice(0, 12)).length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-zinc-400 border-b border-zinc-800">
                    <tr>
                      <th className="py-2 pr-3">{activeTab === "queries" ? "Query" : "Landing Page"}</th>
                      <th className="py-2 px-2 text-right">Clicks</th>
                      <th className="py-2 px-2 text-right">Impressions</th>
                      <th className="py-2 px-2 text-right">CTR</th>
                      <th className="py-2 px-2 text-right">Avg. Position</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeTab === "queries"
                      ? sortedQueries.slice(0, 12).map((row) => (
                          <tr key={row.query} className="border-t border-zinc-800/70 hover:bg-zinc-900/50">
                            <td className="py-2 pr-3 text-zinc-200 font-medium">{row.query}</td>
                            <td className="py-2 px-2 text-right text-cyan-300 tabular-nums">{row.clicks.toLocaleString()}</td>
                            <td className="py-2 px-2 text-right text-zinc-300 tabular-nums">{row.impressions.toLocaleString()}</td>
                            <td className="py-2 px-2 text-right text-emerald-300 tabular-nums">{(row.ctr * 100).toFixed(1)}%</td>
                            <td className="py-2 px-2 text-right text-amber-300 tabular-nums">{row.position.toFixed(1)}</td>
                          </tr>
                        ))
                      : sortedPages.slice(0, 12).map((row) => (
                          <tr key={row.page} className="border-t border-zinc-800/70 hover:bg-zinc-900/50">
                            <td className="py-2 pr-3 text-cyan-300 font-mono text-[11px] truncate max-w-xs" title={row.page}>
                              {row.page}
                            </td>
                            <td className="py-2 px-2 text-right text-cyan-300 tabular-nums">{row.clicks.toLocaleString()}</td>
                            <td className="py-2 px-2 text-right text-zinc-300 tabular-nums">{row.impressions.toLocaleString()}</td>
                            <td className="py-2 px-2 text-right text-emerald-300 tabular-nums">{(row.ctr * 100).toFixed(1)}%</td>
                            <td className="py-2 px-2 text-right text-amber-300 tabular-nums">{row.position.toFixed(1)}</td>
                          </tr>
                        ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-zinc-500">No matching Search Console rows for this filter and window.</p>
            )}
          </div>

          {rank.truncated ? (
            <p className="text-xs text-amber-400">Google&apos;s 25,000-row API limit was reached; results are truncated.</p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-zinc-500">
          {loadingRank ? "Loading live Google Search Console charts…" : "Rank metrics load after a property is selected."}
        </p>
      )}

      {/* Backlinks Section + Bar Visualization */}
      <div className="border-t border-zinc-800 pt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-cyan-400" />
              <span>Backlinks</span>
            </p>
            <p className="text-[11px] text-zinc-500">Import Search Console &rarr; Links &rarr; External links &rarr; Export data.</p>
          </div>
          <label className="cursor-pointer rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-900 opacity-90 hover:opacity-100">
            {busy ? "Importing..." : "Import CSV"}
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              className="sr-only"
              onChange={(event) => {
                void upload(event.currentTarget.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
          </label>
        </div>
        {links ? (
          <div className="space-y-3">
            <p className="text-xs text-zinc-400">
              {links.totalRows ?? links.rows?.length ?? 0} backlink rows imported{" "}
              {links.importedAt ? `· ${new Date(links.importedAt).toLocaleDateString()}` : ""}
              {links.truncated ? " · export truncated at the import limit" : ""}
            </p>
            {backlinkBarData.length > 0 && (
              <div className="h-40 w-full p-3 rounded-xl bg-zinc-950/70 border border-zinc-800">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={backlinkBarData} layout="vertical" margin={{ top: 2, right: 12, left: 6, bottom: 2 }}>
                    <XAxis type="number" tick={{ fill: "#71717a", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="source" width={140} tick={{ fill: "#d4d4d8", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", borderRadius: 10, fontSize: 11 }} />
                    <Bar dataKey="links" name="External Links" fill="#34d399" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            <ul className="space-y-1.5">
              {(links.rows ?? []).slice(0, 6).map((row, index) => (
                <li
                  key={`${row.sourceUrl}-${row.targetUrl ?? ""}-${index}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[11px]"
                >
                  <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer" className="max-w-full truncate text-cyan-300 hover:underline">
                    {row.sourceUrl}
                  </a>
                  <span className="text-zinc-500">
                    {row.targetUrl ? `→ ${row.targetUrl}` : "Linking site summary"}
                    {row.linkCount !== null ? ` · ${row.linkCount.toLocaleString()} links` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-xs text-zinc-500">No backlink CSV imported yet. Google does not provide a public Links API.</p>
        )}
      </div>
      {error ? <p className="text-xs text-red-400">{error}</p> : null}
    </section>
  );
}
