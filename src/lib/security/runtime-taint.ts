import { desc, eq } from "drizzle-orm";
import type { db as DefaultDbType } from "@/db";
import { errorEvents } from "@/db/schema";

export interface RuntimeTaintSummary {
  status: "ACTIVE_IN_PROD" | "UNREACHABLE_OR_IDLE";
  activeInProd: boolean;
  crashCount: number;
  unresolvedCrashCount: number;
  lastSeenAt: string | null;
  sampleErrorName: string | null;
  matchedFrame: string | null;
}

export interface StackTraceCrashRow {
  id?: string;
  errorName: string;
  status: string;
  stackTrace: string | null;
  createdAt: string;
}

function normalizePyPi(name: string): string {
  return name.trim().toLowerCase().replace(/[._-]+/g, "-");
}

function extractNodeModuleNamesFromLine(line: string): string[] {
  const out: string[] = [];
  const norm = line.replace(/\\/g, "/");
  for (const m of norm.matchAll(/node_modules\/(?:@[^/\s:]+\/[^/\s:]+|[^/.\s:][^/\s:]*)/g)) {
    const seg = m[0].slice("node_modules/".length);
    if (seg && seg !== ".pnpm" && seg !== ".bin") out.push(seg);
  }
  return out;
}

function extractPythonSitePackagesFromLine(line: string): string[] {
  const out: string[] = [];
  const norm = line.replace(/\\/g, "/");
  for (const m of norm.matchAll(/(?:site-packages|dist-packages)\/([A-Za-z0-9_.-]+)\//g)) {
    if (m[1]) out.push(normalizePyPi(m[1]));
  }
  return out;
}

function extractRustCrateNamesFromLine(line: string): string[] {
  const out: string[] = [];
  const norm = line.replace(/\\/g, "/");
  for (const m of norm.matchAll(/\.cargo\/registry\/src\/[^/]+\/([A-Za-z0-9_-]+)-\d+\.\d+/g)) {
    if (m[1]) out.push(m[1].toLowerCase());
  }
  return out;
}

export function extractPackageHitsFromStackTrace(
  stackTrace: string | null | undefined,
  candidates: ReadonlyArray<{ ecosystem: string; packageName: string }>
): Map<string, string> {
  const hits = new Map<string, string>();
  if (!stackTrace) return hits;

  const candidateByEco = new Map<string, Map<string, string>>();
  for (const c of candidates) {
    const eco = c.ecosystem.toLowerCase();
    if (!candidateByEco.has(eco)) candidateByEco.set(eco, new Map());
    const key =
      eco === "pypi"
        ? normalizePyPi(c.packageName)
        : eco === "go"
        ? c.packageName.trim()
        : c.packageName.trim().toLowerCase();
    candidateByEco.get(eco)!.set(key, `${c.ecosystem}:${c.packageName}`);
  }

  const npmSet = candidateByEco.get("npm");
  const pypiSet = candidateByEco.get("pypi");
  const goSet = candidateByEco.get("go");
  const cratesSet = candidateByEco.get("crates");

  const lines = stackTrace.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (npmSet) {
      for (const pkg of extractNodeModuleNamesFromLine(line)) {
        const canonical = npmSet.get(pkg.toLowerCase());
        if (canonical && !hits.has(canonical)) hits.set(canonical, line.slice(0, 160));
      }
    }

    if (pypiSet) {
      for (const pkg of extractPythonSitePackagesFromLine(line)) {
        const canonical = pypiSet.get(pkg);
        if (canonical && !hits.has(canonical)) hits.set(canonical, line.slice(0, 160));
      }
    }

    if (cratesSet) {
      for (const crate of extractRustCrateNamesFromLine(line)) {
        const canonical = cratesSet.get(crate);
        if (canonical && !hits.has(canonical)) hits.set(canonical, line.slice(0, 160));
      }
    }

    if (goSet) {
      for (const [mod, canonical] of goSet.entries()) {
        if (!hits.has(canonical) && line.includes(mod)) {
          hits.set(canonical, line.slice(0, 160));
        }
      }
    }
  }

  return hits;
}

export function correlateRuntimeDependencyTaint(
  packages: ReadonlyArray<{ ecosystem: string; packageName: string }>,
  errorRows: readonly StackTraceCrashRow[]
): Map<string, RuntimeTaintSummary> {
  const result = new Map<string, RuntimeTaintSummary>();
  const stats = new Map<
    string,
    {
      crashCount: number;
      unresolvedCrashCount: number;
      lastSeenAt: string | null;
      sampleErrorName: string | null;
      matchedFrame: string | null;
    }
  >();

  for (const row of errorRows) {
    const hits = extractPackageHitsFromStackTrace(row.stackTrace, packages);
    for (const [pkgKey, frame] of hits.entries()) {
      const cur = stats.get(pkgKey) || {
        crashCount: 0,
        unresolvedCrashCount: 0,
        lastSeenAt: null,
        sampleErrorName: null,
        matchedFrame: null,
      };
      cur.crashCount++;
      if (row.status === "unresolved") cur.unresolvedCrashCount++;
      if (!cur.lastSeenAt || row.createdAt > cur.lastSeenAt) {
        cur.lastSeenAt = row.createdAt;
        cur.sampleErrorName = row.errorName;
        cur.matchedFrame = frame;
      }
      stats.set(pkgKey, cur);
    }
  }

  for (const p of packages) {
    const key = `${p.ecosystem}:${p.packageName}`;
    const s = stats.get(key);
    if (s && s.crashCount > 0) {
      result.set(key, {
        status: "ACTIVE_IN_PROD",
        activeInProd: true,
        crashCount: s.crashCount,
        unresolvedCrashCount: s.unresolvedCrashCount,
        lastSeenAt: s.lastSeenAt,
        sampleErrorName: s.sampleErrorName,
        matchedFrame: s.matchedFrame,
      });
    } else {
      result.set(key, {
        status: "UNREACHABLE_OR_IDLE",
        activeInProd: false,
        crashCount: 0,
        unresolvedCrashCount: 0,
        lastSeenAt: null,
        sampleErrorName: null,
        matchedFrame: null,
      });
    }
  }

  return result;
}

export async function loadProjectRuntimeTaint(
  projectId: string,
  packages: ReadonlyArray<{ ecosystem: string; packageName: string }>,
  opts: { targetDb?: typeof DefaultDbType } = {}
): Promise<Map<string, RuntimeTaintSummary>> {
  if (packages.length === 0) return new Map();
  const activeDb = opts.targetDb ?? (await import("@/db")).db;
  const rows = await activeDb
    .select({
      id: errorEvents.id,
      errorName: errorEvents.errorName,
      status: errorEvents.status,
      stackTrace: errorEvents.stackTrace,
      createdAt: errorEvents.createdAt,
    })
    .from(errorEvents)
    .where(eq(errorEvents.projectId, projectId))
    .orderBy(desc(errorEvents.createdAt))
    .limit(400);

  return correlateRuntimeDependencyTaint(packages, rows);
}
