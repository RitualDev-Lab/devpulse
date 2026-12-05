"use client";

import React, { useEffect, useState } from "react";
import { Download, DollarSign } from "lucide-react";

interface Bar {
  label: string;
  count: number;
}

interface UnifiedBreakdownSummary {
  downloads: {
    total: number;
    byName: Array<{ name: string; count: number }>;
    byRelease: Array<{ release: string; count: number }>;
    byEnvironment: Array<{ environment: string; count: number }>;
  };
  revenue: {
    byCurrency: Array<{ currency: string; count: number; amountMinor: number }>;
    byName: Array<{ name: string; currency: string; count: number; amountMinor: number }>;
    daily: Array<{ date: string; currency: string; count: number; amountMinor: number }>;
  };
}

/** Formats integer minor units using the currency's own exponent (JPY has 0 decimals, for example). */
export function formatMinorAmount(amountMinor: number, currency: string): string {
  try {
    const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency });
    const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(amountMinor / 10 ** digits);
  } catch {
    return `${(amountMinor / 100).toLocaleString()} ${currency}`;
  }
}

function BarList({ rows, emptyText }: { rows: Bar[]; emptyText: string }) {
  if (rows.length === 0) return <p className="text-xs text-zinc-500">{emptyText}</p>;
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <div className="space-y-1.5">
      {rows.map((row) => (
        <div key={row.label} className="grid grid-cols-[minmax(0,140px)_1fr_56px] items-center gap-2 text-[11px]">
          <span className="font-mono text-zinc-300 truncate" title={row.label}>{row.label}</span>
          <div className="h-2 rounded bg-zinc-800 overflow-hidden">
            <div className="h-full bg-cyan-500 rounded" style={{ width: `${Math.max(2, (row.count / max) * 100)}%` }} />
          </div>
          <span className="text-right text-zinc-300 tabular-nums">{row.count.toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

const TITLES = {
  downloads: { title: "Downloads", icon: Download, hint: "Download events sent with POST /api/v1/events (kind=download)." },
  revenue: { title: "Revenue from events", icon: DollarSign, hint: "Revenue events sent with POST /api/v1/events (kind=revenue). Totals are kept per currency." },
} as const;

export function UnifiedBreakdownPanel({
  projectId,
  view,
  isDemo = false,
}: {
  projectId: string;
  view: "downloads" | "revenue";
  isDemo?: boolean;
}) {
  const [days, setDays] = useState(30);
  const [summary, setSummary] = useState<UnifiedBreakdownSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isDemo) return;
    let cancelled = false;
    const params = new URLSearchParams({ projectId, days: String(days) });
    void fetch(`/api/v1/events/summary?${params}`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load event breakdowns");
        if (!cancelled) {
          setError(null);
          setSummary(data);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load event breakdowns");
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, isDemo, days]);

  const meta = TITLES[view];
  const Icon = meta.icon;

  return (
    <section className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Icon className="w-4 h-4 text-cyan-400" /> {meta.title}
          </h2>
          <p className="text-xs text-zinc-400 mt-1">{meta.hint}</p>
        </div>
        {!isDemo && (
          <select
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
            aria-label="Time window"
            className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
          >
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>{n} days</option>
            ))}
          </select>
        )}
      </div>

      {isDemo && <p className="text-xs text-zinc-500">Sign in to see live {view} breakdowns for this project.</p>}
      {error && <div role="alert" className="text-xs text-red-300">{error}</div>}
      {!isDemo && !summary && !error && <p className="text-xs text-zinc-500">Loading…</p>}

      {summary && view === "downloads" && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase text-zinc-400">By artifact ({summary.downloads.total.toLocaleString()} total)</h3>
            <BarList rows={summary.downloads.byName.map((r) => ({ label: r.name, count: r.count }))} emptyText="No downloads in this period." />
          </div>
          <div className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase text-zinc-400">By release</h3>
            <BarList rows={summary.downloads.byRelease.map((r) => ({ label: r.release, count: r.count }))} emptyText="No downloads with a release tag." />
          </div>
          <div className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase text-zinc-400">By environment</h3>
            <BarList rows={summary.downloads.byEnvironment.map((r) => ({ label: r.environment, count: r.count }))} emptyText="No downloads with an environment tag." />
          </div>
        </div>
      )}

      {summary && view === "revenue" && (
        <div className="space-y-4">
          {summary.revenue.byCurrency.length === 0 ? (
            <p className="text-xs text-zinc-500">No revenue events in this period.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {summary.revenue.byCurrency.map((row) => (
                <div key={row.currency} className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                  <div className="text-[10px] uppercase tracking-wide text-zinc-400">{row.currency} total</div>
                  <div className="text-xl font-bold text-white mt-1">{formatMinorAmount(row.amountMinor, row.currency)}</div>
                  <div className="text-[10px] text-zinc-500">{row.count.toLocaleString()} payments</div>
                </div>
              ))}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase text-zinc-400">By product</h3>
              {summary.revenue.byName.length === 0 ? (
                <p className="text-xs text-zinc-500">No revenue by product yet.</p>
              ) : (
                <ul className="space-y-1.5 text-[11px]">
                  {summary.revenue.byName.map((row) => (
                    <li key={`${row.name}-${row.currency}`} className="flex items-center justify-between gap-2">
                      <span className="font-mono text-zinc-300 truncate">{row.name}</span>
                      <span className="text-zinc-300 tabular-nums">{formatMinorAmount(row.amountMinor, row.currency)} · {row.count.toLocaleString()}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase text-zinc-400">Per day</h3>
              {summary.revenue.daily.length === 0 ? (
                <p className="text-xs text-zinc-500">No revenue per day yet.</p>
              ) : (
                <ul className="space-y-1.5 text-[11px]">
                  {summary.revenue.daily.slice(-14).map((row) => (
                    <li key={`${row.date}-${row.currency}`} className="flex items-center justify-between gap-2">
                      <span className="font-mono text-zinc-500">{row.date}</span>
                      <span className="text-zinc-300 tabular-nums">{formatMinorAmount(row.amountMinor, row.currency)} · {row.count.toLocaleString()}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
