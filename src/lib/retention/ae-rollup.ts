import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { dailyMetrics, errorEvents, otelTraces, pageviews, projects, structuredLogs } from "@/db/schema";
import { getCloudflareEnv } from "@/lib/cloudflare/env";
import { getHostedR2Credentials, gzipCompressUtf8, putR2Object } from "@/lib/storage/r2";

export interface DailyAnalyticsEngineRollupRow {
  projectId: string;
  day: string;
  crashes: number;
  pageviews: number;
  traces: number;
  logs: number;
  archivedAt: string;
}

export interface AeRollupExecutionResult {
  day: string;
  source: "cloudflare_analytics_engine_sql" | "turso_daily_aggregation";
  projectsRolledUp: number;
  tursoRowsUpserted: number;
  r2ArchiveKey: string | null;
  retentionHorizonDays: 365;
}

interface AeSqlRow {
  project_id?: string;
  kind?: string;
  total_count?: number;
}

async function fetchAnalyticsEngineDailyRollups(day: string): Promise<Map<string, DailyAnalyticsEngineRollupRow> | null> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const dataset = process.env.DEVPULSE_AE_DATASET?.trim() || "devpulse_telemetry";
  if (!accountId || !apiToken) return null;

  try {
    const query = `SELECT blob1 AS project_id, blob2 AS kind, SUM(_sample_interval * double1) AS total_count FROM ${dataset.replace(/[^a-zA-Z0-9_]/g, "")} WHERE toYYYYMMDD(timestamp) = '${day.replace(/-/g, "")}' GROUP BY project_id, kind`;
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/analytics_engine/sql`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "text/plain",
        },
        body: query,
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: AeSqlRow[] };
    if (!Array.isArray(json.data)) return null;

    const nowIso = new Date().toISOString();
    const map = new Map<string, DailyAnalyticsEngineRollupRow>();
    for (const row of json.data) {
      const pid = String(row.project_id || "").trim();
      if (!pid) continue;
      const entry = map.get(pid) ?? {
        projectId: pid,
        day,
        crashes: 0,
        pageviews: 0,
        traces: 0,
        logs: 0,
        archivedAt: nowIso,
      };
      const count = Math.max(0, Math.round(Number(row.total_count || 0)));
      if (row.kind === "crash") entry.crashes += count;
      else if (row.kind === "otlp_trace") entry.traces += count;
      else if (row.kind === "loki_log") entry.logs += count;
      else entry.pageviews += count;
      map.set(pid, entry);
    }
    return map;
  } catch {
    return null;
  }
}

/**
 * Serializes daily rollup rows into gzipped NDJSON archive payloads under R2 `tiers/team/ae-rollups/...`
 * so historical metrics outlive Cloudflare Analytics Engine's 90-day window for the 365-day Team SLA.
 */
export function buildLongTermRollupArchiveNdjson(rows: DailyAnalyticsEngineRollupRow[]): string {
  return rows.map((r) => JSON.stringify(r)).join("\n");
}

/**
 * Bridges Cloudflare Analytics Engine (90-day retention cap) to 365-day durable storage in
 * Turso `daily_metrics` + R2 compressed archives (`tiers/team/ae-rollups/YYYY/YYYY-MM-DD.ndjson.gz`).
 */
export async function rollupAnalyticsEngineToLongTermStorage(options: {
  nowMs?: number;
  limitProjects?: number;
} = {}): Promise<AeRollupExecutionResult> {
  const nowMs = options.nowMs ?? Date.now();
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const dayStart = `${day} 00:00:00`;
  const limit = Math.min(200, Math.max(1, options.limitProjects ?? 50));

  const aeMap = await fetchAnalyticsEngineDailyRollups(day);
  const source: AeRollupExecutionResult["source"] = aeMap
    ? "cloudflare_analytics_engine_sql"
    : "turso_daily_aggregation";

  const rows: DailyAnalyticsEngineRollupRow[] = [];
  if (aeMap && aeMap.size > 0) {
    rows.push(...aeMap.values());
  } else {
    const projectRows = await db.select({ id: projects.id }).from(projects).limit(limit);
    const nowIso = new Date(nowMs).toISOString();
    for (const p of projectRows) {
      const [[errCount], [pvCount], [trCount], [logCount]] = await Promise.all([
        db
          .select({ count: sql<number>`count(*)` })
          .from(errorEvents)
          .where(and(eq(errorEvents.projectId, p.id), gte(errorEvents.createdAt, dayStart)))
          .catch(() => [{ count: 0 }]),
        db
          .select({ count: sql<number>`count(*)` })
          .from(pageviews)
          .where(and(eq(pageviews.projectId, p.id), gte(pageviews.createdAt, dayStart)))
          .catch(() => [{ count: 0 }]),
        db
          .select({ count: sql<number>`count(*)` })
          .from(otelTraces)
          .where(and(eq(otelTraces.projectId, p.id), gte(otelTraces.createdAt, dayStart)))
          .catch(() => [{ count: 0 }]),
        db
          .select({ count: sql<number>`count(*)` })
          .from(structuredLogs)
          .where(and(eq(structuredLogs.projectId, p.id), gte(structuredLogs.createdAt, dayStart)))
          .catch(() => [{ count: 0 }]),
      ]);
      const crashes = Number(errCount?.count || 0);
      const pv = Number(pvCount?.count || 0);
      const traces = Number(trCount?.count || 0);
      const logs = Number(logCount?.count || 0);
      if (crashes + pv + traces + logs > 0) {
        rows.push({
          projectId: p.id,
          day,
          crashes,
          pageviews: pv,
          traces,
          logs,
          archivedAt: nowIso,
        });
      }
    }
  }

  let tursoRowsUpserted = 0;
  for (const row of rows) {
    const metricId = `dm_ae_${row.projectId.slice(0, 24)}_${day}`;
    const totalEvents = row.crashes + row.pageviews + row.traces + row.logs;
    await db
      .delete(dailyMetrics)
      .where(
        and(
          eq(dailyMetrics.projectId, row.projectId),
          eq(dailyMetrics.source, "web"),
          eq(dailyMetrics.metricType, "pageviews"),
          eq(dailyMetrics.date, day)
        )
      )
      .catch(() => {});

    await db
      .insert(dailyMetrics)
      .values({
        id: metricId,
        projectId: row.projectId,
        source: "web",
        metricType: "pageviews",
        date: day,
        value: totalEvents,
        metadataJson: JSON.stringify({
          crashes: row.crashes,
          pageviews: row.pageviews,
          traces: row.traces,
          logs: row.logs,
          source,
          retentionDays: 365,
        }),
      })
      .onConflictDoNothing()
      .catch(() => {});
    tursoRowsUpserted++;
  }

  let r2ArchiveKey: string | null = null;
  if (rows.length > 0) {
    const cfEnv = getCloudflareEnv();
    const creds = cfEnv?.DEVPULSE_R2
      ? {
          endpoint: "https://r2.cloudflarestorage.com",
          bucketName: String(cfEnv.R2_BUCKET_NAME || "devpulse-storage"),
          accessKeyId: "",
          secretAccessKey: "",
          useNativeBinding: true,
          nativeBucket: cfEnv.DEVPULSE_R2,
        }
      : getHostedR2Credentials();

    if (creds) {
      const ndjson = buildLongTermRollupArchiveNdjson(rows);
      const { bytes, gzipped } = await gzipCompressUtf8(ndjson);
      const key = `tiers/team/ae-rollups/${day.slice(0, 4)}/${day}.${gzipped ? "ndjson.gz" : "ndjson"}`;
      const putRes = await putR2Object(
        creds,
        key,
        bytes,
        gzipped ? "application/x-ndjson" : "application/x-ndjson; charset=utf-8"
      ).catch(() => ({ ok: false }));
      if (putRes.ok) r2ArchiveKey = key;
    }
  }

  return {
    day,
    source,
    projectsRolledUp: rows.length,
    tursoRowsUpserted,
    r2ArchiveKey,
    retentionHorizonDays: 365,
  };
}
