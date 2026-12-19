import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import {
  dailyMetrics,
  deployments,
  errorEvents,
  projectDependencyNodes,
  projectReleases,
} from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import type { RawWebVitalSample } from "@/lib/analytics/rum-vitals";
import {
  buildCommitToProductionReport,
  type CommitToProductionReport,
} from "@/lib/analytics/commit-impact";

export const dynamic = "force-dynamic";

const DEMO_COMMIT_IMPACT: CommitToProductionReport = {
  dora: {
    deployFrequencyPerWeek: 7.4,
    deployFrequencyTier: "Elite",
    leadTimeHours: 8.2,
    leadTimeTier: "Elite",
    changeFailureRatePct: 8.3,
    changeFailureTier: "High",
    mttrMinutes: 26,
    mttrTier: "Elite",
    overallTier: "High",
    windowDays: 30,
    sampleSize: 12,
  },
  cards: [
    {
      id: "rel_demo_241",
      version: "v2.4.1",
      commitSha: "9f3c1a2e7b44",
      commitAuthor: "divyanshujethi",
      commitMessage: "feat(checkout): bump lodash template helper & hydration bundle",
      branch: "main",
      source: "github_release",
      deployedAt: new Date(Date.now() - 86_400_000).toISOString(),
      newCrashGroups: 2,
      totalCrashes: 18,
      lostRevenueCents: 142000,
      lcpP75Ms: 3180,
      lcpDeltaMs: 1440,
      avgDepRiskScore: 19,
      depRiskDelta: 12,
      highRiskDepCount: 2,
      packageDownloadLiftPct: -4.2,
      verdict: "critical",
    },
    {
      id: "rel_demo_240",
      version: "v2.4.0",
      commitSha: "4c8e210ab911",
      commitAuthor: "divyanshujethi",
      commitMessage: "perf(ingest): stream sentry envelope batching on edge workers",
      branch: "main",
      source: "github_release",
      deployedAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
      newCrashGroups: 0,
      totalCrashes: 2,
      lostRevenueCents: 0,
      lcpP75Ms: 1740,
      lcpDeltaMs: -210,
      avgDepRiskScore: 7,
      depRiskDelta: 0,
      highRiskDepCount: 0,
      packageDownloadLiftPct: 18.6,
      verdict: "healthy",
    },
  ],
  summary: {
    totalReleases: 2,
    regressionsCount: 1,
    totalNewCrashGroups: 2,
    totalLostRevenueCents: 142000,
  },
};

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    const isDemo = req.nextUrl.searchParams.get("demo") === "1";

    if (isDemo && (!projectId || isPublicDemoProject(projectId))) {
      return NextResponse.json(DEMO_COMMIT_IMPACT);
    }

    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    if (!isPublicDemoProject(projectId)) {
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const cutoffDate = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);

    const [relRows, depRows, errRows, metricRows, depNodeRows] = await Promise.all([
      db
        .select()
        .from(projectReleases)
        .where(eq(projectReleases.projectId, projectId))
        .orderBy(desc(projectReleases.releasedAt))
        .limit(30),
      db
        .select()
        .from(deployments)
        .where(eq(deployments.projectId, projectId))
        .orderBy(desc(deployments.createdAt))
        .limit(30),
      db
        .select({
          id: errorEvents.id,
          version: errorEvents.version,
          commitSha: errorEvents.commitSha,
          fingerprint: errorEvents.fingerprint,
          errorName: errorEvents.errorName,
          estimatedLostRevenueCents: errorEvents.estimatedLostRevenueCents,
          createdAt: errorEvents.createdAt,
        })
        .from(errorEvents)
        .where(eq(errorEvents.projectId, projectId))
        .orderBy(desc(errorEvents.createdAt))
        .limit(500),
      db
        .select({
          source: dailyMetrics.source,
          metricType: dailyMetrics.metricType,
          date: dailyMetrics.date,
          value: dailyMetrics.value,
          metadataJson: dailyMetrics.metadataJson,
        })
        .from(dailyMetrics)
        .where(and(eq(dailyMetrics.projectId, projectId), gte(dailyMetrics.date, cutoffDate)))
        .limit(1000),
      db
        .select({
          packageName: projectDependencyNodes.packageName,
          ecosystem: projectDependencyNodes.ecosystem,
          riskScore: projectDependencyNodes.riskScore,
          advisoryCount: projectDependencyNodes.advisoryCount,
          createdAt: projectDependencyNodes.createdAt,
        })
        .from(projectDependencyNodes)
        .where(eq(projectDependencyNodes.projectId, projectId))
        .limit(500)
        .catch(() => []),
    ]);

    // Merge formal releases with deployment events (deduplicating by version + commitSha)
    const releaseMap = new Map<
      string,
      {
        id: string;
        version: string;
        commitSha: string | null;
        commitAuthor: string | null;
        commitMessage: string | null;
        branch: string | null;
        source: string;
        status: string | null;
        timestampIso: string;
      }
    >();
    for (const r of relRows) {
      const k = `${r.version}|${r.commitSha || ""}`;
      releaseMap.set(k, {
        id: r.id,
        version: r.version,
        commitSha: r.commitSha,
        commitAuthor: r.commitAuthor,
        commitMessage: r.commitMessage,
        branch: r.branch,
        source: r.source,
        status: "success",
        timestampIso: r.releasedAt,
      });
    }
    for (const d of depRows) {
      const ver = d.version || d.commitSha?.slice(0, 7) || d.id;
      const k = `${ver}|${d.commitSha || ""}`;
      if (!releaseMap.has(k)) {
        releaseMap.set(k, {
          id: d.id,
          version: ver,
          commitSha: d.commitSha,
          commitAuthor: d.deployer,
          commitMessage: d.environment ? `Deploy to ${d.environment}` : null,
          branch: null,
          source: d.provider,
          status: d.status,
          timestampIso: d.createdAt,
        });
      }
    }

    const vitalSamples: RawWebVitalSample[] = [];
    const dlByDate = new Map<string, number>();
    for (const m of metricRows) {
      if (
        ["npm", "pypi", "crates", "go"].includes(m.source) &&
        m.metricType === "downloads"
      ) {
        dlByDate.set(m.date, (dlByDate.get(m.date) || 0) + Number(m.value || 0));
      }
      if (!m.metadataJson) continue;
      try {
        const meta = JSON.parse(m.metadataJson) as Record<string, unknown>;
        if (meta?.kind === "web_vital" && meta.vitalMetric) {
          const metric = String(meta.vitalMetric).toUpperCase();
          if (metric === "LCP" || metric === "INP" || metric === "CLS" || metric === "TTFB") {
            vitalSamples.push({
              metric,
              value: Number(meta.vitalValue ?? m.value),
              route: typeof meta.route === "string" ? meta.route : "/",
              country: typeof meta.country === "string" ? meta.country : "Global",
              browser: typeof meta.browser === "string" ? meta.browser : "other",
              release: typeof meta.release === "string" ? meta.release : "unreleased",
            });
          }
        }
      } catch {
        // ignore invalid metadata
      }
    }

    const report = buildCommitToProductionReport({
      releases: Array.from(releaseMap.values()),
      errors: errRows,
      vitalSamples,
      dependencies: depNodeRows,
      downloadsByDay: Array.from(dlByDate.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, downloads]) => ({ date, downloads })),
    });

    if (report.cards.length === 0 && isPublicDemoProject(projectId)) {
      return NextResponse.json(DEMO_COMMIT_IMPACT);
    }

    return NextResponse.json(report);
  } catch (err) {
    console.error("GET /api/v1/projects/commit-impact error:", err);
    return NextResponse.json({ error: "Failed to build commit impact report" }, { status: 500 });
  }
}
