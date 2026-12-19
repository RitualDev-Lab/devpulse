"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { ProjectDependencyGraphReport, DependencyNodeView } from "@/lib/security/dependency-graph";
import type { RuntimeTaintSummary } from "@/lib/security/runtime-taint";

type DependencyNodeWithTaint = DependencyNodeView & {
  runtimeTaint?: RuntimeTaintSummary;
};

type DependencyGraphWithTaint = Omit<ProjectDependencyGraphReport, "nodes"> & {
  nodes: DependencyNodeWithTaint[];
};

const GRADE_STYLE: Record<"A" | "B" | "C" | "D" | "F", string> = {
  A: "bg-emerald-500/15 text-emerald-300 border-emerald-500/35",
  B: "bg-cyan-500/15 text-cyan-300 border-cyan-500/35",
  C: "bg-amber-500/15 text-amber-300 border-amber-500/35",
  D: "bg-orange-500/15 text-orange-300 border-orange-500/35",
  F: "bg-red-500/15 text-red-300 border-red-500/35",
};

function encodePkgRoute(ecosystem: string, pkgName: string): string {
  const segs = pkgName
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
  return `/pkg/${encodeURIComponent(ecosystem)}/${segs}`;
}

export function DependencyGraphPanel({
  projectId,
  isDemo,
}: {
  projectId: string;
  isDemo?: boolean;
}) {
  const [graph, setGraph] = useState<DependencyGraphWithTaint | null>(null);
  const [loading, setLoading] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [relationFilter, setRelationFilter] = useState<"all" | "direct" | "transitive">("all");
  const [taintedOnly, setTaintedOnly] = useState(false);
  const [ecoFilter, setEcoFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  const loadGraph = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/security/dependencies?projectId=${encodeURIComponent(projectId)}${isDemo ? "&demo=1" : ""}`
      );
      if (res.ok) {
        const d = (await res.json()) as ProjectDependencyGraphReport;
        setGraph(d);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId, isDemo]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  const handleRescan = async () => {
    if (isDemo) {
      setStatusMsg("Demo mode displays sample npm + PyPI + Go lockfile intelligence.");
      return;
    }
    setRescanning(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/v1/security/dependencies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(data.error || "Lockfile scan failed.");
        return;
      }
      if (data.report) setGraph(data.report);
      setStatusMsg(
        data.message ||
          `Scanned ${data.lockfilesFound?.join(", ") || "lockfiles"} (${data.report?.totalNodes ?? 0} packages).`
      );
    } finally {
      setRescanning(false);
    }
  };

  const ecosystems = useMemo(() => {
    return Object.keys(graph?.byEcosystem || {}).sort();
  }, [graph]);

  const filteredNodes = useMemo(() => {
    if (!graph) return [];
    const q = search.trim().toLowerCase();
    return graph.nodes.filter((n) => {
      if (relationFilter !== "all" && n.relation !== relationFilter) return false;
      if (ecoFilter !== "all" && n.ecosystem !== ecoFilter) return false;
      if (taintedOnly && !n.runtimeTaint?.activeInProd) return false;
      if (
        q &&
        !n.packageName.toLowerCase().includes(q) &&
        !(n.parentPackage || "").toLowerCase().includes(q) &&
        !n.license.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [graph, relationFilter, ecoFilter, taintedOnly, search]);

  const taintedCount = useMemo(
    () => (graph?.nodes || []).filter((n) => n.runtimeTaint?.activeInProd).length,
    [graph]
  );

  return (
    <section className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-cyan-400" />
            <span>Transitive Lockfile Dependency Graph (npm, PyPI, Go)</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Direct and transitive packages parsed from repository lockfiles with OSV.dev CVEs, SPDX license compliance, and per-package Risk Score.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRescan()}
          disabled={rescanning || loading}
          className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          {rescanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          <span>{rescanning ? "Scanning Lockfiles..." : "Rescan Lockfiles"}</span>
        </button>
      </div>

      {statusMsg && (
        <div className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-cyan-300">
          {statusMsg}
        </div>
      )}

      {graph && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
            <div className="text-[11px] text-zinc-400">Total Dependencies</div>
            <div className="text-lg font-bold font-mono text-white">{graph.totalNodes}</div>
            <div className="text-[10px] text-zinc-500">
              {graph.directCount} direct • {graph.transitiveCount} transitive
            </div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
            <div className="text-[11px] text-zinc-400">Lockfiles Linked</div>
            <div className="text-lg font-bold font-mono text-cyan-300">{graph.lockfiles.length}</div>
            <div className="text-[10px] text-zinc-500 truncate">
              {graph.lockfiles.join(", ") || "None scanned yet"}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
            <div className="text-[11px] text-zinc-400">Vulnerable Nodes</div>
            <div className="text-lg font-bold font-mono text-rose-300">{graph.vulnerableNodes}</div>
            <div className="text-[10px] text-zinc-500">{graph.totalVulnerabilities} CVE(s) total</div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
            <div className="text-[11px] text-zinc-400">Runtime Active (Prod)</div>
            <div className="text-lg font-bold font-mono text-rose-300">{taintedCount}</div>
            <div className="text-[10px] text-zinc-500">Seen in Sentry / Crash traces</div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
            <div className="text-[11px] text-zinc-400">SPDX / Max Risk</div>
            <div className="text-lg font-bold font-mono text-amber-300">
              {graph.spdxApprovedCount}/{graph.totalNodes} &bull; {graph.maxRiskScore}
            </div>
            <div className="text-[10px] text-zinc-500">Approved / Peak 0–100 risk</div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter packages, parent, or license..."
            className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder:text-zinc-500"
          />
        </div>
        <div className="flex items-center gap-1 text-[11px]">
          {(["all", "direct", "transitive"] as const).map((rel) => (
            <button
              key={rel}
              type="button"
              onClick={() => setRelationFilter(rel)}
              className={`px-2.5 py-1.5 rounded-lg border font-medium capitalize transition ${
                relationFilter === rel
                  ? "bg-cyan-500/15 border-cyan-500/40 text-cyan-200"
                  : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white"
              }`}
            >
              {rel}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setTaintedOnly((v) => !v)}
          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition ${
            taintedOnly
              ? "bg-rose-500/20 border-rose-500/40 text-rose-200"
              : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white"
          }`}
        >
          Runtime Tainted ({taintedCount})
        </button>
        {ecosystems.length > 0 && (
          <select
            value={ecoFilter}
            onChange={(e) => setEcoFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
          >
            <option value="all">All Ecosystems</option>
            {ecosystems.map((e) => (
              <option key={e} value={e}>
                {e} ({graph?.byEcosystem[e] || 0})
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
          <span>Loading lockfile dependency graph...</span>
        </div>
      ) : !graph || graph.nodes.length === 0 ? (
        <div className="p-6 rounded-xl bg-zinc-950 border border-zinc-800 text-center space-y-2">
          <p className="text-xs text-zinc-400">
            No lockfile dependency graph stored yet for this workspace. Connect a Git repo with{" "}
            <code className="text-zinc-200">package-lock.json</code>,{" "}
            <code className="text-zinc-200">pnpm-lock.yaml</code>,{" "}
            <code className="text-zinc-200">yarn.lock</code>,{" "}
            <code className="text-zinc-200">poetry.lock</code>,{" "}
            <code className="text-zinc-200">uv.lock</code>,{" "}
            <code className="text-zinc-200">requirements.txt</code>, or{" "}
            <code className="text-zinc-200">go.sum</code> and click <strong>Rescan Lockfiles</strong>.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto max-h-96 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-zinc-900 text-zinc-400 text-[11px] border-b border-zinc-800">
              <tr>
                <th className="py-2 px-3">Package</th>
                <th className="py-2 px-3">Version</th>
                <th className="py-2 px-3">Depth</th>
                <th className="py-2 px-3">CVEs</th>
                <th className="py-2 px-3">Runtime Taint</th>
                <th className="py-2 px-3">License</th>
                <th className="py-2 px-3">Risk Score</th>
                <th className="py-2 px-3 text-right">Intel</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {filteredNodes.slice(0, 150).map((n) => (
                <tr key={n.id} className="hover:bg-zinc-900/60">
                  <td className="py-2 px-3">
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] font-mono uppercase text-zinc-300">
                        {n.ecosystem}
                      </span>
                      <span className="font-mono font-semibold text-white">{n.packageName}</span>
                    </div>
                    {n.parentPackage && (
                      <div className="text-[10px] text-zinc-500 mt-0.5">
                        via {n.parentPackage} ({n.sourceFile})
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-3 font-mono text-zinc-300">{n.version || "latest"}</td>
                  <td className="py-2 px-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                        n.relation === "direct"
                          ? "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30"
                          : "bg-zinc-800 text-zinc-300"
                      }`}
                    >
                      {n.relation}
                    </span>
                  </td>
                  <td className="py-2 px-3 font-mono">
                    {n.advisoryCount === 0 ? (
                      <span className="text-emerald-400 inline-flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />0
                      </span>
                    ) : (
                      <span className="text-rose-300 inline-flex items-center gap-1 font-bold">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        {n.advisoryCount}
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-3">
                    {n.runtimeTaint?.activeInProd ? (
                      <div title={n.runtimeTaint.matchedFrame || undefined}>
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-200 font-mono text-[10px] font-bold">
                          ACTIVE IN PROD ({n.runtimeTaint.crashCount})
                        </span>
                        {n.runtimeTaint.sampleErrorName && (
                          <div className="text-[10px] text-rose-300/80 font-mono truncate max-w-[160px] mt-0.5">
                            {n.runtimeTaint.sampleErrorName}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-500 text-[10px] font-mono">
                        Unreachable / Idle
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-3">
                    <span
                      className={`inline-flex items-center gap-1 font-mono text-[11px] ${
                        n.spdxCompliant ? "text-emerald-300" : "text-amber-300"
                      }`}
                    >
                      {n.spdxCompliant && <CheckCircle2 className="w-3 h-3" />}
                      <span>{n.license}</span>
                    </span>
                  </td>
                  <td className="py-2 px-3">
                    <span
                      className={`px-2 py-0.5 rounded border font-mono text-[11px] font-bold ${GRADE_STYLE[n.grade]}`}
                    >
                      {n.riskScore}/100 ({n.grade})
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right">
                    <Link
                      href={encodePkgRoute(n.ecosystem, n.packageName)}
                      className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline"
                    >
                      <span>Report</span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredNodes.length > 150 && (
            <div className="px-3 py-2 text-[11px] text-zinc-500 border-t border-zinc-800">
              Showing top 150 of {filteredNodes.length} matching dependency nodes (sorted by Risk Score).
            </div>
          )}
        </div>
      )}
    </section>
  );
}
