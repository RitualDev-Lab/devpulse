"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Flag,
  GitCommit,
  Link2,
  Loader2,
  Package,
  Radio,
  RotateCcw,
} from "lucide-react";
import type {
  TimelineBucket,
  TimelineStreamKind,
  UnifiedIncidentTimeline as UnifiedIncidentTimelineData,
} from "@/lib/incidents/timeline";

const STREAM_META: Record<
  TimelineStreamKind,
  {
    label: string;
    shortLabel: string;
    pillClass: string;
    barColor: string;
  }
> = {
  git_commit: {
    label: "Git Commits",
    shortLabel: "Commit",
    pillClass: "bg-cyan-500/15 border-cyan-500/35 text-cyan-200",
    barColor: "bg-cyan-400",
  },
  package_release: {
    label: "Package Releases",
    shortLabel: "Package",
    pillClass: "bg-indigo-500/15 border-indigo-500/35 text-indigo-200",
    barColor: "bg-indigo-400",
  },
  feature_flag: {
    label: "Feature Flags",
    shortLabel: "Flag",
    pillClass: "bg-purple-500/15 border-purple-500/35 text-purple-200",
    barColor: "bg-purple-400",
  },
  uptime_transition: {
    label: "Uptime Transitions",
    shortLabel: "Uptime",
    pillClass: "bg-amber-500/15 border-amber-500/35 text-amber-200",
    barColor: "bg-amber-400",
  },
  crash_anomaly: {
    label: "Crash Spikes",
    shortLabel: "Crash",
    pillClass: "bg-rose-500/15 border-rose-500/35 text-rose-200",
    barColor: "bg-rose-500",
  },
};

function StreamIcon({ stream, className }: { stream: TimelineStreamKind; className?: string }) {
  switch (stream) {
    case "git_commit":
      return <GitCommit className={className} />;
    case "package_release":
      return <Package className={className} />;
    case "feature_flag":
      return <Flag className={className} />;
    case "uptime_transition":
      return <Radio className={className} />;
    case "crash_anomaly":
      return <AlertTriangle className={className} />;
  }
}

export function UnifiedIncidentTimeline({
  projectId,
  isDemo,
  compact = false,
}: {
  projectId: string;
  isDemo?: boolean;
  compact?: boolean;
}) {
  const [hours, setHours] = useState<number>(72);
  const [data, setData] = useState<UnifiedIncidentTimelineData | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeStream, setActiveStream] = useState<TimelineStreamKind | "all">("all");
  const [scrubRange, setScrubRange] = useState<[number, number] | null>(null);

  const loadTimeline = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/incidents/timeline?projectId=${encodeURIComponent(projectId)}&hours=${hours}${isDemo ? "&demo=1" : ""}`
      );
      if (res.ok) {
        const json = (await res.json()) as UnifiedIncidentTimelineData;
        setData(json);
        setScrubRange(null);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId, hours, isDemo]);

  useEffect(() => {
    void loadTimeline();
  }, [loadTimeline]);

  const buckets = useMemo(() => data?.buckets ?? [], [data]);
  const maxBar = useMemo(() => {
    if (buckets.length === 0) return 1;
    return Math.max(
      1,
      ...buckets.map((b) => Math.max(b.crashCount, b.eventsCount))
    );
  }, [buckets]);

  const scrubBoundsMs = useMemo(() => {
    if (!scrubRange || buckets.length === 0 || !data) return null;
    const [startIdx, endIdx] = scrubRange;
    const lo = Math.max(0, Math.min(startIdx, endIdx));
    const hi = Math.min(buckets.length - 1, Math.max(startIdx, endIdx));
    const startMs = Date.parse(buckets[lo].bucketStart);
    const endMs = Date.parse(buckets[hi].bucketStart) + data.bucketMinutes * 60_000;
    return { startMs, endMs, startLabel: buckets[lo].label, endLabel: buckets[hi].label };
  }, [scrubRange, buckets, data]);

  const visibleEvents = useMemo(() => {
    if (!data) return [];
    return data.events.filter((ev) => {
      if (activeStream !== "all" && ev.stream !== activeStream) return false;
      if (scrubBoundsMs) {
        const t = Date.parse(ev.timestamp);
        if (t < scrubBoundsMs.startMs || t > scrubBoundsMs.endMs) return false;
      }
      return true;
    });
  }, [data, activeStream, scrubBoundsMs]);

  const handleBucketClick = (idx: number) => {
    if (!scrubRange) {
      setScrubRange([Math.max(0, idx - 1), Math.min(buckets.length - 1, idx + 1)]);
      return;
    }
    const [a, b] = scrubRange;
    if (idx >= Math.min(a, b) && idx <= Math.max(a, b) && Math.abs(b - a) <= 2) {
      setScrubRange(null);
    } else {
      setScrubRange([Math.max(0, idx - 1), Math.min(buckets.length - 1, idx + 1)]);
    }
  };

  if (loading && !data) {
    return (
      <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 flex items-center justify-center gap-2 text-xs text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
        <span>Correlating commits, package releases, feature flags, uptime, and crash spikes...</span>
      </div>
    );
  }

  if (!data) return null;

  const displayedEvents = compact ? visibleEvents.slice(0, 6) : visibleEvents.slice(0, 16);

  return (
    <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-4 min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-400" />
            <span>Unified Incident Timeline (2D Triage Axis)</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Scrub across Git commits, package releases, feature flags, uptime transitions, and crash spikes on a single timeline.
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {([24, 72, 168, 720] as const).map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => setHours(h)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition ${
                hours === h
                  ? "bg-indigo-600/20 border-indigo-500/45 text-indigo-200 font-semibold"
                  : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {h <= 72 ? `${h}h` : `${Math.round(h / 24)}d`}
            </button>
          ))}
          {scrubBoundsMs && (
            <button
              type="button"
              onClick={() => setScrubRange(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-cyan-500/15 border border-cyan-500/35 text-cyan-200 hover:bg-cyan-500/25 transition"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{scrubBoundsMs.startLabel} – {scrubBoundsMs.endLabel}</span>
            </button>
          )}
        </div>
      </div>

      {/* Stream Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveStream("all")}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
            activeStream === "all"
              ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold"
              : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
          }`}
        >
          All Streams ({data.summary.totalEvents})
        </button>
        {(Object.keys(STREAM_META) as TimelineStreamKind[]).map((stream) => {
          const meta = STREAM_META[stream];
          const count = data.summary.countsByStream[stream] || 0;
          const active = activeStream === stream;
          return (
            <button
              key={stream}
              type="button"
              onClick={() => setActiveStream(active ? "all" : stream)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border transition ${
                active
                  ? meta.pillClass + " font-semibold"
                  : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${meta.barColor}`} />
              <span>{meta.label}</span>
              <span className="font-mono opacity-80">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Correlated Cause -> Effect Highlights */}
      {data.correlations.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {data.correlations.slice(0, 2).map((corr) => (
            <div
              key={corr.id}
              className="px-3 py-2 rounded-xl bg-rose-950/25 border border-rose-500/30 flex items-start gap-2 text-xs"
            >
              <Link2 className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-zinc-200 font-medium truncate">
                  <span className="text-cyan-300">{corr.causeTitle}</span>
                  {" → "}
                  <span className="text-rose-300">{corr.effectTitle}</span>
                </div>
                <div className="text-[11px] text-zinc-400">
                  {corr.leadMinutes}m before spike ·{" "}
                  <span className="uppercase font-mono text-[10px] text-amber-300">
                    {corr.confidence} confidence
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Interactive 2D Bucket Scrubber Chart */}
      {buckets.length > 0 && (
        <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Click any time bucket to scrub correlated events</span>
            <span className="font-mono">
              {buckets[0]?.label} → {buckets[buckets.length - 1]?.label}
            </span>
          </div>
          <div className="h-24 flex items-end gap-[2px] overflow-x-auto">
            {buckets.map((bucket: TimelineBucket, idx: number) => {
              const magnitude = Math.max(bucket.crashCount, bucket.eventsCount);
              const heightPct = magnitude === 0 ? 6 : Math.max(14, Math.round((magnitude / maxBar) * 100));
              const inScrub =
                scrubRange !== null &&
                idx >= Math.min(scrubRange[0], scrubRange[1]) &&
                idx <= Math.max(scrubRange[0], scrubRange[1]);

              const colorClass = bucket.anomaly
                ? "bg-rose-500 hover:bg-rose-400"
                : bucket.streams.feature_flag > 0
                  ? "bg-purple-400 hover:bg-purple-300"
                  : bucket.streams.git_commit > 0
                    ? "bg-cyan-400 hover:bg-cyan-300"
                    : bucket.streams.package_release > 0
                      ? "bg-indigo-400 hover:bg-indigo-300"
                      : "bg-zinc-800 hover:bg-zinc-700";

              return (
                <button
                  key={bucket.bucketStart}
                  type="button"
                  onClick={() => handleBucketClick(idx)}
                  title={`${bucket.label}: ${bucket.eventsCount} timeline event(s), ${bucket.crashCount} crash(es)`}
                  className={`flex-1 min-w-0 rounded-t transition-all ${colorClass} ${
                    inScrub ? "ring-1 ring-white opacity-100" : scrubRange ? "opacity-40" : "opacity-90"
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* Chronological Event Feed */}
      {displayedEvents.length === 0 ? (
        <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-400">
          No timeline events matched the selected stream or scrubbed window.
        </div>
      ) : (
        <div className="space-y-2">
          {displayedEvents.map((ev) => {
            const meta = STREAM_META[ev.stream];
            return (
              <div
                key={ev.id}
                className="p-3 rounded-xl bg-zinc-950 border border-zinc-800/90 flex flex-wrap items-start justify-between gap-2"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-medium shrink-0 mt-0.5 ${meta.pillClass}`}
                  >
                    <StreamIcon stream={ev.stream} className="w-3 h-3" />
                    <span>{meta.shortLabel}</span>
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-100 truncate">
                      {ev.title}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate">
                      {ev.summary}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-400 shrink-0">
                  {ev.refId && (
                    <span className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">
                      {ev.refId.slice(0, 18)}
                    </span>
                  )}
                  <span>{new Date(ev.timestamp).toLocaleString()}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
