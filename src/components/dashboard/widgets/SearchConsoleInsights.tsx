"use client";

import React, { useEffect, useState } from "react";

type RankRow = { query: string; clicks: number; impressions: number; ctr: number; position: number };
type RankReport = { rows: RankRow[]; truncated: boolean; startDate: string; endDate: string };
type BacklinkRow = { sourceUrl: string; targetUrl: string | null; anchorText: string | null; linkCount: number | null };
type Backlinks = { rows?: BacklinkRow[]; importedAt?: string; totalRows?: number; truncated?: boolean };

export function SearchConsoleInsights({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  const [rank, setRank] = useState<RankReport | null>(null);
  const [links, setLinks] = useState<Backlinks | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void Promise.all([
      fetch(`/api/v1/projects/search-console/rankings?projectId=${encodeURIComponent(projectId)}&days=28`).then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as RankReport;
      }),
      fetch(`/api/v1/projects/search-console/backlinks?projectId=${encodeURIComponent(projectId)}`).then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { imported: Backlinks | null };
      }),
    ]).then(([ranking, backlinkData]) => {
      if (!active) return;
      setRank(ranking);
      setLinks(backlinkData?.imported ?? null);
    }).catch(() => {
      if (active) setError("Could not load Search Console insights");
    });
    return () => { active = false; };
  }, [projectId, enabled]);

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

  if (!enabled) return null;
  const topRows = rank?.rows.slice().sort((a, b) => b.impressions - a.impressions).slice(0, 8) ?? [];
  return (
    <section className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-zinc-100">Search visibility</h3>
        <p className="text-xs text-zinc-500">Google Search Console data is available only for verified properties and queries with impressions.</p>
      </div>
      {rank ? (
        <div className="space-y-2">
          <p className="text-[11px] text-zinc-500">{rank.startDate} – {rank.endDate}; query data may be sampled or withheld by Google.</p>
          {topRows.length ? <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-zinc-500"><tr><th className="py-1 pr-3">Query</th><th className="py-1 px-2">Clicks</th><th className="py-1 px-2">Impressions</th><th className="py-1 px-2">Avg. position</th></tr></thead><tbody>{topRows.map((row) => <tr key={row.query} className="border-t border-zinc-800"><td className="py-1.5 pr-3 text-zinc-200">{row.query}</td><td className="py-1.5 px-2 text-zinc-300">{row.clicks}</td><td className="py-1.5 px-2 text-zinc-300">{row.impressions}</td><td className="py-1.5 px-2 text-zinc-300">{row.position.toFixed(1)}</td></tr>)}</tbody></table></div> : <p className="text-xs text-zinc-500">No Search Console query rows for this period.</p>}
          {rank.truncated ? <p className="text-xs text-amber-400">Google&apos;s 25,000-row API limit was reached; results are truncated.</p> : null}
        </div>
      ) : <p className="text-xs text-zinc-500">Rank metrics load after a property is selected.</p>}
      <div className="border-t border-zinc-800 pt-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-xs font-medium text-zinc-200">Backlinks</p><p className="text-[11px] text-zinc-500">Import Search Console → Links → External links → Export data.</p></div>
          <label className="cursor-pointer rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-900 opacity-90 hover:opacity-100">{busy ? "Importing..." : "Import CSV"}<input type="file" accept=".csv,text/csv" disabled={busy} className="sr-only" onChange={(event) => { void upload(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} /></label>
        </div>
        {links ? (
          <div className="space-y-2">
            <p className="text-xs text-zinc-400">{links.totalRows ?? links.rows?.length ?? 0} backlink rows imported {links.importedAt ? `· ${new Date(links.importedAt).toLocaleDateString()}` : ""}{links.truncated ? " · export truncated at the import limit" : ""}</p>
            <ul className="space-y-1.5">
              {(links.rows ?? []).slice(0, 6).map((row, index) => (
                <li key={`${row.sourceUrl}-${row.targetUrl ?? ""}-${index}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[11px]">
                  <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer" className="max-w-full truncate text-cyan-300 hover:underline">{row.sourceUrl}</a>
                  <span className="text-zinc-500">{row.targetUrl ? `→ ${row.targetUrl}` : "Linking site summary"}{row.linkCount !== null ? ` · ${row.linkCount.toLocaleString()} links` : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : <p className="text-xs text-zinc-500">No backlink CSV imported yet. Google does not provide a public Links API.</p>}
      </div>
      {error ? <p className="text-xs text-red-400">{error}</p> : null}
    </section>
  );
}
