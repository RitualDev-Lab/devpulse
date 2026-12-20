import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gte, or } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  deployments,
  errorEvents,
  featureFlags,
  packageVersionSnapshots,
  projectReleases,
  uptimeIncidents,
} from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { verifyScopedTelemetryApiKey } from "@/lib/security/api-keys";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { resolveProjectAccess } from "@/lib/security/rbac";
import {
  buildDemoIncidentTimeline,
  buildUnifiedIncidentTimeline,
} from "@/lib/incidents/timeline";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const apiKey = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
    let projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    const isDemo = req.nextUrl.searchParams.get("demo") === "1";
    const hoursRaw = Number(req.nextUrl.searchParams.get("hours") || 168);
    const windowHours = Number.isFinite(hoursRaw)
      ? Math.max(1, Math.min(720, Math.round(hoursRaw)))
      : 168;

    if (isDemo && (!projectId || isPublicDemoProject(projectId))) {
      return NextResponse.json(buildDemoIncidentTimeline(windowHours));
    }

    if (apiKey) {
      const scoped = await verifyScopedTelemetryApiKey(apiKey, "read");
      if (!scoped.ok) {
        return NextResponse.json({ error: scoped.reason, code: scoped.code }, { status: scoped.status });
      }
      projectId = scoped.project.id;
    } else {
      if (!projectId) {
        return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
      }
      if (!isPublicDemoProject(projectId)) {
        const user = await getCurrentUser();
        if (!user) {
          return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        const access = await resolveProjectAccess(projectId, user);
        if (!access) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
      }
    }

    const sinceIso = new Date(Date.now() - windowHours * 3_600_000).toISOString();

    const [
      deploymentRows,
      releaseRows,
      pkgRows,
      flagRows,
      flagAuditRows,
      uptimeRows,
      errorRows,
    ] = await Promise.all([
      db
        .select({
          id: deployments.id,
          version: deployments.version,
          commitSha: deployments.commitSha,
          branch: deployments.branch,
          deployer: deployments.deployer,
          status: deployments.status,
          changelogSummary: deployments.changelogSummary,
          deployedAt: deployments.deployedAt,
        })
        .from(deployments)
        .where(and(eq(deployments.projectId, projectId), gte(deployments.deployedAt, sinceIso)))
        .orderBy(desc(deployments.deployedAt))
        .limit(60)
        .catch(() => []),
      db
        .select({
          id: projectReleases.id,
          version: projectReleases.version,
          commitSha: projectReleases.commitSha,
          commitAuthor: projectReleases.commitAuthor,
          commitMessage: projectReleases.commitMessage,
          branch: projectReleases.branch,
          source: projectReleases.source,
          releasedAt: projectReleases.releasedAt,
        })
        .from(projectReleases)
        .where(and(eq(projectReleases.projectId, projectId), gte(projectReleases.releasedAt, sinceIso)))
        .orderBy(desc(projectReleases.releasedAt))
        .limit(60)
        .catch(() => []),
      db
        .select({
          source: packageVersionSnapshots.source,
          packageName: packageVersionSnapshots.packageName,
          version: packageVersionSnapshots.version,
          snapshotDate: packageVersionSnapshots.snapshotDate,
          downloadsDay: packageVersionSnapshots.downloadsDay,
          downloadsTotal: packageVersionSnapshots.downloadsTotal,
          fetchedAt: packageVersionSnapshots.fetchedAt,
        })
        .from(packageVersionSnapshots)
        .where(and(eq(packageVersionSnapshots.projectId, projectId), gte(packageVersionSnapshots.fetchedAt, sinceIso)))
        .orderBy(desc(packageVersionSnapshots.fetchedAt))
        .limit(60)
        .catch(() => []),
      db
        .select({
          id: featureFlags.id,
          key: featureFlags.key,
          isEnabled: featureFlags.isEnabled,
          rolloutPercent: featureFlags.rolloutPercent,
          status: featureFlags.status,
          rollbackReason: featureFlags.rollbackReason,
          rolledBackAt: featureFlags.rolledBackAt,
          updatedAt: featureFlags.updatedAt,
          createdAt: featureFlags.createdAt,
        })
        .from(featureFlags)
        .where(eq(featureFlags.projectId, projectId))
        .orderBy(desc(featureFlags.updatedAt))
        .limit(40)
        .catch(() => []),
      db
        .select({
          id: auditLogs.id,
          actorUsername: auditLogs.actorUsername,
          action: auditLogs.action,
          resourceId: auditLogs.resourceId,
          metadataJson: auditLogs.metadataJson,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.projectId, projectId),
            gte(auditLogs.createdAt, sinceIso),
            or(
              eq(auditLogs.resourceType, "feature_flag"),
              eq(auditLogs.action, "toggle_feature_flag"),
              eq(auditLogs.action, "rollback_feature_flag"),
            ),
          ),
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(40)
        .catch(() => []),
      db
        .select({
          id: uptimeIncidents.id,
          title: uptimeIncidents.title,
          severity: uptimeIncidents.severity,
          status: uptimeIncidents.status,
          durationMinutes: uptimeIncidents.durationMinutes,
          impactSummary: uptimeIncidents.impactSummary,
          startedAt: uptimeIncidents.startedAt,
          resolvedAt: uptimeIncidents.resolvedAt,
        })
        .from(uptimeIncidents)
        .where(and(eq(uptimeIncidents.projectId, projectId), gte(uptimeIncidents.startedAt, sinceIso)))
        .orderBy(desc(uptimeIncidents.startedAt))
        .limit(40)
        .catch(() => []),
      db
        .select({
          id: errorEvents.id,
          errorName: errorEvents.errorName,
          message: errorEvents.message,
          runtime: errorEvents.runtime,
          version: errorEvents.version,
          environment: errorEvents.environment,
          commitSha: errorEvents.commitSha,
          routePath: errorEvents.routePath,
          affectedUsersCount: errorEvents.affectedUsersCount,
          estimatedLostRevenueCents: errorEvents.estimatedLostRevenueCents,
          isRegression: errorEvents.isRegression,
          createdAt: errorEvents.createdAt,
        })
        .from(errorEvents)
        .where(and(eq(errorEvents.projectId, projectId), gte(errorEvents.createdAt, sinceIso)))
        .orderBy(desc(errorEvents.createdAt))
        .limit(250)
        .catch(() => []),
    ]);

    const timeline = buildUnifiedIncidentTimeline({
      windowHours,
      deployments: deploymentRows,
      releases: releaseRows,
      packageSnapshots: pkgRows,
      featureFlags: flagRows,
      flagAuditLogs: flagAuditRows,
      uptimeIncidents: uptimeRows,
      errorEvents: errorRows,
    });

    if (isDemo && timeline.events.length === 0) {
      return NextResponse.json(buildDemoIncidentTimeline(windowHours));
    }

    return NextResponse.json(timeline);
  } catch (err) {
    console.error("Unified incident timeline error:", err);
    return NextResponse.json({ error: "Failed to build unified incident timeline" }, { status: 500 });
  }
}
