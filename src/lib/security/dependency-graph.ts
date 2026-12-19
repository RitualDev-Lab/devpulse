import crypto from "node:crypto";
import { eq, desc } from "drizzle-orm";
import type { db as DefaultDbType } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { projectDependencyEdges, projectDependencyNodes } from "@/db/schema";
import { fetchDepsDevSummary, type DepsDevAdvisorySummary, type DepsDevSystem } from "@/lib/integrations/deps-dev";
import type { LockfileEdge, LockfileEcosystem, ParsedLockfileDependency } from "@/lib/scanner/lockfiles";
import { createConcurrencyLimiter } from "@/lib/sync/concurrency";
import {
  isSpdxApprovedLicense,
  queryOsvVulnerabilities,
  type CveSeverity,
  type SbomVulnerability,
} from "@/lib/security/sbom";
import { analyzeSupplyChainBehavior, type WatchdogFinding } from "@/lib/security/watchdog";

export interface DependencyNodeView {
  id: string;
  ecosystem: string;
  packageName: string;
  version: string | null;
  relation: "direct" | "transitive";
  edgeKind: "prod" | "dev" | "indirect";
  parentPackage: string | null;
  sourceFile: string;
  license: string;
  spdxCompliant: boolean;
  advisoryCount: number;
  severityCounts: Record<CveSeverity, number>;
  riskScore: number;
  grade: "A" | "B" | "C" | "D" | "F";
  scorecardOverall: number | null;
  sourceRepo: string | null;
  vulnerabilities: SbomVulnerability[];
  watchdogFindings: WatchdogFinding[];
  lastScannedAt: string;
}

export interface ProjectDependencyGraphReport {
  projectId: string;
  totalNodes: number;
  directCount: number;
  transitiveCount: number;
  vulnerableNodes: number;
  totalVulnerabilities: number;
  spdxApprovedCount: number;
  avgRiskScore: number;
  maxRiskScore: number;
  byEcosystem: Record<string, number>;
  lockfiles: string[];
  nodes: DependencyNodeView[];
  edges: Array<{
    fromPackage: string;
    toPackage: string;
    toVersion: string | null;
    ecosystem: string;
    edgeKind: string;
  }>;
}

const DEPS_DEV_ECOSYSTEM_MAP: Record<string, DepsDevSystem> = {
  npm: "NPM",
  pypi: "PYPI",
  crates: "CARGO",
  go: "GO",
};

export function computePackageRiskScore(input: {
  vulnerabilities: readonly SbomVulnerability[];
  watchdogFindings: readonly WatchdogFinding[];
  license: string;
  spdxCompliant: boolean;
  scorecardOverall: number | null;
}): number {
  let score = 0;

  for (const v of input.vulnerabilities) {
    if (v.severity === "CRITICAL") score += 40;
    else if (v.severity === "HIGH") score += 25;
    else if (v.severity === "MEDIUM") score += 12;
    else score += 5;
  }

  for (const f of input.watchdogFindings) {
    if (f.severity === "CRITICAL") score += 35;
    else if (f.severity === "HIGH") score += 20;
    else if (f.severity === "MEDIUM") score += 10;
    else score += 4;
  }

  if (input.license && input.license !== "UNKNOWN" && !input.spdxCompliant) {
    score += 10;
  }

  if (input.scorecardOverall !== null && input.scorecardOverall < 4.5) {
    score += 15;
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

export function computeRiskGrade(riskScore: number): "A" | "B" | "C" | "D" | "F" {
  if (riskScore < 15) return "A";
  if (riskScore < 35) return "B";
  if (riskScore < 60) return "C";
  if (riskScore < 80) return "D";
  return "F";
}

function stableNodeId(projectId: string, eco: string, pkg: string, ver: string | null): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${projectId}|${eco}|${pkg}|${ver || "latest"}`)
    .digest("hex")
    .slice(0, 20);
  return `dep_${hash}`;
}

function stableEdgeId(projectId: string, eco: string, fromPkg: string, toPkg: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${projectId}|${eco}|${fromPkg}|${toPkg}`)
    .digest("hex")
    .slice(0, 20);
  return `edg_${hash}`;
}

export async function enrichAndPersistDependencyGraph(params: {
  projectId: string;
  dependencies: ParsedLockfileDependency[];
  edges: LockfileEdge[];
  skipRemoteNetwork?: boolean;
  maxDepsDevLookups?: number;
  targetDb?: typeof DefaultDbType;
}): Promise<ProjectDependencyGraphReport> {
  const activeDb = params.targetDb ?? (await import("@/db")).db;
  if (!params.targetDb) {
    await ensurePhase4Schema();
  }

  const nowIso = new Date().toISOString();
  const deps = params.dependencies.slice(0, 1200);
  const edges = params.edges.slice(0, 2500);

  // 1. Batch OSV.dev lookups (chunks of 120 packages per POST)
  const osvMap = new Map<string, SbomVulnerability[]>();
  if (!params.skipRemoteNetwork && deps.length > 0) {
    const CHUNK = 120;
    for (let i = 0; i < deps.length; i += CHUNK) {
      const slice = deps.slice(i, i + CHUNK);
      const batchRes = await queryOsvVulnerabilities(
        slice.map((d) => ({
          ecosystem: d.ecosystem,
          packageName: d.packageName,
          version: d.version,
        }))
      );
      for (const [k, v] of batchRes.entries()) {
        osvMap.set(k, v);
      }
    }
  }

  // 2. Bounded deps.dev lookups prioritized for direct packages (stays safely within Workers subrequest limits)
  const depsDevMap = new Map<string, DepsDevAdvisorySummary>();
  if (!params.skipRemoteNetwork && deps.length > 0) {
    const maxLookups = Math.min(20, Math.max(0, params.maxDepsDevLookups ?? 12));
    const prioritized = [...deps].sort((a, b) =>
      a.relation === b.relation ? 0 : a.relation === "direct" ? -1 : 1
    );
    const seenKeys = new Set<string>();
    const targets: ParsedLockfileDependency[] = [];
    for (const d of prioritized) {
      const k = `${d.ecosystem}:${d.packageName}`;
      if (seenKeys.has(k) || !DEPS_DEV_ECOSYSTEM_MAP[d.ecosystem]) continue;
      seenKeys.add(k);
      targets.push(d);
      if (targets.length >= maxLookups) break;
    }

    const limit = createConcurrencyLimiter(4);
    await Promise.all(
      targets.map((d) =>
        limit(async () => {
          const sys = DEPS_DEV_ECOSYSTEM_MAP[d.ecosystem];
          if (!sys) return;
          const summary = await fetchDepsDevSummary(sys, d.packageName).catch(() => null);
          if (summary) depsDevMap.set(`${d.ecosystem}:${d.packageName}`, summary);
        })
      )
    );
  }

  // 3. Behavioral Watchdog (typosquat + scorecard heuristics across all parsed dependencies)
  const watchdogInputs = deps.map((d) => {
    const dd = depsDevMap.get(`${d.ecosystem}:${d.packageName}`);
    return {
      ecosystem: d.ecosystem,
      packageName: d.packageName,
      version: d.version,
      license: dd?.licenses?.[0] || null,
      scorecardOverall: dd?.scorecardOverall ?? null,
      sourceRepo: dd?.sourceRepo ?? null,
    };
  });
  const allFindings = analyzeSupplyChainBehavior(watchdogInputs);
  const findingsByPkg = new Map<string, WatchdogFinding[]>();
  for (const f of allFindings) {
    const k = `${f.ecosystem}:${f.packageName}`;
    const list = findingsByPkg.get(k) || [];
    list.push(f);
    findingsByPkg.set(k, list);
  }

  // 4. Build normalized node records
  const nodeRows: Array<typeof projectDependencyNodes.$inferInsert> = [];
  const viewNodes: DependencyNodeView[] = [];
  const seenNodeIds = new Set<string>();

  for (const d of deps) {
    const id = stableNodeId(params.projectId, d.ecosystem, d.packageName, d.version);
    if (seenNodeIds.has(id)) continue;
    seenNodeIds.add(id);

    const key = `${d.ecosystem}:${d.packageName}`;
    const dd = depsDevMap.get(key);
    const vulns = osvMap.get(key) || [];
    const findings = findingsByPkg.get(key) || [];
    const license = dd?.licenses?.[0] || "UNKNOWN";
    const spdxCompliant = isSpdxApprovedLicense(license);
    const scorecardOverall = dd?.scorecardOverall ?? null;

    const severityCounts: Record<CveSeverity, number> = {
      CRITICAL: 0,
      HIGH: 0,
      MEDIUM: 0,
      LOW: 0,
    };
    for (const v of vulns) severityCounts[v.severity]++;

    const advisoryCount = Math.max(vulns.length, dd?.advisoryCount || 0);
    const riskScore = computePackageRiskScore({
      vulnerabilities: vulns,
      watchdogFindings: findings,
      license,
      spdxCompliant,
      scorecardOverall,
    });

    nodeRows.push({
      id,
      projectId: params.projectId,
      ecosystem: d.ecosystem,
      packageName: d.packageName,
      version: d.version,
      relation: d.relation,
      edgeKind: d.edgeKind,
      parentPackage: d.parentPackage,
      sourceFile: d.sourceFile,
      license,
      spdxCompliant,
      advisoryCount,
      criticalCount: severityCounts.CRITICAL,
      highCount: severityCounts.HIGH,
      mediumCount: severityCounts.MEDIUM,
      lowCount: severityCounts.LOW,
      riskScore,
      scorecardOverall: scorecardOverall !== null ? Math.round(scorecardOverall * 10) : null,
      sourceRepo: dd?.sourceRepo || null,
      vulnerabilitiesJson: vulns.length > 0 ? JSON.stringify(vulns.slice(0, 12)) : null,
      watchdogJson: findings.length > 0 ? JSON.stringify(findings.slice(0, 8)) : null,
      lastScannedAt: nowIso,
      createdAt: nowIso,
    });

    viewNodes.push({
      id,
      ecosystem: d.ecosystem,
      packageName: d.packageName,
      version: d.version,
      relation: d.relation,
      edgeKind: d.edgeKind,
      parentPackage: d.parentPackage,
      sourceFile: d.sourceFile,
      license,
      spdxCompliant,
      advisoryCount,
      severityCounts,
      riskScore,
      grade: computeRiskGrade(riskScore),
      scorecardOverall,
      sourceRepo: dd?.sourceRepo || null,
      vulnerabilities: vulns,
      watchdogFindings: findings,
      lastScannedAt: nowIso,
    });
  }

  const edgeRows: Array<typeof projectDependencyEdges.$inferInsert> = [];
  const seenEdgeIds = new Set<string>();
  for (const e of edges) {
    const id = stableEdgeId(params.projectId, e.ecosystem, e.fromPackage, e.toPackage);
    if (seenEdgeIds.has(id)) continue;
    seenEdgeIds.add(id);
    edgeRows.push({
      id,
      projectId: params.projectId,
      ecosystem: e.ecosystem,
      fromPackage: e.fromPackage,
      toPackage: e.toPackage,
      toVersion: e.toVersion,
      edgeKind: e.edgeKind,
      sourceFile: e.sourceFile,
      createdAt: nowIso,
    });
  }

  // 5. Replace project's lockfile graph cleanly in bounded SQLite insert batches
  await activeDb
    .delete(projectDependencyEdges)
    .where(eq(projectDependencyEdges.projectId, params.projectId));
  await activeDb
    .delete(projectDependencyNodes)
    .where(eq(projectDependencyNodes.projectId, params.projectId));

  const NODE_CHUNK = 35; // 35 * 23 cols = 805 bind vars (<999 SQLite limit)
  for (let i = 0; i < nodeRows.length; i += NODE_CHUNK) {
    await activeDb.insert(projectDependencyNodes).values(nodeRows.slice(i, i + NODE_CHUNK));
  }

  const EDGE_CHUNK = 80; // 80 * 9 cols = 720 bind vars (<999 SQLite limit)
  for (let i = 0; i < edgeRows.length; i += EDGE_CHUNK) {
    await activeDb.insert(projectDependencyEdges).values(edgeRows.slice(i, i + EDGE_CHUNK));
  }

  return summarizeGraphViews(params.projectId, viewNodes, edges);
}

export async function readProjectDependencyGraph(
  projectId: string,
  opts: { targetDb?: typeof DefaultDbType } = {}
): Promise<ProjectDependencyGraphReport> {
  const activeDb = opts.targetDb ?? (await import("@/db")).db;
  if (!opts.targetDb) {
    await ensurePhase4Schema().catch(() => {});
  }

  const [nodeRows, edgeRows] = await Promise.all([
    activeDb
      .select()
      .from(projectDependencyNodes)
      .where(eq(projectDependencyNodes.projectId, projectId))
      .orderBy(desc(projectDependencyNodes.riskScore), projectDependencyNodes.packageName)
      .limit(1200),
    activeDb
      .select()
      .from(projectDependencyEdges)
      .where(eq(projectDependencyEdges.projectId, projectId))
      .limit(2500),
  ]);

  const viewNodes: DependencyNodeView[] = nodeRows.map((r) => {
    let vulns: SbomVulnerability[] = [];
    let watchdogFindings: WatchdogFinding[] = [];
    try {
      if (r.vulnerabilitiesJson) vulns = JSON.parse(r.vulnerabilitiesJson) as SbomVulnerability[];
    } catch {
      vulns = [];
    }
    try {
      if (r.watchdogJson) watchdogFindings = JSON.parse(r.watchdogJson) as WatchdogFinding[];
    } catch {
      watchdogFindings = [];
    }
    const relation = r.relation === "direct" ? "direct" : "transitive";
    const edgeKind =
      r.edgeKind === "prod" ? "prod" : r.edgeKind === "dev" ? "dev" : "indirect";
    return {
      id: r.id,
      ecosystem: r.ecosystem,
      packageName: r.packageName,
      version: r.version,
      relation,
      edgeKind,
      parentPackage: r.parentPackage,
      sourceFile: r.sourceFile,
      license: r.license,
      spdxCompliant: Boolean(r.spdxCompliant),
      advisoryCount: Number(r.advisoryCount || 0),
      severityCounts: {
        CRITICAL: Number(r.criticalCount || 0),
        HIGH: Number(r.highCount || 0),
        MEDIUM: Number(r.mediumCount || 0),
        LOW: Number(r.lowCount || 0),
      },
      riskScore: Number(r.riskScore || 0),
      grade: computeRiskGrade(Number(r.riskScore || 0)),
      scorecardOverall:
        r.scorecardOverall !== null && r.scorecardOverall !== undefined
          ? Number(r.scorecardOverall) / 10
          : null,
      sourceRepo: r.sourceRepo,
      vulnerabilities: vulns,
      watchdogFindings,
      lastScannedAt: r.lastScannedAt,
    };
  });

  return summarizeGraphViews(
    projectId,
    viewNodes,
    edgeRows.map((e) => ({
      ecosystem: (e.ecosystem as LockfileEcosystem) || "npm",
      fromPackage: e.fromPackage,
      toPackage: e.toPackage,
      toVersion: e.toVersion,
      edgeKind: e.edgeKind === "direct" ? "direct" : e.edgeKind === "dev" ? "dev" : "transitive",
      sourceFile: e.sourceFile,
    }))
  );
}

function summarizeGraphViews(
  projectId: string,
  nodes: DependencyNodeView[],
  edges: Array<{
    fromPackage: string;
    toPackage: string;
    toVersion: string | null;
    ecosystem: string;
    edgeKind: string;
  }>
): ProjectDependencyGraphReport {
  const byEcosystem: Record<string, number> = {};
  const lockfileSet = new Set<string>();
  let directCount = 0;
  let vulnerableNodes = 0;
  let totalVulnerabilities = 0;
  let spdxApprovedCount = 0;
  let sumRisk = 0;
  let maxRiskScore = 0;

  for (const n of nodes) {
    byEcosystem[n.ecosystem] = (byEcosystem[n.ecosystem] || 0) + 1;
    lockfileSet.add(n.sourceFile);
    if (n.relation === "direct") directCount++;
    if (n.advisoryCount > 0) vulnerableNodes++;
    totalVulnerabilities += n.advisoryCount;
    if (n.spdxCompliant) spdxApprovedCount++;
    sumRisk += n.riskScore;
    if (n.riskScore > maxRiskScore) maxRiskScore = n.riskScore;
  }

  return {
    projectId,
    totalNodes: nodes.length,
    directCount,
    transitiveCount: nodes.length - directCount,
    vulnerableNodes,
    totalVulnerabilities,
    spdxApprovedCount,
    avgRiskScore: nodes.length > 0 ? Math.round(sumRisk / nodes.length) : 0,
    maxRiskScore,
    byEcosystem,
    lockfiles: Array.from(lockfileSet),
    nodes: [...nodes].sort((a, b) => b.riskScore - a.riskScore || a.packageName.localeCompare(b.packageName)),
    edges: edges.map((e) => ({
      fromPackage: e.fromPackage,
      toPackage: e.toPackage,
      toVersion: e.toVersion,
      ecosystem: e.ecosystem,
      edgeKind: e.edgeKind,
    })),
  };
}
