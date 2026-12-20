"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Workflow,
  Search,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Terminal,
  Copy,
  Check,
  Sparkles,
  Loader2,
  Bug,
  X,
} from "lucide-react";
import type { LoadedWorkspaceReady } from "@/lib/dashboard/load-workspace";
import { WorkspaceShell } from "../WorkspaceShell";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { maskApiKey } from "@/lib/security/mask-key";
import { ActionableEmptyState, WidgetSkeleton } from "../ui/DashboardStates";
import { ForceGraph3DCard } from "@/components/charts/ForceGraph3DCard";
import { buildTrace3DGraph } from "@/lib/charts/three-graph";
import { InfrastructurePanel } from "../InfrastructurePanel";

interface TraceRow {
  id: string;
  traceId: string;
  serviceName: string;
  rootSpanName: string;
  status: "ok" | "error" | "unset";
  spanCount: number;
  durationMs: number;
  startedAt: string;
  httpMethod: string | null;
  httpRoute: string | null;
  httpStatusCode: number | null;
  linkedErrorId: string | null;
}

interface SpanRow {
  id: string;
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  serviceName: string;
  spanName: string;
  kind: string;
  statusCode: string;
  statusMessage: string | null;
  startTimeMs: number;
  endTimeMs: number;
  durationMs: number;
  attributesJson: string | null;
  eventsJson: string | null;
}

interface LinkedErrorSummary {
  id: string;
  errorName: string;
  message: string;
  runtime: string;
  version: string | null;
  routePath: string | null;
  createdAt: string;
}

interface RumReplayEventSummary {
  id: string;
  pathname: string;
  deviceType?: string | null;
  browser?: string | null;
  createdAt: string;
}

const SERVICE_COLORS = [
  "bg-indigo-500 border-indigo-400",
  "bg-cyan-500 border-cyan-400",
  "bg-emerald-500 border-emerald-400",
  "bg-purple-500 border-purple-400",
  "bg-amber-500 border-amber-400",
];

const DEMO_TRACE_LIST: TraceRow[] = [
  {
    id: "tr_demo_1",
    traceId: "demo_trace_9f8a2c1b",
    serviceName: "edge-gateway",
    rootSpanName: "POST /api/billing/quote",
    status: "error",
    spanCount: 4,
    durationMs: 790,
    startedAt: "2026-11-26T22:00:00.000Z",
    httpMethod: "POST",
    httpRoute: "/api/billing/quote",
    httpStatusCode: 502,
    linkedErrorId: "demo_err_1",
  },
  {
    id: "tr_demo_2",
    traceId: "demo_trace_4a12e0c8",
    serviceName: "web-app",
    rootSpanName: "GET /dashboard",
    status: "ok",
    spanCount: 3,
    durationMs: 145,
    startedAt: "2026-11-26T21:55:00.000Z",
    httpMethod: "GET",
    httpRoute: "/dashboard",
    httpStatusCode: 200,
    linkedErrorId: null,
  },
];

const DEMO_SPANS: Record<string, SpanRow[]> = {
  demo_trace_9f8a2c1b: [
    {
      id: "sp_1",
      traceId: "demo_trace_9f8a2c1b",
      spanId: "span_root",
      parentSpanId: null,
      serviceName: "edge-gateway",
      spanName: "POST /api/billing/quote",
      kind: "SERVER",
      statusCode: "ERROR",
      statusMessage: "Upstream payment quote timed out",
      startTimeMs: 1000,
      endTimeMs: 1790,
      durationMs: 790,
      attributesJson: '{"http.method":"POST","http.route":"/api/billing/quote","http.status_code":502}',
      eventsJson: '[{"name":"exception","attributes":{"exception.type":"UpstreamTimeoutError"}}]',
    },
    {
      id: "sp_2",
      traceId: "demo_trace_9f8a2c1b",
      spanId: "span_auth",
      parentSpanId: "span_root",
      serviceName: "auth-service",
      spanName: "verifySessionToken",
      kind: "INTERNAL",
      statusCode: "OK",
      statusMessage: null,
      startTimeMs: 1015,
      endTimeMs: 1065,
      durationMs: 50,
      attributesJson: '{"auth.provider":"github","cache.hit":true}',
      eventsJson: "[]",
    },
    {
      id: "sp_3",
      traceId: "demo_trace_9f8a2c1b",
      spanId: "span_db",
      parentSpanId: "span_root",
      serviceName: "turso-db",
      spanName: "SELECT subscription_quotas",
      kind: "CLIENT",
      statusCode: "OK",
      statusMessage: null,
      startTimeMs: 1070,
      endTimeMs: 1680,
      durationMs: 610,
      attributesJson: '{"db.system":"sqlite","db.statement":"SELECT * FROM projects WHERE id = ?"}',
      eventsJson: '[{"name":"slow_query_threshold_exceeded","durationMs":610}]',
    },
    {
      id: "sp_4",
      traceId: "demo_trace_9f8a2c1b",
      spanId: "span_stripe",
      parentSpanId: "span_root",
      serviceName: "stripe-client",
      spanName: "POST v1/quotes",
      kind: "CLIENT",
      statusCode: "ERROR",
      statusMessage: "502 Bad Gateway",
      startTimeMs: 1685,
      endTimeMs: 1785,
      durationMs: 100,
      attributesJson: '{"http.status_code":502,"peer.service":"api.stripe.com"}',
      eventsJson: "[]",
    },
  ],
  demo_trace_4a12e0c8: [
    {
      id: "sp_2_1",
      traceId: "demo_trace_4a12e0c8",
      spanId: "span_web",
      parentSpanId: null,
      serviceName: "web-app",
      spanName: "GET /dashboard",
      kind: "SERVER",
      statusCode: "OK",
      statusMessage: null,
      startTimeMs: 2000,
      endTimeMs: 2145,
      durationMs: 145,
      attributesJson: '{"http.method":"GET","http.route":"/dashboard","http.status_code":200}',
      eventsJson: "[]",
    },
  ],
};

function computeSpanDepthMap(spans: SpanRow[]): Map<string, number> {
  const byId = new Map(spans.map((s) => [s.spanId, s]));
  const depths = new Map<string, number>();

  function getDepth(spanId: string, seen = new Set<string>()): number {
    if (depths.has(spanId)) return depths.get(spanId)!;
    if (seen.has(spanId)) return 0;
    seen.add(spanId);
    const sp = byId.get(spanId);
    if (!sp || !sp.parentSpanId || !byId.has(sp.parentSpanId)) {
      depths.set(spanId, 0);
      return 0;
    }
    const d = getDepth(sp.parentSpanId, seen) + 1;
    depths.set(spanId, d);
    return d;
  }

  for (const s of spans) getDepth(s.spanId);
  return depths;
}

export function TracesFullView({ workspace }: { workspace: LoadedWorkspaceReady }) {
  const { initialData, projects, customDomain, storageTier, isDemo } = workspace;
  const project = initialData.project;
  const searchParams = useSearchParams();
  const initialTraceId = searchParams.get("traceId") || "";

  const [traces, setTraces] = useState<TraceRow[]>([]);
  const [selectedTraceId, setSelectedTraceId] = useState(initialTraceId);
  const [selectedSpans, setSelectedSpans] = useState<SpanRow[]>([]);
  const [linkedErrors, setLinkedErrors] = useState<LinkedErrorSummary[]>([]);
  const [rumEvents, setRumEvents] = useState<RumReplayEventSummary[]>([]);
  const [inspectedSpan, setInspectedSpan] = useState<SpanRow | null>(null);
  const [searchQ, setSearchQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "error" | "ok">("all");
  const [httpBucket, setHttpBucket] = useState<"all" | "2xx" | "4xx" | "5xx">("all");
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [sendingSample, setSendingSample] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [activeTab, setActiveTab] = useState<"traces" | "infra">("traces");

  const loadTraces = useCallback(async () => {
    if (isDemo) {
      setTraces(DEMO_TRACE_LIST);
      if (!selectedTraceId && DEMO_TRACE_LIST.length > 0) {
        setSelectedTraceId(DEMO_TRACE_LIST[0].traceId);
      }
      return;
    }
    setLoadingList(true);
    try {
      const res = await fetch(`/api/v1/traces?projectId=${encodeURIComponent(project.id)}`);
      const data = await res.json();
      if (res.ok) {
        const fetched = (data.traces || []) as TraceRow[];
        setTraces(fetched);
        if (!selectedTraceId && fetched.length > 0) {
          setSelectedTraceId(fetched[0].traceId);
        }
      }
    } finally {
      setLoadingList(false);
    }
  }, [project.id, selectedTraceId, isDemo]);

  const loadTraceDetail = useCallback(async () => {
    if (!selectedTraceId) {
      setSelectedSpans([]);
      setLinkedErrors([]);
      setRumEvents([]);
      return;
    }
    if (isDemo && DEMO_SPANS[selectedTraceId]) {
      const spans = DEMO_SPANS[selectedTraceId];
      setSelectedSpans(spans);
      setLinkedErrors([]);
      setRumEvents([
        {
          id: "rum_demo_1",
          pathname: "/checkout",
          deviceType: "Desktop",
          browser: "Chrome",
          createdAt: new Date().toISOString(),
        },
      ]);
      setInspectedSpan(spans[0] || null);
      return;
    }
    setLoadingDetail(true);
    try {
      const [traceRes, corrRes] = await Promise.all([
        fetch(
          `/api/v1/traces?projectId=${encodeURIComponent(project.id)}&traceId=${encodeURIComponent(selectedTraceId)}`
        ),
        fetch(
          `/api/v1/traces/${encodeURIComponent(selectedTraceId)}?projectId=${encodeURIComponent(project.id)}`
        ).catch(() => null),
      ]);
      const data = await traceRes.json();
      if (traceRes.ok) {
        const spans = (data.spans || []) as SpanRow[];
        setSelectedSpans(spans);
        setLinkedErrors(data.linkedErrors || []);
        setInspectedSpan(spans[0] || null);
      }
      if (corrRes?.ok) {
        const corrJson = await corrRes.json();
        const rums = corrJson?.correlation?.rumEvents;
        setRumEvents(Array.isArray(rums) ? rums : []);
        if ((!data?.linkedErrors || data.linkedErrors.length === 0) && Array.isArray(corrJson?.correlation?.crashes)) {
          setLinkedErrors(corrJson.correlation.crashes);
        }
      } else {
        setRumEvents([]);
      }
    } finally {
      setLoadingDetail(false);
    }
  }, [project.id, selectedTraceId, isDemo]);

  useEffect(() => {
    loadTraces();
  }, [loadTraces]);

  useEffect(() => {
    loadTraceDetail();
  }, [loadTraceDetail]);

  const filteredTraces = useMemo(() => {
    return traces.filter((t) => {
      if (statusFilter !== "all" && t.status !== statusFilter) return false;
      if (httpBucket !== "all") {
        const code = t.httpStatusCode ?? (t.status === "error" ? 500 : 200);
        if (httpBucket === "2xx" && (code < 200 || code >= 300)) return false;
        if (httpBucket === "4xx" && (code < 400 || code >= 500)) return false;
        if (httpBucket === "5xx" && code < 500) return false;
      }
      if (searchQ.trim()) {
        const q = searchQ.toLowerCase();
        return (
          t.traceId.toLowerCase().includes(q) ||
          t.rootSpanName.toLowerCase().includes(q) ||
          t.serviceName.toLowerCase().includes(q) ||
          (t.httpRoute || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [traces, statusFilter, httpBucket, searchQ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "j" || e.key === "k") {
        if (filteredTraces.length === 0) return;
        const idx = filteredTraces.findIndex((t) => t.traceId === selectedTraceId);
        const nextIdx =
          idx === -1
            ? 0
            : e.key === "j"
            ? (idx + 1) % filteredTraces.length
            : (idx - 1 + filteredTraces.length) % filteredTraces.length;
        setSelectedTraceId(filteredTraces[nextIdx].traceId);
      } else if (e.key === "Escape") {
        setInspectedSpan(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filteredTraces, selectedTraceId]);

  const waterfallMeta = useMemo(() => {
    if (selectedSpans.length === 0) {
      return { minStart: 0, totalDuration: 1, depthMap: new Map<string, number>(), serviceColorMap: new Map<string, string>() };
    }
    const minStart = Math.min(...selectedSpans.map((s) => s.startTimeMs));
    const maxEnd = Math.max(...selectedSpans.map((s) => s.endTimeMs));
    const totalDuration = Math.max(1, maxEnd - minStart);
    const depthMap = computeSpanDepthMap(selectedSpans);

    const services = Array.from(new Set(selectedSpans.map((s) => s.serviceName)));
    const serviceColorMap = new Map<string, string>();
    services.forEach((svc, idx) => {
      serviceColorMap.set(svc, SERVICE_COLORS[idx % SERVICE_COLORS.length]);
    });

    return { minStart, totalDuration, depthMap, serviceColorMap };
  }, [selectedSpans]);

  const handleSendSampleTrace = async () => {
    if (isDemo) return;
    setSendingSample(true);
    try {
      const res = await fetch("/api/v1/traces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id }),
      });
      const d = await res.json();
      if (res.ok && d.traceId) {
        await loadTraces();
        setSelectedTraceId(d.traceId);
      }
    } finally {
      setSendingSample(false);
    }
  };

  const otlpEndpoint = `${PUBLIC_APP_URL}/api/v1/ingest/otlp/traces`;
  const otlpSnippet = `export OTEL_EXPORTER_OTLP_TRACES_ENDPOINT="${otlpEndpoint}"
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer ${maskApiKey(project.telemetryApiKey, "YOUR_API_KEY")}"`;

  return (
    <WorkspaceShell
      currentProject={{ ...project, telemetryApiKey: project.telemetryApiKey }}
      projects={projects}
      storageTier={storageTier}
      customDomain={customDomain}
      isDemo={isDemo}
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
              <Workflow className="w-6 h-6 text-cyan-400" />
              <span>Distributed Tracing (OpenTelemetry OTLP)</span>
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              Jaeger / Tempo-style flame graph waterfall linked directly to crash events via <code className="text-zinc-200">traceId</code>.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab("traces")}
                className={`px-3 py-1.5 rounded-lg font-medium transition ${
                  activeTab === "traces" ? "bg-indigo-600 text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Distributed Traces
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("infra")}
                className={`px-3 py-1.5 rounded-lg font-medium transition ${
                  activeTab === "infra" ? "bg-cyan-600 text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Infrastructure (hostmetrics)
              </button>
            </div>
            {!isDemo && activeTab === "traces" && (
              <button
                type="button"
                disabled={sendingSample}
                onClick={handleSendSampleTrace}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/40 text-cyan-200 text-xs font-semibold transition"
              >
                {sendingSample ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>Emit Sample Multi-Service Trace</span>
              </button>
            )}
          </div>
        </div>

        {activeTab === "infra" && (
          <InfrastructurePanel projectId={project.id} isDemo={isDemo} />
        )}

        {activeTab === "traces" && (
          <div className="space-y-6">

        {/* OTLP Endpoint Quick Config */}
        <div className="p-4 rounded-2xl bg-zinc-900/80 border border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="w-4 h-4 text-cyan-400 shrink-0" />
            <code className="text-[11px] font-mono text-zinc-300 truncate">
              POST {otlpEndpoint} (OTLP/HTTP JSON)
            </code>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(otlpSnippet);
              setCopiedCurl(true);
              setTimeout(() => setCopiedCurl(false), 1500);
            }}
            className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs text-white font-semibold flex items-center gap-1.5 shrink-0"
          >
            {copiedCurl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedCurl ? "Copied OTLP Env" : "Copy OTEL Env Config"}</span>
          </button>
        </div>

        {/* Split Trace Explorer + Flame Graph Waterfall */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Trace List */}
          <div className="lg:col-span-4 p-4 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Filter service, route, traceId..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white"
              >
                <option value="all">All</option>
                <option value="error">Errors</option>
                <option value="ok">OK</option>
              </select>
            </div>
            <div className="flex items-center gap-1 bg-zinc-950 p-1 rounded-xl border border-zinc-800 text-[10px] font-mono">
              {(["all", "2xx", "4xx", "5xx"] as const).map((bucket) => (
                <button
                  key={bucket}
                  type="button"
                  onClick={() => setHttpBucket(bucket)}
                  className={`flex-1 py-1 rounded-lg uppercase font-semibold transition ${
                    httpBucket === bucket
                      ? bucket === "5xx"
                        ? "bg-red-600 text-white"
                        : bucket === "4xx"
                        ? "bg-amber-600 text-white"
                        : "bg-cyan-600 text-white"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {bucket === "all" ? "All HTTP" : bucket}
                </button>
              ))}
            </div>

            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {loadingList && traces.length === 0 ? (
                <WidgetSkeleton variant="list" rows={4} />
              ) : filteredTraces.length === 0 ? (
                <ActionableEmptyState
                  icon={<Workflow className="w-5 h-5 text-cyan-400" />}
                  title="No OpenTelemetry traces recorded"
                  description="Send OTLP HTTP/JSON spans directly or emit a multi-service sample trace to inspect flame graphs."
                  sdkSnippet={otlpSnippet}
                  primaryLabel="Emit Sample Multi-Service Trace"
                  primaryBusy={sendingSample}
                  onPrimaryAction={!isDemo ? handleSendSampleTrace : undefined}
                />
              ) : (
                filteredTraces.map((tr) => {
                  const active = tr.traceId === selectedTraceId;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => setSelectedTraceId(tr.traceId)}
                      className={`w-full text-left p-3 rounded-xl border transition space-y-1.5 ${
                        active
                          ? "bg-cyan-600/15 border-cyan-500/50"
                          : "bg-zinc-950 border-zinc-800 hover:border-zinc-700"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white truncate">
                          {tr.rootSpanName}
                        </span>
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded-full font-bold ${
                            tr.status === "error"
                              ? "bg-red-500/20 text-red-300"
                              : "bg-emerald-500/15 text-emerald-300"
                          }`}
                        >
                          {tr.durationMs}ms
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
                        <span>{tr.serviceName}</span>
                        <span>{tr.spanCount} spans</span>
                      </div>
                      <div className="text-[10px] text-zinc-500 font-mono truncate">
                        {tr.traceId}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Interactive Flame Graph & Span Inspector */}
          <div className="lg:col-span-8 p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-4">
            {loadingDetail ? (
              <div className="py-12 text-center text-xs text-zinc-400">
                Rendering trace flame graph...
              </div>
            ) : selectedSpans.length === 0 ? (
              <div className="py-12 text-center text-xs text-zinc-500">
                Select a trace on the left to inspect its service spans &amp; flame graph waterfall.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-800">
                  <div>
                    <div className="text-sm font-bold text-white flex items-center gap-2">
                      {selectedSpans.some((s) => s.statusCode === "ERROR") ? (
                        <AlertTriangle className="w-4 h-4 text-red-400" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      )}
                      <span>Trace {selectedTraceId.slice(0, 16)}...</span>
                    </div>
                    <div className="text-[11px] text-zinc-400 font-mono mt-0.5">
                      Total Duration: <strong className="text-white">{waterfallMeta.totalDuration}ms</strong> •{" "}
                      {selectedSpans.length} span(s)
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-400">
                    <Clock className="w-3.5 h-3.5" />
                    <span>0ms &rarr; {waterfallMeta.totalDuration}ms</span>
                  </div>
                </div>

                {/* Linked Crash Alert */}
                {linkedErrors.length > 0 && (
                  <div className="p-3 rounded-xl bg-red-950/40 border border-red-700/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-red-200">
                      <Bug className="w-4 h-4 text-red-400 shrink-0" />
                      <span>
                        Linked Crash: <strong>{linkedErrors[0].errorName}</strong> —{" "}
                        {linkedErrors[0].message.slice(0, 100)}
                      </span>
                    </div>
                    <Link
                      href={`/dashboard/crashes?project=${encodeURIComponent(project.slug)}&eventId=${encodeURIComponent(linkedErrors[0].id)}${isDemo ? "&demo=1" : ""}`}
                      className="text-[11px] font-semibold text-red-300 underline"
                    >
                      Inspect Crash &amp; Session Replay &rarr;
                    </Link>
                  </div>
                )}

                {/* RUM traceparent Session Replay Correlation */}
                {rumEvents.length > 0 && (
                  <div className="p-3 rounded-xl bg-cyan-950/25 border border-cyan-700/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="text-cyan-200 font-mono text-[11px]">
                      RUM Session Replay (`traceparent`): <span className="text-white font-semibold">{rumEvents[0].pathname}</span>{" "}
                      ({rumEvents[0].browser || "Browser"} / {rumEvents[0].deviceType || "Desktop"})
                    </div>
                    <Link
                      href={`/dashboard/crashes?project=${encodeURIComponent(project.slug)}${linkedErrors[0] ? `&eventId=${encodeURIComponent(linkedErrors[0].id)}` : ""}${isDemo ? "&demo=1" : ""}`}
                      className="text-[11px] font-semibold text-cyan-300 underline"
                    >
                      Jump to Replay &amp; Breadcrumbs &rarr;
                    </Link>
                  </div>
                )}

                {selectedSpans.length > 0 && (
                  <ForceGraph3DCard
                    title="3D Distributed Span Graph"
                    subtitle="Click any 3D span node to inspect its attributes, duration, and errors below"
                    buildDataset={(palette) => buildTrace3DGraph(selectedSpans, palette)}
                    selectedNodeId={inspectedSpan?.spanId ?? null}
                    onSelectNode={(node) => {
                      const match = selectedSpans.find((sp) => sp.spanId === node.id);
                      if (match) setInspectedSpan(match);
                    }}
                  />
                )}

                {/* Flame Graph / Waterfall Rows */}
                <div className="space-y-1.5">
                  {selectedSpans.map((sp) => {
                    const depth = waterfallMeta.depthMap.get(sp.spanId) || 0;
                    const leftPct = Math.max(
                      0,
                      Math.min(
                        96,
                        ((sp.startTimeMs - waterfallMeta.minStart) / waterfallMeta.totalDuration) * 100
                      )
                    );
                    const widthPct = Math.max(
                      2.5,
                      Math.min(100 - leftPct, (sp.durationMs / waterfallMeta.totalDuration) * 100)
                    );
                    const isErr = sp.statusCode === "ERROR";
                    const svcClass = isErr
                      ? "bg-red-500 border-red-400"
                      : waterfallMeta.serviceColorMap.get(sp.serviceName) || SERVICE_COLORS[0];
                    const isInspected = inspectedSpan?.id === sp.id;

                    return (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => setInspectedSpan(sp)}
                        className={`w-full text-left grid grid-cols-12 items-center gap-2 p-2 rounded-xl border transition ${
                          isInspected
                            ? "bg-zinc-950 border-cyan-500/60"
                            : "bg-zinc-950/60 border-zinc-800/70 hover:border-zinc-700"
                        }`}
                      >
                        <div className="col-span-5 min-w-0 flex items-center gap-1.5">
                          <span
                            style={{ marginLeft: `${Math.min(depth * 14, 56)}px` }}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400 font-mono shrink-0"
                          >
                            {sp.serviceName}
                          </span>
                          <span className="text-xs font-medium text-white truncate">
                            {sp.spanName}
                          </span>
                          {sp.durationMs >= 500 && (
                            <span className="text-[9px] px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-mono font-bold shrink-0">
                              SLOW
                            </span>
                          )}
                        </div>
                        <div className="col-span-6 h-5 rounded bg-zinc-900/90 relative overflow-hidden">
                          <div
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            className={`absolute top-1 bottom-1 rounded border ${svcClass} opacity-90`}
                          />
                        </div>
                        <div className={`col-span-1 text-right text-[11px] font-mono ${sp.durationMs >= 500 ? "text-amber-300 font-bold" : "text-zinc-300"}`}>
                          {sp.durationMs}ms
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Span Attributes & Events Inspector */}
                {inspectedSpan && (
                  <div className="p-4 rounded-xl bg-zinc-950 border border-cyan-500/40 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-white">
                        Span Inspector: {inspectedSpan.spanName} ({inspectedSpan.kind})
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-zinc-400">
                          spanId={inspectedSpan.spanId} • {inspectedSpan.durationMs}ms
                        </span>
                        <button
                          type="button"
                          onClick={() => setInspectedSpan(null)}
                          className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
                          title="Close span inspector"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {inspectedSpan.statusMessage && (
                      <div className="p-2 rounded bg-red-950/50 border border-red-800/50 text-red-200 font-mono text-[11px]">
                        Error: {inspectedSpan.statusMessage}
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold mb-1">
                          OTEL Span Attributes
                        </div>
                        <pre className="p-3 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-cyan-200 overflow-x-auto max-h-48">
                          {(() => {
                            try {
                              return JSON.stringify(
                                JSON.parse(inspectedSpan.attributesJson || "{}"),
                                null,
                                2
                              );
                            } catch {
                              return inspectedSpan.attributesJson || "{}";
                            }
                          })()}
                        </pre>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold mb-1">
                          Span Events &amp; Exceptions
                        </div>
                        <pre className="p-3 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-emerald-200 overflow-x-auto max-h-48">
                          {(() => {
                            try {
                              return JSON.stringify(
                                JSON.parse(inspectedSpan.eventsJson || "[]"),
                                null,
                                2
                              );
                            } catch {
                              return inspectedSpan.eventsJson || "[]";
                            }
                          })()}
                        </pre>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
}
