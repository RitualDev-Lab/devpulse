"use client";

import React, { useEffect, useState } from "react";
import { Rocket } from "lucide-react";
import { formatMinorAmount } from "./UnifiedBreakdownPanel";

interface ReleaseCohort {
  signups: number;
  payingUsers: number;
  conversionRate: number | null;
}

interface ReleaseCardData {
  version: string;
  releasedAt: string;
  windowDays: number;
  errors: { newIssues: number; occurrences: number; affectedUsers: number };
  revenue: { affectedPayingUsers: number; revenueByCurrency: Record<string, number> };
  conversion: {
    before: ReleaseCohort;
    after: ReleaseCohort;
    changePoints: number | null;
    postWindowComplete: boolean;
  };
  caveats: string[];
}

const DAY_OPTIONS = [7, 30, 90];

function formatRate(rate: number | null): string {
  return rate === null ? "n/a" : `${(rate * 100).toFixed(1)}%`;
}

function formatChange(points: number | null): string {
  if (points === null) return "n/a";
  const sign = points > 0 ? "+" : "";
  return `${sign}${points.toFixed(2)} pts`;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-semibold uppercase text-zinc-400">{label}</div>
      <div className="text-xl font-bold text-white tabular-nums">{value}</div>
      {hint && <div className="text-[11px] text-zinc-500">{hint}</div>}
    </div>
  );
}

export function ReleaseCard({ projectId, isDemo = false }: { projectId: string; isDemo?: boolean }) {
  const [days, setDays] = useState(7);
  const [card, setCard] = useState<ReleaseCardData | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "empty" | "pending" | "error">(
    isDemo ? "idle" : "loading"
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isDemo) return;
    let cancelled = false;
    const params = new URLSearchParams({ projectId, days: String(days) });
    void fetch(`/api/v1/projects/revenue/release-card?${params}`)
      .then(async (response) => {
        const data = await response.json();
        if (cancelled) return;
        if (response.status === 404) {
          setCard(null);
          setState("empty");
          return;
        }
        if (!response.ok) throw new Error(data.error || "Could not load the release card");
        setError(null);
        if (data.schemaPending || !data.card) {
          setCard(null);
          setState("pending");
          return;
        }
        setCard(data.card);
        setState("ready");
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : "Could not load the release card");
        setState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, isDemo, days]);

  return (
    <section className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Rocket className="w-4 h-4 text-cyan-400" /> Release card
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Errors, affected revenue, and signup-to-paid conversion for the latest release.
          </p>
        </div>
        {!isDemo && (
          <select
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
            aria-label="Conversion window"
            className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white"
          >
            {DAY_OPTIONS.map((n) => (
              <option key={n} value={n}>{n} days</option>
            ))}
          </select>
        )}
      </div>

      {isDemo && <p className="text-xs text-zinc-500">Sign in to see the release card for this project.</p>}
      {error && <div role="alert" className="text-xs text-red-300">{error}</div>}
      {state === "loading" && <p className="text-xs text-zinc-500">Loading…</p>}
      {state === "empty" && (
        <p className="text-xs text-zinc-500">No releases yet. Releases appear after a deployment or SDK release is recorded.</p>
      )}
      {state === "pending" && (
        <p className="text-xs text-zinc-500">
          Release data appears after the first payment webhook or identify call since this deploy.
        </p>
      )}

      {card && state === "ready" && (
        <>
          <p className="text-xs text-zinc-400">
            <span className="font-mono text-zinc-200">{card.version}</span> released{" "}
            {new Date(card.releasedAt).toLocaleDateString()}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-3">
              <h3 className="text-[11px] font-semibold uppercase text-zinc-400">Errors</h3>
              <Stat label="New issues" value={card.errors.newIssues.toLocaleString()} />
              <Stat
                label="Occurrences"
                value={card.errors.occurrences.toLocaleString()}
                hint={`${card.errors.affectedUsers.toLocaleString()} affected users`}
              />
            </div>

            <div className="space-y-3">
              <h3 className="text-[11px] font-semibold uppercase text-zinc-400">Affected revenue</h3>
              <Stat
                label="Paying affected users"
                value={card.revenue.affectedPayingUsers.toLocaleString()}
              />
              <div className="space-y-1 text-xs text-zinc-300">
                {Object.keys(card.revenue.revenueByCurrency).length === 0 && (
                  <span className="text-zinc-500">No linked payments yet.</span>
                )}
                {Object.entries(card.revenue.revenueByCurrency).map(([currency, minor]) => (
                  <div key={currency} className="tabular-nums">
                    {formatMinorAmount(minor, currency)} <span className="text-zinc-500">{currency}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-[11px] font-semibold uppercase text-zinc-400">Conversion</h3>
              <Stat label="Change" value={formatChange(card.conversion.changePoints)} />
              <div className="text-xs text-zinc-300 space-y-0.5">
                <div>Before: {formatRate(card.conversion.before.conversionRate)} ({card.conversion.before.signups} signups)</div>
                <div>After: {formatRate(card.conversion.after.conversionRate)} ({card.conversion.after.signups} signups)</div>
                {!card.conversion.postWindowComplete && (
                  <div className="text-amber-300">Provisional: the after window is still open.</div>
                )}
              </div>
            </div>
          </div>

          <ul className="space-y-1 text-[11px] text-zinc-500 list-disc pl-4">
            {card.caveats.map((caveat) => (
              <li key={caveat}>{caveat}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
