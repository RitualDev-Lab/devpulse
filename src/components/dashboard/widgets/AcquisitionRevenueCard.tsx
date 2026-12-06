"use client";

import React, { useEffect, useState } from "react";

type LandingRow = {
  landingPath: string;
  signups: number;
  payingUsers: number;
  conversionRate: number | null;
  revenueByCurrency: Record<string, number>;
};
type Report = { landingRevenue: LandingRow[] };

export function AcquisitionRevenueCard({ projectId, isDemo }: { projectId: string; isDemo: boolean }) {
  const [rows, setRows] = useState<LandingRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (isDemo) return;
    let active = true;
    fetch(`/api/v1/projects/revenue/metrics?projectId=${encodeURIComponent(projectId)}&days=30`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as Report & { error?: string };
        if (!res.ok) throw new Error(data.error || "Could not load acquisition revenue");
        if (active) setRows(data.landingRevenue ?? []);
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load acquisition revenue"); });
    return () => { active = false; };
  }, [projectId, isDemo]);

  return (
    <section className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
      <div>
        <h2 className="text-sm font-bold text-white">Landing-page acquisition revenue</h2>
        <p className="text-xs text-zinc-400">First-touch pathname · trailing 30 days · opt-in cookie attribution only</p>
      </div>
      {isDemo ? <p className="text-xs text-zinc-500">Available for connected projects, not demo data.</p> : error ? <p className="text-xs text-red-400">{error}</p> : rows === null ? <p className="text-xs text-zinc-500">Loading...</p> : rows.length === 0 ? <p className="text-xs text-zinc-500">No first-touch landing paths recorded yet. Enable attribution with <code>data-attribution=&quot;cookie&quot;</code>.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-zinc-500"><tr><th className="py-1 pr-3">Landing path</th><th className="py-1 px-2">Signups</th><th className="py-1 px-2">Payers</th><th className="py-1 px-2">Conversion</th><th className="py-1 px-2">Gross revenue</th></tr></thead><tbody>{rows.map((row) => <tr key={row.landingPath} className="border-t border-zinc-800"><td className="py-2 pr-3 font-mono text-zinc-200">{row.landingPath}</td><td className="py-2 px-2 text-zinc-300">{row.signups}</td><td className="py-2 px-2 text-zinc-300">{row.payingUsers}</td><td className="py-2 px-2 text-zinc-300">{row.conversionRate === null ? "—" : `${(row.conversionRate * 100).toFixed(1)}%`}</td><td className="py-2 px-2 text-zinc-300">{Object.entries(row.revenueByCurrency).map(([currency, cents]) => `${(cents / 100).toFixed(2)} ${currency}`).join(" · ") || "—"}</td></tr>)}</tbody></table></div>
      )}
    </section>
  );
}
