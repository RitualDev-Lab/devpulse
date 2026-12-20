"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Cpu, HardDrive, Loader2, Server } from "lucide-react";
import type { HostInfraNodeSummary } from "@/lib/telemetry/otlp-metrics";

interface InfraResponse {
  storageEngine: string;
  nodes: HostInfraNodeSummary[];
  summary: {
    hostCount: number;
    totalContainers: number;
    warningHosts: number;
  };
}

export function InfrastructurePanel({
  projectId,
  isDemo = false,
}: {
  projectId: string;
  isDemo?: boolean;
}) {
  const [data, setData] = useState<InfraResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const loadInfra = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/infra?projectId=${encodeURIComponent(projectId)}${isDemo ? "&demo=1" : ""}`,
      );
      if (res.ok) {
        setData((await res.json()) as InfraResponse);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId, isDemo]);

  useEffect(() => {
    void loadInfra();
  }, [loadInfra]);

  if (loading && !data) {
    return (
      <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 flex items-center justify-center gap-2 text-xs text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
        <span>Loading OpenTelemetry hostmetrics &amp; container telemetry...</span>
      </div>
    );
  }

  return (
    <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Server className="w-4 h-4 text-cyan-400" />
            <span>Infrastructure &amp; Container Hostmetrics (OTLP)</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Maps standard OpenTelemetry Collector <code className="text-cyan-300">system.cpu.*</code>,{" "}
            <code className="text-cyan-300">system.memory.*</code>, and <code className="text-cyan-300">container.*</code> metrics sent to{" "}
            <code className="text-zinc-200">POST /api/v1/ingest/otlp/metrics</code>.
          </p>
        </div>
        {data && (
          <div className="flex items-center gap-2 text-[11px] font-mono">
            <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300">
              {data.summary.hostCount} host(s)
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-cyan-300">
              {data.summary.totalContainers} container(s)
            </span>
          </div>
        )}
      </div>

      {!data || data.nodes.length === 0 ? (
        <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-400 space-y-1">
          <div className="font-semibold text-zinc-200">No hostmetrics ingested yet</div>
          <p className="text-zinc-500">
            Point an OpenTelemetry Collector <code className="text-cyan-300">hostmetrics</code> receiver at{" "}
            <code className="text-cyan-300">POST /api/v1/ingest/otlp/metrics</code> with your Bearer API key.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {data.nodes.map((node) => (
            <div
              key={node.hostName}
              className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-mono font-bold text-white truncate">
                    {node.hostName}
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    {node.osType} · {node.containerCount} container(s)
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase border ${
                    node.status === "critical"
                      ? "bg-rose-500/15 border-rose-500/35 text-rose-300"
                      : node.status === "warning"
                        ? "bg-amber-500/15 border-amber-500/35 text-amber-200"
                        : "bg-emerald-500/15 border-emerald-500/35 text-emerald-300"
                  }`}
                >
                  {node.status}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg bg-zinc-900/70 border border-zinc-800/80 space-y-1">
                  <div className="flex items-center justify-between text-zinc-400 text-[11px]">
                    <span className="flex items-center gap-1"><Cpu className="w-3 h-3 text-cyan-400" /> CPU</span>
                    <span className="font-mono text-white font-semibold">{node.cpuPct}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full ${node.cpuPct >= 85 ? "bg-rose-500" : node.cpuPct >= 70 ? "bg-amber-400" : "bg-cyan-400"}`}
                      style={{ width: `${Math.min(100, node.cpuPct)}%` }}
                    />
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-zinc-900/70 border border-zinc-800/80 space-y-1">
                  <div className="flex items-center justify-between text-zinc-400 text-[11px]">
                    <span className="flex items-center gap-1"><HardDrive className="w-3 h-3 text-indigo-400" /> Memory</span>
                    <span className="font-mono text-white font-semibold">
                      {node.memoryUsedMb} MB{node.memoryPct > 0 ? ` (${node.memoryPct}%)` : ""}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full ${node.memoryPct >= 85 ? "bg-rose-500" : node.memoryPct >= 70 ? "bg-amber-400" : "bg-indigo-400"}`}
                      style={{ width: `${Math.min(100, node.memoryPct || 35)}%` }}
                    />
                  </div>
                </div>
              </div>

              {node.containers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {node.containers.slice(0, 6).map((c) => (
                    <span
                      key={c}
                      className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[10px] font-mono text-zinc-300"
                    >
                      {c}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
