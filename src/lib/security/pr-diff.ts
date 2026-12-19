import {
  aggregateLockfileScans,
  extractDirectNamesFromPackageJson,
  extractDirectNamesFromPyproject,
  parseGoSum,
  parsePackageLockJson,
  parsePnpmLockYaml,
  parsePoetryOrUvLock,
  parseRequirementsTxt,
  parseYarnLock,
  type LockfileEdge,
  type ParsedLockfileDependency,
} from "@/lib/scanner/lockfiles";
import {
  scanRemotePackageArchive,
  type CapabilityKind,
  type PackageCapabilityReport,
} from "@/lib/security/archive-scanner";
import { computePackageRiskScore, computeRiskGrade } from "@/lib/security/dependency-graph";
import { isSpdxApprovedLicense, queryOsvVulnerabilities, type SbomVulnerability } from "@/lib/security/sbom";
import { analyzeSupplyChainBehavior, type WatchdogFinding } from "@/lib/security/watchdog";
import { createConcurrencyLimiter } from "@/lib/sync/concurrency";

export interface PrDependencyChange {
  changeType: "added" | "upgraded" | "removed";
  ecosystem: "npm" | "pypi" | "go";
  packageName: string;
  previousVersion: string | null;
  nextVersion: string | null;
  relation: "direct" | "transitive";
  sourceFile: string;
}

export interface PrPackageRiskAnalysis {
  change: PrDependencyChange;
  capabilities: CapabilityKind[];
  vulnerabilities: SbomVulnerability[];
  watchdogFindings: WatchdogFinding[];
  riskScore: number;
  grade: "A" | "B" | "C" | "D" | "F";
  blocked: boolean;
}

export interface PrSupplyChainDiffReport {
  addedCount: number;
  upgradedCount: number;
  removedCount: number;
  packages: PrPackageRiskAnalysis[];
  blockingFindings: WatchdogFinding[];
  blockingCves: SbomVulnerability[];
  blocked: boolean;
  conclusion: "failure" | "success";
  checkRunTitle: string;
  summaryText: string;
}

export const PR_WATCHED_DEPENDENCY_FILES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "pyproject.toml",
  "poetry.lock",
  "uv.lock",
  "requirements.txt",
  "go.mod",
  "go.sum",
]);

export function parseLockfileMap(files: Record<string, string | null | undefined>): ParsedLockfileDependency[] {
  const byLower = new Map<string, string>();
  for (const [k, v] of Object.entries(files)) {
    if (typeof v === "string" && v.length > 0) {
      byLower.set(k.split("/").pop()?.toLowerCase() || k.toLowerCase(), v);
    }
  }

  const npmHints = extractDirectNamesFromPackageJson(byLower.get("package.json"));
  const pypiHints = extractDirectNamesFromPyproject(byLower.get("pyproject.toml"));
  const rawGoMod = byLower.get("go.mod") || null;

  const chunks: Array<{ dependencies: ParsedLockfileDependency[]; edges: LockfileEdge[] }> = [];
  const found: string[] = [];

  if (byLower.has("package-lock.json")) {
    found.push("package-lock.json");
    chunks.push(parsePackageLockJson(byLower.get("package-lock.json")!, npmHints));
  }
  if (byLower.has("pnpm-lock.yaml")) {
    found.push("pnpm-lock.yaml");
    chunks.push(parsePnpmLockYaml(byLower.get("pnpm-lock.yaml")!, npmHints));
  }
  if (byLower.has("yarn.lock")) {
    found.push("yarn.lock");
    chunks.push(parseYarnLock(byLower.get("yarn.lock")!, npmHints));
  }
  if (byLower.has("poetry.lock")) {
    found.push("poetry.lock");
    chunks.push(parsePoetryOrUvLock(byLower.get("poetry.lock")!, "poetry.lock", pypiHints));
  }
  if (byLower.has("uv.lock")) {
    found.push("uv.lock");
    chunks.push(parsePoetryOrUvLock(byLower.get("uv.lock")!, "uv.lock", pypiHints));
  }
  if (byLower.has("requirements.txt")) {
    found.push("requirements.txt");
    chunks.push(parseRequirementsTxt(byLower.get("requirements.txt")!));
  }
  if (byLower.has("go.sum")) {
    found.push("go.sum");
    chunks.push(parseGoSum(byLower.get("go.sum")!, rawGoMod));
  }

  return aggregateLockfileScans(found, chunks).dependencies;
}

export function diffLockfileDependencies(
  beforeDeps: readonly ParsedLockfileDependency[],
  afterDeps: readonly ParsedLockfileDependency[]
): PrDependencyChange[] {
  const beforeMap = new Map<string, ParsedLockfileDependency>();
  for (const d of beforeDeps) {
    const k = `${d.ecosystem}:${d.packageName}`;
    if (!beforeMap.has(k)) beforeMap.set(k, d);
  }

  const afterMap = new Map<string, ParsedLockfileDependency>();
  for (const d of afterDeps) {
    const k = `${d.ecosystem}:${d.packageName}`;
    if (!afterMap.has(k)) afterMap.set(k, d);
  }

  const changes: PrDependencyChange[] = [];

  for (const [k, next] of afterMap.entries()) {
    const prev = beforeMap.get(k);
    if (!prev) {
      changes.push({
        changeType: "added",
        ecosystem: next.ecosystem,
        packageName: next.packageName,
        previousVersion: null,
        nextVersion: next.version,
        relation: next.relation,
        sourceFile: next.sourceFile,
      });
    } else if ((prev.version || "") !== (next.version || "")) {
      changes.push({
        changeType: "upgraded",
        ecosystem: next.ecosystem,
        packageName: next.packageName,
        previousVersion: prev.version,
        nextVersion: next.version,
        relation: next.relation,
        sourceFile: next.sourceFile,
      });
    }
  }

  for (const [k, prev] of beforeMap.entries()) {
    if (!afterMap.has(k)) {
      changes.push({
        changeType: "removed",
        ecosystem: prev.ecosystem,
        packageName: prev.packageName,
        previousVersion: prev.version,
        nextVersion: null,
        relation: prev.relation,
        sourceFile: prev.sourceFile,
      });
    }
  }

  return changes;
}

export async function analyzePrDependencyDiff(params: {
  changes: readonly PrDependencyChange[];
  skipRemoteOsv?: boolean;
  skipArchiveFetch?: boolean;
  maxArchiveScans?: number;
  capabilityOverrides?: Record<string, PackageCapabilityReport>;
  scriptsOverrides?: Record<string, Record<string, string>>;
}): Promise<PrSupplyChainDiffReport> {
  const added = params.changes.filter((c) => c.changeType === "added");
  const upgraded = params.changes.filter((c) => c.changeType === "upgraded");
  const removed = params.changes.filter((c) => c.changeType === "removed");
  const inspectTargets = [...added, ...upgraded].slice(0, 80);

  const osvMap =
    params.skipRemoteOsv || inspectTargets.length === 0
      ? new Map<string, SbomVulnerability[]>()
      : await queryOsvVulnerabilities(
          inspectTargets.map((c) => ({
            ecosystem: c.ecosystem,
            packageName: c.packageName,
            version: c.nextVersion,
          }))
        ).catch(() => new Map<string, SbomVulnerability[]>());

  const capMap = new Map<string, PackageCapabilityReport>();
  if (params.capabilityOverrides) {
    for (const [k, v] of Object.entries(params.capabilityOverrides)) {
      capMap.set(k, v);
    }
  }

  if (!params.skipArchiveFetch && inspectTargets.length > 0) {
    const limit = createConcurrencyLimiter(3);
    const maxScans = Math.min(8, Math.max(0, params.maxArchiveScans ?? 5));
    const archiveQueue = [...added, ...upgraded]
      .filter((c) => !capMap.has(`${c.ecosystem}:${c.packageName}`))
      .slice(0, maxScans);

    await Promise.all(
      archiveQueue.map((c) =>
        limit(async () => {
          const cap = await scanRemotePackageArchive(c.ecosystem, c.packageName, c.nextVersion).catch(
            () => null
          );
          if (cap) capMap.set(`${c.ecosystem}:${c.packageName}`, cap);
        })
      )
    );
  }

  const allWatchdog = analyzeSupplyChainBehavior(
    inspectTargets.map((c) => {
      const k = `${c.ecosystem}:${c.packageName}`;
      return {
        ecosystem: c.ecosystem,
        packageName: c.packageName,
        version: c.nextVersion,
        scripts: params.scriptsOverrides?.[k] || null,
        capabilities: capMap.get(k) || null,
      };
    })
  );

  const findingsByPkg = new Map<string, WatchdogFinding[]>();
  for (const f of allWatchdog) {
    const k = `${f.ecosystem}:${f.packageName}`;
    const list = findingsByPkg.get(k) || [];
    list.push(f);
    findingsByPkg.set(k, list);
  }

  const packages: PrPackageRiskAnalysis[] = inspectTargets.map((c) => {
    const k = `${c.ecosystem}:${c.packageName}`;
    const vulns = osvMap.get(k) || [];
    const findings = findingsByPkg.get(k) || [];
    const cap = capMap.get(k);
    const riskScore = computePackageRiskScore({
      vulnerabilities: vulns,
      watchdogFindings: findings,
      license: "UNKNOWN",
      spdxCompliant: isSpdxApprovedLicense("UNKNOWN"),
      scorecardOverall: null,
    });
    const hasBlockingFinding = findings.some(
      (f) => f.severity === "CRITICAL" || f.category === "typosquat"
    );
    const hasCriticalCve = vulns.some((v) => v.severity === "CRITICAL");
    const blocked = hasBlockingFinding || hasCriticalCve;

    return {
      change: c,
      capabilities: cap?.capabilities || [],
      vulnerabilities: vulns,
      watchdogFindings: findings,
      riskScore,
      grade: computeRiskGrade(riskScore),
      blocked,
    };
  });

  const blockingFindings = packages.flatMap((p) =>
    p.watchdogFindings.filter((f) => f.severity === "CRITICAL" || f.category === "typosquat")
  );
  const blockingCves = packages.flatMap((p) =>
    p.vulnerabilities.filter((v) => v.severity === "CRITICAL")
  );
  const blocked = blockingFindings.length > 0 || blockingCves.length > 0;

  const summaryText = blocked
    ? `Blocked ${blockingFindings.length} critical/typosquat supply-chain hazard(s) and ${blockingCves.length} CRITICAL CVE(s) across ${added.length} added / ${upgraded.length} upgraded packages.`
    : `Checked ${added.length} added, ${upgraded.length} upgraded, and ${removed.length} removed dependencies with 0 critical supply-chain blockers.`;

  return {
    addedCount: added.length,
    upgradedCount: upgraded.length,
    removedCount: removed.length,
    packages: packages.sort((a, b) => b.riskScore - a.riskScore),
    blockingFindings,
    blockingCves,
    blocked,
    conclusion: blocked ? "failure" : "success",
    checkRunTitle: blocked
      ? `Supply-Chain Gate Blocked (${blockingFindings.length + blockingCves.length} critical hazard(s))`
      : `Supply-Chain Gate Passed (${inspectTargets.length} diff package(s) scanned)`,
    summaryText,
  };
}
