import type { DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import type { ServiceTopologySnapshot } from "@/lib/idp/topology";
import type { AggregatedMcpToolMetric } from "@/lib/integrations/mcp-analytics";

export type Graph3DNodeRole = "hub" | "service" | "dependency" | "shield" | "span" | "tool";
export type Graph3DStatus = "ok" | "warning" | "error";

export interface Graph3DNode {
  id: string;
  label: string;
  role: Graph3DNodeRole;
  status: Graph3DStatus;
  metricLabel: string;
  radius: number;
  color: string;
  position: [number, number, number];
}

export interface Graph3DEdge {
  id: string;
  from: string;
  to: string;
  relation?: string;
  color: string;
  pulseSpeed: number;
  status: Graph3DStatus;
}

export interface Graph3DDataset {
  nodes: Graph3DNode[];
  edges: Graph3DEdge[];
}

export interface RawGraphNodeInput {
  id: string;
  label: string;
  role: Graph3DNodeRole;
  status: Graph3DStatus;
  metricLabel: string;
  radius: number;
  color: string;
  tier?: number;
}

export interface RawGraphEdgeInput {
  from: string;
  to: string;
  relation?: string;
  color: string;
  pulseSpeed?: number;
  status?: Graph3DStatus;
}

/**
 * Computes deterministic 3D coordinates using golden-spiral spherical initialization
 * followed by bounded repulsion + edge-spring relaxation.
 */
export function compute3DNodePositions(
  rawNodes: RawGraphNodeInput[],
  rawEdges: RawGraphEdgeInput[],
  spreadRadius = 4.2
): Graph3DDataset {
  if (rawNodes.length === 0) {
    return { nodes: [], edges: [] };
  }

  const count = rawNodes.length;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const pos = new Map<string, [number, number, number]>();
  const vel = new Map<string, [number, number, number]>();

  rawNodes.forEach((node, idx) => {
    if (node.role === "hub" || idx === 0 && node.tier === 0) {
      pos.set(node.id, [0, 0, 0]);
    } else {
      const t = (idx + 0.5) / Math.max(1, count);
      const y = 1 - 2 * t;
      const rSlice = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * (idx + 1);
      const shell =
        typeof node.tier === "number"
          ? spreadRadius * (0.45 + Math.min(1.1, node.tier * 0.25))
          : spreadRadius * 0.78;
      pos.set(node.id, [
        Math.cos(theta) * rSlice * shell,
        y * shell * 0.72,
        Math.sin(theta) * rSlice * shell,
      ]);
    }
    vel.set(node.id, [0, 0, 0]);
  });

  // Fixed-iteration deterministic force relaxation (zero random seed drift)
  const iterations = 48;
  const repulsionK = 2.6;
  const springK = 0.08;
  const idealEdgeLen = Math.max(1.9, spreadRadius * 0.58);

  for (let iter = 0; iter < iterations; iter++) {
    // Pairwise Coulomb repulsion
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const a = rawNodes[i];
        const b = rawNodes[j];
        const pa = pos.get(a.id)!;
        const pb = pos.get(b.id)!;
        const dx = pa[0] - pb[0];
        const dy = pa[1] - pb[1];
        const dz = pa[2] - pb[2];
        const distSq = dx * dx + dy * dy + dz * dz + 0.04;
        const dist = Math.sqrt(distSq);
        const force = Math.min(1.4, repulsionK / distSq) * 0.035;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        const fz = (dz / dist) * force;
        const va = vel.get(a.id)!;
        const vb = vel.get(b.id)!;
        va[0] += fx;
        va[1] += fy;
        va[2] += fz;
        vb[0] -= fx;
        vb[1] -= fy;
        vb[2] -= fz;
      }
    }

    // Hooke edge attraction
    for (const edge of rawEdges) {
      const pa = pos.get(edge.from);
      const pb = pos.get(edge.to);
      if (!pa || !pb) continue;
      const dx = pb[0] - pa[0];
      const dy = pb[1] - pa[1];
      const dz = pb[2] - pa[2];
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.01;
      const disp = (dist - idealEdgeLen) * springK;
      const fx = (dx / dist) * disp;
      const fy = (dy / dist) * disp;
      const fz = (dz / dist) * disp;
      const va = vel.get(edge.from)!;
      const vb = vel.get(edge.to)!;
      va[0] += fx;
      va[1] += fy;
      va[2] += fz;
      vb[0] -= fx;
      vb[1] -= fy;
      vb[2] -= fz;
    }

    // Apply damping, soft centering, and anchor hub near origin
    for (const node of rawNodes) {
      const p = pos.get(node.id)!;
      const v = vel.get(node.id)!;
      if (node.role === "hub") {
        p[0] *= 0.25;
        p[1] *= 0.25;
        p[2] *= 0.25;
        v[0] = 0;
        v[1] = 0;
        v[2] = 0;
        continue;
      }
      v[0] = (v[0] - p[0] * 0.018) * 0.78;
      v[1] = (v[1] - p[1] * 0.018) * 0.78;
      v[2] = (v[2] - p[2] * 0.018) * 0.78;
      p[0] = Math.max(-spreadRadius, Math.min(spreadRadius, p[0] + v[0]));
      p[1] = Math.max(-spreadRadius * 0.8, Math.min(spreadRadius * 0.8, p[1] + v[1]));
      p[2] = Math.max(-spreadRadius, Math.min(spreadRadius, p[2] + v[2]));
    }
  }

  const nodeIds = new Set(rawNodes.map((n) => n.id));
  const nodes: Graph3DNode[] = rawNodes.map((n) => {
    const coords = pos.get(n.id) || [0, 0, 0];
    return {
      id: n.id,
      label: n.label,
      role: n.role,
      status: n.status,
      metricLabel: n.metricLabel,
      radius: n.radius,
      color: n.color,
      position: [
        Number(coords[0].toFixed(3)),
        Number(coords[1].toFixed(3)),
        Number(coords[2].toFixed(3)),
      ],
    };
  });

  const edges: Graph3DEdge[] = rawEdges
    .filter((e) => nodeIds.has(e.from) && nodeIds.has(e.to) && e.from !== e.to)
    .map((e, idx) => ({
      id: `${e.from}->${e.to}:${idx}`,
      from: e.from,
      to: e.to,
      relation: e.relation,
      color: e.color,
      pulseSpeed: e.pulseSpeed ?? 0.55,
      status: e.status ?? "ok",
    }));

  return { nodes, edges };
}

/**
 * Converts IDP catalog topology (`catalog-info.yaml` + Defense shields + DORA) into a 3D constellation.
 */
export function buildTopology3DGraph(
  topology: ServiceTopologySnapshot,
  palette: DevPulseVizPalette
): Graph3DDataset {
  const defenseMap = new Map(
    topology.defense.engines.map((eng) => [eng.name.toLowerCase(), eng])
  );

  const rawNodes: RawGraphNodeInput[] = topology.nodes.map((n, idx) => {
    if (n.kind === "service") {
      return {
        id: n.id,
        label: n.label,
        role: "hub",
        status: topology.dora.changeFailureRatePct > 15 ? "warning" : "ok",
        metricLabel: `${topology.dora.deployFrequencyPerWeek}/wk deploys · ${topology.dora.changeFailureRatePct}% CFR`,
        radius: 0.48,
        color: palette.accent,
        tier: 0,
      };
    }
    if (n.kind === "defense_engine") {
      const eng = defenseMap.get(n.label.toLowerCase());
      return {
        id: n.id,
        label: n.label,
        role: "shield",
        status: eng?.status === "enforced" ? "ok" : "warning",
        metricLabel: eng
          ? `${eng.blocked24h} blocked (24h) · v${eng.ruleVersion}`
          : "Defense engine",
        radius: 0.34,
        color: palette.success,
        tier: 1,
      };
    }
    if (n.kind === "api") {
      return {
        id: n.id,
        label: n.label,
        role: "service",
        status: "ok",
        metricLabel: "Exposed API surface",
        radius: 0.3,
        color: palette.series[1],
        tier: 1,
      };
    }
    return {
      id: n.id,
      label: n.label,
      role: "dependency",
      status: "ok",
      metricLabel: n.owner ? `Owner: ${n.owner}` : "Service dependency",
      radius: 0.28 + ((idx % 3) * 0.02),
      color: palette.series[3],
      tier: 2,
    };
  });

  const rawEdges: RawGraphEdgeInput[] = topology.edges.map((e) => ({
    from: e.from,
    to: e.to,
    relation: e.relation,
    color:
      e.relation === "protectedBy"
        ? palette.success
        : e.relation === "providesApi"
          ? palette.series[1]
          : palette.series[3],
    pulseSpeed: e.relation === "protectedBy" ? 0.8 : 0.5,
    status: "ok",
  }));

  return compute3DNodePositions(rawNodes, rawEdges, 4.0);
}

export interface TraceSpanGraphInput {
  id: string;
  spanId: string;
  parentSpanId: string | null;
  serviceName: string;
  spanName: string;
  statusCode: string;
  durationMs: number;
}

/**
 * Converts distributed OpenTelemetry trace spans into an interactive 3D call graph.
 */
export function buildTrace3DGraph(
  spans: TraceSpanGraphInput[],
  palette: DevPulseVizPalette
): Graph3DDataset {
  if (spans.length === 0) return { nodes: [], edges: [] };

  const maxDur = Math.max(1, ...spans.map((s) => s.durationMs));
  const servicePalette = new Map<string, string>();
  let svcIdx = 0;

  const spanIds = new Set(spans.map((s) => s.spanId));
  const rootSpan = spans.find((s) => !s.parentSpanId || !spanIds.has(s.parentSpanId)) || spans[0];

  const rawNodes: RawGraphNodeInput[] = spans.slice(0, 48).map((sp) => {
    if (!servicePalette.has(sp.serviceName)) {
      servicePalette.set(sp.serviceName, palette.series[svcIdx % palette.series.length]);
      svcIdx++;
    }
    const isError = sp.statusCode === "ERROR";
    const isSlow = sp.durationMs >= 500;
    const isRoot = sp.spanId === rootSpan.spanId;
    return {
      id: sp.spanId,
      label: `${sp.serviceName}: ${sp.spanName}`.slice(0, 38),
      role: isRoot ? "hub" : "span",
      status: isError ? "error" : isSlow ? "warning" : "ok",
      metricLabel: `${sp.durationMs}ms · ${sp.statusCode}`,
      radius: 0.24 + (sp.durationMs / maxDur) * 0.24,
      color: isError
        ? palette.danger
        : isSlow
          ? palette.warning
          : servicePalette.get(sp.serviceName) || palette.accent,
      tier: isRoot ? 0 : 1,
    };
  });

  const rawEdges: RawGraphEdgeInput[] = spans
    .slice(0, 48)
    .filter((sp) => sp.parentSpanId && spanIds.has(sp.parentSpanId))
    .map((sp) => ({
      from: sp.parentSpanId!,
      to: sp.spanId,
      relation: `${sp.durationMs}ms`,
      color: sp.statusCode === "ERROR" ? palette.danger : palette.series[1],
      pulseSpeed: sp.durationMs > 300 ? 0.38 : 0.78,
      status: sp.statusCode === "ERROR" ? "error" : "ok",
    }));

  return compute3DNodePositions(rawNodes, rawEdges, 3.8);
}

/**
 * Converts AI Agent / MCP tool invocations & policy state into a 3D hub-and-spoke constellation.
 */
export function buildMcpAgent3DGraph(
  serverLabel: string,
  tools: AggregatedMcpToolMetric[],
  allowedTools: string[],
  policyMode: "all_allowed" | "allowlist",
  palette: DevPulseVizPalette
): Graph3DDataset {
  const hubId = "mcp_agent_hub";
  const allToolNames = Array.from(
    new Set([
      ...tools.map((t) => t.toolName),
      ...(policyMode === "allowlist" ? allowedTools : []),
    ])
  ).slice(0, 36);

  const metricByName = new Map(tools.map((t) => [t.toolName, t]));
  const maxCalls = Math.max(1, ...tools.map((t) => t.calls));

  const rawNodes: RawGraphNodeInput[] = [
    {
      id: hubId,
      label: serverLabel || "MCP Agent Hub",
      role: "hub",
      status: "ok",
      metricLabel: `${tools.reduce((s, t) => s + t.calls, 0)} calls · ${allToolNames.length} tool(s)`,
      radius: 0.5,
      color: palette.accent,
      tier: 0,
    },
    ...allToolNames.map((name) => {
      const m = metricByName.get(name);
      const isPermitted = policyMode === "all_allowed" || allowedTools.includes(name);
      const hasErrors = Boolean(m && (m.errors > 0 || m.denied > 0));
      const status: Graph3DStatus = !isPermitted
        ? "error"
        : hasErrors
          ? "warning"
          : "ok";
      const ratio = (m?.calls ?? 0) / maxCalls;
      return {
        id: name,
        label: name,
        role: "tool" as const,
        status,
        metricLabel: m
          ? `${m.calls} calls · p50 ${m.p50DurationMs}ms · $${m.estimatedCostUsd.toFixed(4)}`
          : isPermitted
            ? "Allowed (no calls yet)"
            : "Blocked by allowlist",
        radius: 0.24 + ratio * 0.22,
        color:
          status === "error"
            ? palette.danger
            : status === "warning"
              ? palette.warning
              : palette.success,
        tier: 1,
      };
    }),
  ];

  const rawEdges: RawGraphEdgeInput[] = allToolNames.map((name) => {
    const m = metricByName.get(name);
    const isPermitted = policyMode === "all_allowed" || allowedTools.includes(name);
    const status: Graph3DStatus = !isPermitted
      ? "error"
      : m && m.errors > 0
        ? "warning"
        : "ok";
    return {
      from: hubId,
      to: name,
      relation: m ? `${m.calls} calls` : "policy",
      color:
        status === "error"
          ? palette.danger
          : status === "warning"
            ? palette.warning
            : palette.series[1],
      pulseSpeed: m && m.calls > 0 ? Math.min(1.2, 0.35 + (m.calls / maxCalls) * 0.8) : 0.25,
      status,
    };
  });

  return compute3DNodePositions(rawNodes, rawEdges, 3.8);
}
