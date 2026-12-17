"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Activity, Loader2 } from "lucide-react";
import type { ReleaseHealthItem } from "./ReleaseHealthCard";

type TimelineSource = {
  source: string;
  packageName: string;
  total: number | null;
  daily: Array<{ date: string; downloads: number | null; share: number | null }>;
};
type Timeline = {
  version: string;
  releasedAt: string;
  startDate: string;
  endDate: string;
  downloads: TimelineSource[];
  crashes: { newIssues: number; windowTotal: number; lifetimeTotal: number; daily: Array<{ date: string; count: number }> };
  crashFree: { lifetimeSessions: number; lifetimeCrashes: number; rate: number | null };
  caveats: string[];
};

export function ReleaseTimelineDetails({
  projectId,
  releases,
  isDemo = false,
}: {
  projectId: string;
  releases: ReleaseHealthItem[];
  isDemo?: boolean;
}) {
  const versions = useMemo(() => Array.from(new Set(releases.map((release) => release.version).filter(Boolean))), [releases]);
  const [selectedVersion, setSelectedVersion] = useState(versions[0] ?? "");
  const version = versions.includes(selectedVersion) ? selectedVersion : (versions[0] ?? "");
  const [result, setResult] = useState<{ key: string; timeline?: Timeline; message?: string } | null>(null);
  const timelineKey = `${projectId}:${version}`;
  const demoTimeline: Timeline | null = useMemo(() => {
    if (!isDemo) return null;
    const targetVersion = version || "1.4.2";
    const matchedRel = releases.find((r) => r.version === targetVersion);
    const anchorMs = matchedRel?.releasedAt ? Date.parse(matchedRel.releasedAt) : Date.parse("2026-12-07T00:00:00Z");
    const safeAnchor = Number.isFinite(anchorMs) ? anchorMs : Date.parse("2026-12-07T00:00:00Z");
    const datesAsc = Array.from({ length: 5 }, (_, idx) =>
      new Date(safeAnchor - (4 - idx) * 86_400_000).toISOString().slice(0, 10)
    );
    const npmVals = [310, 480, 620, 740, 890];
    const pypiVals = [140, 210, 275, 330, 395];
    return {
      version: targetVersion,
      releasedAt: datesAsc[0],
      startDate: datesAsc[0],
      endDate: datesAsc[4],
      downloads: [
        {
          source: "npm",
          packageName: "@ritualdev-lab/devpulse-js",
          total: 3040,
          daily: datesAsc.map((date, i) => ({ date, downloads: npmVals[i], share: 68.4 })),
        },
        {
          source: "pypi",
          packageName: "devpulse-sdk",
          total: 1350,
          daily: datesAsc.map((date, i) => ({ date, downloads: pypiVals[i], share: 54.2 })),
        },
      ],
      crashes: {
        newIssues: 1,
        windowTotal: 4,
        lifetimeTotal: 4,
        daily: datesAsc.map((date, i) => ({ date, count: i === 2 ? 2 : i === 4 ? 1 : 0 })),
      },
      crashFree: {
        lifetimeSessions: 14820,
        lifetimeCrashes: 4,
        rate: 99.97,
      },
      caveats: [
        "Demo showcase: release-tagged sessions and multi-registry download snapshots aligned by UTC publish window.",
      ],
    };
  }, [isDemo, version, releases]);

  const current = result?.key === timelineKey ? result : null;
  const timeline = isDemo ? demoTimeline : (current?.timeline ?? null);
  const message = isDemo ? null : (current?.message ?? null);
  const loading = !isDemo && Boolean(version) && !current;

  useEffect(() => {
    if (isDemo || !version) return;
    let active = true;
    fetch(`/api/v1/projects/release-timeline?projectId=${encodeURIComponent(projectId)}&version=${encodeURIComponent(version)}&days=30`)
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { timeline?: Timeline | null; schemaPending?: boolean; error?: string };
        if (!response.ok) {
          if (response.status === 404) throw new Error("No release timeline data for this version yet.");
          throw new Error(body.error || "Could not load release timeline.");
        }
        if (body.schemaPending) throw new Error("Timeline data is waiting for the package snapshot schema or its first refresh.");
        if (!body.timeline) throw new Error("No release timeline data for this version yet.");
        if (active) setResult({ key: timelineKey, timeline: body.timeline });
      })
      .catch((error: unknown) => {
        if (active) setResult({ key: timelineKey, message: error instanceof Error ? error.message : "Could not load release timeline." });
      })
    return () => { active = false; };
  }, [projectId, version, timelineKey, isDemo]);

  const dailyBySource = useMemo(() => {
    const map = new Map<string, Map<string, number | null>>();
    for (const source of timeline?.downloads ?? []) {
      map.set(`${source.source} · ${source.packageName}`, new Map(source.daily.map((day) => [day.date, day.downloads])));
    }
    return map;
  }, [timeline]);
  const dates = useMemo(() => timeline?.crashes.daily.slice().reverse() ?? [], [timeline]);

  return (
    <section className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2"><Activity className="w-4 h-4 text-cyan-400" />Release impact timeline</h2>
          <p className="text-xs text-zinc-400">Daily version downloads and release-tagged crashes after publication.</p>
        </div>
        {versions.length > 0 && !isDemo ? (
          <label className="flex items-center gap-2 text-xs text-zinc-400">Release
            <select value={version} onChange={(event) => setSelectedVersion(event.target.value)} className="max-w-64 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-zinc-100" aria-label="Release timeline version">
              {versions.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        ) : null}
      </div>

      {versions.length === 0 && !isDemo ? <p className="text-xs text-zinc-500">No SDK releases recorded yet. Release timelines appear when the project reports release sessions or tagged crashes.</p>
          : loading ? <p className="inline-flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading release timeline…</p>
            : message ? <p className="text-xs text-amber-300">{message}</p>
              : timeline ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <Metric label="Release date" value={timeline.releasedAt.slice(0, 10)} />
                    <Metric label="Crashes in window" value={timeline.crashes.windowTotal.toLocaleString("en-US")} />
                    <Metric label="New crash issues" value={timeline.crashes.newIssues.toLocaleString("en-US")} />
                    <Metric label="Lifetime crash-free" value={timeline.crashFree.rate === null ? "No session data" : `${timeline.crashFree.rate}%`} />
                  </div>
                  {timeline.downloads.length ? (
                    <div className="overflow-x-auto rounded-lg border border-zinc-800">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-zinc-950 text-zinc-400"><tr><th className="px-3 py-2">UTC date</th>{[...dailyBySource.keys()].map((key) => <th key={key} className="px-3 py-2">{key} downloads</th>)}<th className="px-3 py-2">Crashes</th></tr></thead>
                        <tbody className="divide-y divide-zinc-800/70">{dates.map((day) => <tr key={day.date}><td className="px-3 py-2 font-mono text-zinc-400">{day.date}</td>{[...dailyBySource].map(([key, values]) => <td key={key} className="px-3 py-2 font-mono text-zinc-200">{values.get(day.date) === null || values.get(day.date) === undefined ? "No snapshot" : values.get(day.date)?.toLocaleString("en-US")}</td>)}<td className="px-3 py-2 font-mono text-amber-300">{day.count.toLocaleString("en-US")}</td></tr>)}</tbody>
                      </table>
                    </div>
                  ) : <p className="text-xs text-zinc-500">No per-version download snapshots were collected for this release yet.</p>}
                  <ul className="list-disc space-y-1 pl-4 text-[11px] text-zinc-500">{timeline.caveats.map((caveat) => <li key={caveat}>{caveat}</li>)}</ul>
                </>
              ) : null}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3"><div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div><div className="mt-1 text-sm font-semibold text-zinc-100">{value}</div></div>;
}
