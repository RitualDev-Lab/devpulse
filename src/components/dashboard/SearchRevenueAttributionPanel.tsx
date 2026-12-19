"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  DollarSign,
  Gauge,
  Globe,
  Loader2,
  Search,
  ShieldAlert,
  TrendingDown,
  Zap,
} from "lucide-react";

interface AttributionResponse {
  projectId: string;
  ingestProxyPath: string;
  botTraffic: {
    totalBotHits: number;
    aiCrawlerHits: number;
    searchCrawlerHits: number;
    automatedBotHits: number;
    humanSessions: number;
    humanSharePct: number;
    topBots: Array<{ name: string; kind: string; hits: number }>;
  };
  revenueAttribution: {
    windowDays: number;
    releaseDiff: {
      latestRelease: string | null;
      baselineRelease: string | null;
      latestLcpP75: number | null;
      baselineLcpP75: number | null;
      lcpDeltaMs: number | null;
      latestInpP75: number | null;
      baselineInpP75: number | null;
      inpDeltaMs: number | null;
      regressionDetected: boolean;
    };
    totalRevenueCents: number;
    currency: string;
    estimatedDailyLostRevenueCents: number;
    attributionChain: Array<{
      source: string;
      landingPath: string;
      topQuery: string | null;
      gscPosition: number | null;
      gscClicks: number;
      lcpP75: number | null;
      sessions: number;
      conversions: number;
      conversionRatePct: number;
      revenueCents: number;
      estimatedDailyLostRevenueCents: number;
    }>;
  };
  seoGuard: {
    checkedAt: string;
    pagesEvaluated: number;
    atRiskCount: number;
    criticalCount: number;
    highCount: number;
    alerts: Array<{
      id: string;
      pagePath: string;
      severity: "CRITICAL" | "HIGH" | "MEDIUM";
      gscPosition: number | null;
      gscClicks: number;
      topQueries: string[];
      lcpP75: number | null;
      crashCount: number;
      unresolvedCrashCount: number;
      reasons: string[];
      recommendedAction: string;
    }>;
  };
}

function formatMoney(cents: number, currency = "USD"): string {
  const val = cents / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(val);
  } catch {
    return `$${val.toFixed(0)}`;
  }
}

export function SearchRevenueAttributionPanel({
  projectId,
  isDemo,
}: {
  projectId: string;
  isDemo?: boolean;
}) {
  const [data, setData] = useState<AttributionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [runningGuard, setRunningGuard] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/analytics/attribution?projectId=${encodeURIComponent(projectId)}${isDemo ? "&demo=1" : ""}`
      );
      if (res.ok) {
        setData((await res.json()) as AttributionResponse);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId, isDemo]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRunSeoGuard = async () => {
    if (isDemo) {
      setStatusMsg("Demo preview: SEO Crash & Rank Guard would dispatch Slack/Discord alerts for /pricing.");
      return;
    }
    setRunningGuard(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/v1/analytics/attribution", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, dispatchAlerts: true }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg(json.error || "SEO Guard check failed.");
        return;
      }
      setData(json as AttributionResponse);
      setStatusMsg(
        json.alertsDispatched
          ? `Dispatched webhook regression alert for top ranking page (${json.seoGuard?.atRiskCount ?? 0} page(s) at risk).`
          : `Evaluated ${json.seoGuard?.pagesEvaluated ?? 0} ranking pages with ${json.seoGuard?.atRiskCount ?? 0} alert(s).`
      );
    } finally {
      setRunningGuard(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="p-6 rounded-2xl bg-zinc-900/90 border border-zinc-800 flex items-center justify-center gap-2 text-xs text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
        <span>Loading Cookieless Attribution, Bot Split &amp; SEO Guard...</span>
      </div>
    );
  }

  if (!data) return null;

  const { botTraffic, revenueAttribution, seoGuard } = data;
  const rel = revenueAttribution.releaseDiff;

  return (
    <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Zap className="w-4 h-4 text-emerald-400" />
            <span>Cookieless Search-to-Revenue Attribution &amp; SEO Crash Guard</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            First-party <code className="text-cyan-300">{data.ingestProxyPath}</code> proxy separates AI/search bots from human funnels and joins GSC queries + Core Web Vitals directly to revenue.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRunSeoGuard()}
          disabled={runningGuard}
          className="px-3 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-xs font-semibold text-rose-200 inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          {runningGuard ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldAlert className="w-3.5 h-3.5" />}
          <span>{runningGuard ? "Checking GSC Pages..." : "Run SEO Guard & Alert"}</span>
        </button>
      </div>

      {statusMsg && (
        <div className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-cyan-300">
          {statusMsg}
        </div>
      )}

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1">
          <div className="text-[11px] text-zinc-400 flex items-center justify-between">
            <span>Human vs. AI/Search Bots</span>
            <Bot className="w-3.5 h-3.5 text-purple-400" />
          </div>
          <div className="text-lg font-bold font-mono text-white">
            {botTraffic.humanSharePct}% Human
          </div>
          <div className="text-[10px] text-zinc-500">
            {botTraffic.aiCrawlerHits} AI &bull; {botTraffic.searchCrawlerHits} Search &bull;{" "}
            {botTraffic.humanSessions.toLocaleString()} human
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1">
          <div className="text-[11px] text-zinc-400 flex items-center justify-between">
            <span>Release Vitals Diff</span>
            <Gauge className="w-3.5 h-3.5 text-cyan-400" />
          </div>
          <div
            className={`text-lg font-bold font-mono ${
              rel.regressionDetected ? "text-amber-300" : "text-emerald-300"
            }`}
          >
            {rel.lcpDeltaMs !== null
              ? `${rel.lcpDeltaMs > 0 ? "+" : ""}${rel.lcpDeltaMs}ms LCP`
              : rel.latestLcpP75 !== null
              ? `${Math.round(rel.latestLcpP75)}ms p75`
              : "No baseline"}
          </div>
          <div className="text-[10px] text-zinc-500 truncate">
            {rel.baselineRelease && rel.latestRelease
              ? `${rel.baselineRelease} -> ${rel.latestRelease}`
              : rel.latestRelease || "Send web vitals with release tags"}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1">
          <div className="text-[11px] text-zinc-400 flex items-center justify-between">
            <span>Est. Daily Lost Revenue</span>
            <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
          </div>
          <div className="text-lg font-bold font-mono text-rose-300">
            {formatMoney(revenueAttribution.estimatedDailyLostRevenueCents, revenueAttribution.currency)}/day
          </div>
          <div className="text-[10px] text-zinc-500 flex items-center gap-1">
            <DollarSign className="w-3 h-3 text-emerald-400" />
            <span>
              {formatMoney(revenueAttribution.totalRevenueCents, revenueAttribution.currency)} tracked ({revenueAttribution.windowDays}d)
            </span>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-1">
          <div className="text-[11px] text-zinc-400 flex items-center justify-between">
            <span>SEO Crash &amp; Rank Guard</span>
            <Search className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="text-lg font-bold font-mono text-white">
            {seoGuard.atRiskCount} Page(s) at Risk
          </div>
          <div className="text-[10px] text-zinc-500">
            {seoGuard.criticalCount} critical &bull; {seoGuard.highCount} high ({seoGuard.pagesEvaluated} evaluated)
          </div>
        </div>
      </div>

      {/* Query -> Landing Page -> Vitals -> Funnel -> Revenue Table */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-white flex items-center gap-1.5">
          <Globe className="w-3.5 h-3.5 text-cyan-400" />
          <span>Query &rarr; Landing Page &rarr; Web Vitals &rarr; Funnel &rarr; Revenue</span>
        </div>
        {revenueAttribution.attributionChain.length === 0 ? (
          <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-500">
            Send pageviews via <code className="text-cyan-300">POST /ingest</code>, Web Vitals, and Dodo/Stripe webhooks to populate end-to-end revenue attribution.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-zinc-900 text-zinc-400 text-[11px] border-b border-zinc-800">
                <tr>
                  <th className="py-2 px-3">Source / Top Query</th>
                  <th className="py-2 px-3">Landing Page</th>
                  <th className="py-2 px-3">GSC Rank</th>
                  <th className="py-2 px-3">LCP p75</th>
                  <th className="py-2 px-3">Sessions &rarr; Conv</th>
                  <th className="py-2 px-3">Attributed Revenue</th>
                  <th className="py-2 px-3 text-right">Lost / Day</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {revenueAttribution.attributionChain.slice(0, 10).map((row, idx) => (
                  <tr key={`${row.source}-${row.landingPath}-${idx}`} className="hover:bg-zinc-900/60">
                    <td className="py-2 px-3">
                      <div className="font-mono font-semibold text-white">{row.source}</div>
                      {row.topQuery && (
                        <div className="text-[10px] text-cyan-300 truncate max-w-[180px]">
                          &ldquo;{row.topQuery}&rdquo;
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono text-zinc-200">{row.landingPath}</td>
                    <td className="py-2 px-3 font-mono text-zinc-300">
                      {row.gscPosition !== null ? `#${row.gscPosition}` : "—"}
                    </td>
                    <td className="py-2 px-3 font-mono">
                      {row.lcpP75 !== null ? (
                        <span
                          className={
                            row.lcpP75 <= 2500
                              ? "text-emerald-400"
                              : row.lcpP75 <= 4000
                              ? "text-amber-300"
                              : "text-rose-400"
                          }
                        >
                          {Math.round(row.lcpP75)}ms
                        </span>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono text-zinc-200">
                      {row.sessions.toLocaleString()} &rarr; {row.conversions} ({row.conversionRatePct}%)
                    </td>
                    <td className="py-2 px-3 font-mono font-bold text-emerald-300">
                      {formatMoney(row.revenueCents, revenueAttribution.currency)}
                    </td>
                    <td className="py-2 px-3 font-mono text-right">
                      {row.estimatedDailyLostRevenueCents > 0 ? (
                        <span className="text-rose-300 font-bold">
                          -{formatMoney(row.estimatedDailyLostRevenueCents, revenueAttribution.currency)}
                        </span>
                      ) : (
                        <span className="text-zinc-500">$0</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SEO Crash & Rank Guard Alerts + Top AI/Search Bots */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
          <div className="text-xs font-bold text-white flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            <span>SEO Crash &amp; Rank Guard Alerts ({seoGuard.alerts.length})</span>
          </div>
          {seoGuard.alerts.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4" />
              <span>All top-ranking GSC pages are healthy and within Web Vitals budgets.</span>
            </div>
          ) : (
            <div className="space-y-2">
              {seoGuard.alerts.slice(0, 4).map((a) => (
                <div key={a.id} className="p-2.5 rounded-lg bg-zinc-900 border border-zinc-800 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-white">
                      {a.pagePath} {a.gscPosition !== null ? `(Rank #${a.gscPosition})` : ""}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                        a.severity === "CRITICAL"
                          ? "bg-red-500/20 text-red-300 border-red-500/40"
                          : "bg-amber-500/20 text-amber-300 border-amber-500/40"
                      }`}
                    >
                      {a.severity}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-300">{a.reasons.join(" • ")}</div>
                  <div className="text-[10px] text-cyan-300">{a.recommendedAction}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2.5">
          <div className="text-xs font-bold text-white flex items-center gap-1.5">
            <Bot className="w-3.5 h-3.5 text-purple-400" />
            <span>Top AI &amp; Search Crawlers (Excluded from Human Funnels)</span>
          </div>
          {botTraffic.topBots.length === 0 ? (
            <p className="text-xs text-zinc-500">
              No AI/search crawler traffic logged yet via <code className="text-cyan-300">/ingest</code> or{" "}
              <code className="text-cyan-300">/api/v1/analytics</code>.
            </p>
          ) : (
            <div className="space-y-1.5">
              {botTraffic.topBots.slice(0, 6).map((b) => (
                <div
                  key={b.name}
                  className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-white">{b.name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 font-mono">
                      {b.kind}
                    </span>
                  </div>
                  <span className="font-mono text-zinc-300">{b.hits.toLocaleString()} hits</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
