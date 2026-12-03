import { db } from "@/db";
import {
  errorEvents,
  otelSpans,
  otelTraces,
  pageviews,
  projects,
  structuredLogs,
  syntheticRuns,
  uptimeChecks,
  users,
} from "@/db/schema";
import { and, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { deleteR2Object, getHostedR2Credentials, putR2BucketLifecycle } from "@/lib/storage/r2";
import {
  buildR2LifecycleConfigurationXml,
  computeCutoffTimestamp,
  resolveRetentionDaysForTier,
  TIER_RETENTION_DAYS,
  type R2LifecycleRule,
} from "./policy";

export {
  buildR2LifecycleConfigurationXml,
  computeCutoffTimestamp,
  resolveRetentionDaysForTier,
  TIER_RETENTION_DAYS,
  type R2LifecycleRule,
};

export async function syncR2RetentionLifecycle(): Promise<{
  applied: boolean;
  status?: number;
}> {
  const creds = getHostedR2Credentials();
  if (!creds) return { applied: false };
  const xml = buildR2LifecycleConfigurationXml();
  const res = await putR2BucketLifecycle(creds, xml).catch(() => ({ ok: false, status: 0 }));
  return { applied: res.ok, status: res.status };
}

export interface RetentionPurgeSummary {
  projectsProcessed: number;
  r2ObjectsDeleted: number;
  byTier: Record<string, { projects: number; cutoffIso: string }>;
}

export async function purgeExpiredTelemetryForAllTiers(options: {
  limitProjects?: number;
  nowMs?: number;
  dryRun?: boolean;
} = {}): Promise<RetentionPurgeSummary> {
  const limit = Math.min(200, Math.max(1, options.limitProjects ?? 50));
  const nowMs = options.nowMs ?? Date.now();
  const rows = await db
    .select({
      projectId: projects.id,
      storageTier: users.storageTier,
    })
    .from(projects)
    .leftJoin(users, eq(projects.userId, users.id))
    .limit(limit);

  const grouped = new Map<string, { days: number; cutoffIso: string; projectIds: string[] }>();
  for (const r of rows) {
    const tier = String(r.storageTier || "free").toLowerCase();
    const days = resolveRetentionDaysForTier(tier);
    const cutoffIso = computeCutoffTimestamp(days, nowMs);
    const bucket = grouped.get(tier) ?? { days, cutoffIso, projectIds: [] };
    bucket.projectIds.push(r.projectId);
    grouped.set(tier, bucket);
  }

  let r2ObjectsDeleted = 0;
  const byTier: Record<string, { projects: number; cutoffIso: string }> = {};
  const r2Creds = options.dryRun ? null : getHostedR2Credentials();

  for (const [tier, info] of grouped.entries()) {
    byTier[tier] = { projects: info.projectIds.length, cutoffIso: info.cutoffIso };
    if (options.dryRun || info.projectIds.length === 0) continue;

    if (r2Creds) {
      const [expiredErrKeys, expiredTraceKeys] = await Promise.all([
        db
          .select({ r2ObjectKey: errorEvents.r2ObjectKey })
          .from(errorEvents)
          .where(
            and(
              inArray(errorEvents.projectId, info.projectIds),
              lt(errorEvents.createdAt, info.cutoffIso),
              isNotNull(errorEvents.r2ObjectKey)
            )
          )
          .limit(200),
        db
          .select({ r2ObjectKey: otelTraces.r2ObjectKey })
          .from(otelTraces)
          .where(
            and(
              inArray(otelTraces.projectId, info.projectIds),
              lt(otelTraces.createdAt, info.cutoffIso),
              isNotNull(otelTraces.r2ObjectKey)
            )
          )
          .limit(200),
      ]);
      for (const rec of [...expiredErrKeys, ...expiredTraceKeys]) {
        if (rec.r2ObjectKey && (await deleteR2Object(r2Creds, rec.r2ObjectKey))) {
          r2ObjectsDeleted++;
        }
      }
    }

    await Promise.all([
      db
        .delete(errorEvents)
        .where(
          and(
            inArray(errorEvents.projectId, info.projectIds),
            lt(errorEvents.createdAt, info.cutoffIso)
          )
        ),
      db
        .delete(pageviews)
        .where(
          and(
            inArray(pageviews.projectId, info.projectIds),
            lt(pageviews.createdAt, info.cutoffIso)
          )
        ),
      db
        .delete(otelSpans)
        .where(
          and(
            inArray(otelSpans.projectId, info.projectIds),
            lt(otelSpans.createdAt, info.cutoffIso)
          )
        ),
      db
        .delete(otelTraces)
        .where(
          and(
            inArray(otelTraces.projectId, info.projectIds),
            lt(otelTraces.createdAt, info.cutoffIso)
          )
        ),
      db
        .delete(structuredLogs)
        .where(
          and(
            inArray(structuredLogs.projectId, info.projectIds),
            lt(structuredLogs.createdAt, info.cutoffIso)
          )
        ),
      db
        .delete(syntheticRuns)
        .where(
          and(
            inArray(syntheticRuns.projectId, info.projectIds),
            lt(syntheticRuns.ranAt, info.cutoffIso)
          )
        ),
      db
        .delete(uptimeChecks)
        .where(
          and(
            inArray(uptimeChecks.projectId, info.projectIds),
            lt(uptimeChecks.checkedAt, info.cutoffIso)
          )
        ),
    ]);
  }

  return {
    projectsProcessed: rows.length,
    r2ObjectsDeleted,
    byTier,
  };
}
