import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMcpAgent3DGraph,
  buildTopology3DGraph,
  buildTrace3DGraph,
  compute3DNodePositions,
} from "../src/lib/charts/three-graph";
import { resolveVizPalette } from "../src/lib/charts/viz-runtime";
import { buildServiceTopologySnapshot } from "../src/lib/idp/topology";

const palette = resolveVizPalette("obsidian");

test("compute3DNodePositions produces deterministic finite 3D coordinates and drops invalid edges", () => {
  const nodes = [
    {
      id: "hub",
      label: "Core",
      role: "hub" as const,
      status: "ok" as const,
      metricLabel: "Root",
      radius: 0.4,
      color: palette.accent,
    },
    {
      id: "a",
      label: "Worker A",
      role: "service" as const,
      status: "ok" as const,
      metricLabel: "10ms",
      radius: 0.3,
      color: palette.success,
    },
    {
      id: "b",
      label: "Worker B",
      role: "dependency" as const,
      status: "warning" as const,
      metricLabel: "90ms",
      radius: 0.3,
      color: palette.warning,
    },
  ];
  const edges = [
    { from: "hub", to: "a", color: palette.accent },
    { from: "hub", to: "missing_node", color: palette.danger },
    { from: "hub", to: "hub", color: palette.danger },
  ];

  const run1 = compute3DNodePositions(nodes, edges, 4.0);
  const run2 = compute3DNodePositions(nodes, edges, 4.0);

  assert.deepEqual(run1, run2);
  assert.equal(run1.nodes.length, 3);
  assert.equal(run1.edges.length, 1);
  for (const n of run1.nodes) {
    assert.equal(n.position.length, 3);
    for (const c of n.position) {
      assert.ok(Number.isFinite(c) && Math.abs(c) <= 4.0);
    }
  }
});

test("buildTopology3DGraph maps service, dependencies, APIs, and defense shields", () => {
  const snapshot = buildServiceTopologySnapshot({
    projectName: "DevPulse Core",
    projectSlug: "devpulse",
    githubRepo: "RitualDev-Lab/devpulse",
    deployments: [
      { status: "success", createdAtMs: Date.now() - 86_400_000, resolvedAtMs: Date.now() - 85_000_000 },
    ],
    defenseEngines: [
      { id: "agentshield", name: "AgentShield", status: "enforced", blocked24h: 12, ruleVersion: "2.4" },
      { id: "dbshield", name: "DBShield", status: "enforced", blocked24h: 4, ruleVersion: "1.9" },
    ],
  });

  const graph = buildTopology3DGraph(snapshot, palette);
  assert.ok(graph.nodes.some((n) => n.role === "hub"));
  assert.ok(graph.nodes.some((n) => n.role === "shield" && n.label === "AgentShield"));
  assert.ok(graph.edges.some((e) => e.relation === "protectedBy"));
});

test("buildTrace3DGraph links parent-child spans and highlights errors and slow spans", () => {
  const graph = buildTrace3DGraph(
    [
      {
        id: "1",
        spanId: "root",
        parentSpanId: null,
        serviceName: "gateway",
        spanName: "POST /checkout",
        statusCode: "ERROR",
        durationMs: 820,
      },
      {
        id: "2",
        spanId: "db",
        parentSpanId: "root",
        serviceName: "turso",
        spanName: "SELECT orders",
        statusCode: "OK",
        durationMs: 560,
      },
      {
        id: "3",
        spanId: "cache",
        parentSpanId: "root",
        serviceName: "kv",
        spanName: "GET session",
        statusCode: "OK",
        durationMs: 18,
      },
    ],
    palette
  );

  assert.equal(graph.nodes.length, 3);
  assert.equal(graph.edges.length, 2);
  assert.equal(graph.nodes.find((n) => n.id === "root")?.status, "error");
  assert.equal(graph.nodes.find((n) => n.id === "db")?.status, "warning");
  assert.equal(graph.nodes.find((n) => n.id === "cache")?.status, "ok");
  assert.deepEqual(buildTrace3DGraph([], palette), { nodes: [], edges: [] });
});

test("buildMcpAgent3DGraph includes custom external tools and allowlist statuses", () => {
  const graph = buildMcpAgent3DGraph(
    "external/docs-mcp",
    [
      {
        toolName: "search_docs",
        calls: 140,
        denied: 0,
        errors: 0,
        errorRatePercent: 0,
        avgDurationMs: 80,
        p50DurationMs: 75,
        p95DurationMs: 150,
        estimatedTokens: 32000,
        estimatedCostUsd: 0.04,
        attributedRevenueUsd: 0,
      },
      {
        toolName: "drop_tables",
        calls: 3,
        denied: 3,
        errors: 0,
        errorRatePercent: 100,
        avgDurationMs: 0,
        p50DurationMs: 0,
        p95DurationMs: 0,
        estimatedTokens: 0,
        estimatedCostUsd: 0,
        attributedRevenueUsd: 0,
      },
    ],
    ["search_docs"],
    "allowlist",
    palette
  );

  assert.equal(graph.nodes[0].role, "hub");
  assert.equal(graph.nodes.find((n) => n.id === "search_docs")?.status, "ok");
  assert.equal(graph.nodes.find((n) => n.id === "drop_tables")?.status, "error");
  assert.equal(graph.edges.length, 2);
});
