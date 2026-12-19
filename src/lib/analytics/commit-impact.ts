import { computeDoraScorecard, type DoraScorecard } from "@/lib/analytics/dora";
import { aggregateWebVitals, type RawWebVitalSample } from "@/lib/analytics/rum-vitals";

export interface CommitReleaseInput {
  id: string;
  version: string;
  commitSha?: string | null;
  commitAuthor?: string | null;
  commitMessage?: string | null;
  branch?: string | null;
  source: string;
  status?: string | null;
  timestampIso: string;
}

export interface CommitImpactErrorInput {
  id: string;
  version?: string | null;
  commitSha?: string | null;
  fingerprint?: string | null;
  errorName: string;
  estimatedLostRevenueCents?: number | null;
  createdAt: string;
}

export interface CommitImpactDepInput {
  packageName: string;
  ecosystem: string;
  riskScore: number;
  advisoryCount: number;
  createdAt: string;
}

export interface CommitImpactDownloadPoint {
  date: string; // YYYY-MM-DD
  downloads: number;
}

export interface CommitProductionImpactCard {
  id: string;
  version: string;
  commitSha: string | null;
  commitAuthor: string | null;
  commitMessage: string | null;
  branch: string | null;
  source: string;
  deployedAt: string;
  newCrashGroups: number;
  totalCrashes: number;
  lostRevenueCents: number;
  lcpP75Ms: number | null;
  lcpDeltaMs: number | null;
  avgDepRiskScore: number;
  depRiskDelta: number;
  highRiskDepCount: number;
  packageDownloadLiftPct: number | null;
  verdict: "healthy" | "regression" | "critical";
}

export interface CommitToProductionReport {
  dora: DoraScorecard;
  cards: CommitProductionImpactCard[];
  summary: {
    totalReleases: number;
    regressionsCount: number;
    totalNewCrashGroups: number;
    totalLostRevenueCents: number;
  };
}

function toMs(iso?: string | null): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
}

export function buildCommitToProductionReport(input: {
  releases: CommitReleaseInput[];
  errors: CommitImpactErrorInput[];
  vitalSamples: RawWebVitalSample[];
  dependencies: CommitImpactDepInput[];
  downloadsByDay: CommitImpactDownloadPoint[];
  avgPrReviewHours?: number | null;
}): CommitToProductionReport {
  const sortedReleases = [...input.releases].sort(
    (a, b) => toMs(b.timestampIso) - toMs(a.timestampIso)
  );

  // Determine first-seen release per crash fingerprint/name so only truly NEW crash groups count
  const sortedErrorsAsc = [...input.errors].sort(
    (a, b) => toMs(a.createdAt) - toMs(b.createdAt)
  );
  const firstSeenKey = new Map<string, string>();
  for (const err of sortedErrorsAsc) {
    const fp = err.fingerprint || err.errorName.split(":")[0].trim();
    if (!firstSeenKey.has(fp)) {
      firstSeenKey.set(fp, err.commitSha || err.version || "unreleased");
    }
  }

  const vitals = aggregateWebVitals(input.vitalSamples);
  const lcpByRelease = new Map<string, number>();
  for (const row of vitals.byRelease) {
    if (row.lcpP75 !== null) lcpByRelease.set(row.key, row.lcpP75);
  }

  const baselineDepAvg =
    input.dependencies.length > 0
      ? Math.round(
          input.dependencies.reduce((s, d) => s + Number(d.riskScore || 0), 0) /
            input.dependencies.length
        )
      : 0;

  const cards: CommitProductionImpactCard[] = sortedReleases.slice(0, 12).map((rel, idx) => {
    const prevRel = sortedReleases[idx + 1] || null;
    const relErrors = input.errors.filter(
      (e) =>
        (rel.commitSha && e.commitSha && e.commitSha === rel.commitSha) ||
        (rel.version && e.version && e.version === rel.version)
    );

    const newFingerprints = new Set<string>();
    let lostRevenueCents = 0;
    for (const err of relErrors) {
      lostRevenueCents += Math.max(0, Number(err.estimatedLostRevenueCents || 0));
      const fp = err.fingerprint || err.errorName.split(":")[0].trim();
      const firstRef = firstSeenKey.get(fp);
      if (firstRef === rel.commitSha || firstRef === rel.version) {
        newFingerprints.add(fp);
      }
    }

    const lcpP75Ms = lcpByRelease.get(rel.version) ?? null;
    const prevLcpP75Ms = prevRel ? lcpByRelease.get(prevRel.version) ?? null : null;
    const lcpDeltaMs =
      lcpP75Ms !== null && prevLcpP75Ms !== null ? Math.round(lcpP75Ms - prevLcpP75Ms) : null;

    // Dependency risk snapshot near or before this release
    const relMs = toMs(rel.timestampIso);
    const depsAtRelease = input.dependencies.filter((d) => {
      const dm = toMs(d.createdAt);
      return dm === 0 || dm <= relMs + 3600_000;
    });
    const activeDeps = depsAtRelease.length > 0 ? depsAtRelease : input.dependencies;
    const avgDepRiskScore =
      activeDeps.length > 0
        ? Math.round(activeDeps.reduce((s, d) => s + Number(d.riskScore || 0), 0) / activeDeps.length)
        : 0;
    const prevDeps = prevRel
      ? input.dependencies.filter((d) => toMs(d.createdAt) <= toMs(prevRel.timestampIso))
      : [];
    const prevDepAvg =
      prevDeps.length > 0
        ? Math.round(prevDeps.reduce((s, d) => s + Number(d.riskScore || 0), 0) / prevDeps.length)
        : baselineDepAvg;
    const depRiskDelta = prevRel ? avgDepRiskScore - prevDepAvg : 0;
    const highRiskDepCount = activeDeps.filter((d) => d.riskScore >= 35 || d.advisoryCount > 0).length;

    // Package download lift: compare 3-day average after release vs 3-day average prior to release
    let packageDownloadLiftPct: number | null = null;
    if (relMs > 0 && input.downloadsByDay.length >= 2) {
      const relDate = new Date(relMs).toISOString().slice(0, 10);
      const beforePts = input.downloadsByDay.filter((p) => p.date < relDate).slice(-3);
      const afterPts = input.downloadsByDay.filter((p) => p.date >= relDate).slice(0, 3);
      if (beforePts.length > 0 && afterPts.length > 0) {
        const beforeAvg = beforePts.reduce((s, p) => s + p.downloads, 0) / beforePts.length;
        const afterAvg = afterPts.reduce((s, p) => s + p.downloads, 0) / afterPts.length;
        if (beforeAvg > 0) {
          packageDownloadLiftPct = Number((((afterAvg - beforeAvg) / beforeAvg) * 100).toFixed(1));
        }
      }
    }

    const newCrashGroups = newFingerprints.size;
    let verdict: CommitProductionImpactCard["verdict"] = "healthy";
    if (newCrashGroups > 0 && (lostRevenueCents >= 5000 || (lcpDeltaMs !== null && lcpDeltaMs >= 500))) {
      verdict = "critical";
    } else if (newCrashGroups > 0 || (lcpDeltaMs !== null && lcpDeltaMs >= 300) || depRiskDelta >= 10) {
      verdict = "regression";
    }

    return {
      id: rel.id,
      version: rel.version,
      commitSha: rel.commitSha || null,
      commitAuthor: rel.commitAuthor || null,
      commitMessage: rel.commitMessage || null,
      branch: rel.branch || null,
      source: rel.source,
      deployedAt: rel.timestampIso,
      newCrashGroups,
      totalCrashes: relErrors.length,
      lostRevenueCents,
      lcpP75Ms,
      lcpDeltaMs,
      avgDepRiskScore,
      depRiskDelta,
      highRiskDepCount,
      packageDownloadLiftPct,
      verdict,
    };
  });

  const dora = computeDoraScorecard({
    deployments: sortedReleases.map((r) => ({
      status: r.status || "success",
      createdAtMs: toMs(r.timestampIso) || Date.now(),
    })),
    avgPrReviewHours: input.avgPrReviewHours,
    windowDays: 30,
  });

  return {
    dora,
    cards,
    summary: {
      totalReleases: sortedReleases.length,
      regressionsCount: cards.filter((c) => c.verdict !== "healthy").length,
      totalNewCrashGroups: cards.reduce((s, c) => s + c.newCrashGroups, 0),
      totalLostRevenueCents: cards.reduce((s, c) => s + c.lostRevenueCents, 0),
    },
  };
}
