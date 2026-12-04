import { and, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { errorEvents, pageviews, uptimeChecks } from "@/db/schema";
import {
  computeWindowBurn,
  evaluateMultiWindowSloBurn,
  type MultiWindowSloEvaluation,
  type SloBurnAlert,
  type SloWindowMetrics,
} from "./policy";

export {
  computeWindowBurn,
  evaluateMultiWindowSloBurn,
  type MultiWindowSloEvaluation,
  type SloBurnAlert,
  type SloWindowMetrics,
};

/**
 * Fetches multi-window telemetry rollup counts from Cloudflare WAE SQL API when credentials exist,
 * with deterministic fallback to Turso indexed tables (`error_events`, `pageviews`, `uptime_checks`).
 */
export async function computeProjectSloReport(
  projectId: string,
  targetPercent = 99.9,
  nowMs = Date.now()
): Promise<MultiWindowSloEvaluation> {
  const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const cfToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const dataset = process.env.DEVPULSE_WAE_DATASET?.trim() || "devpulse_telemetry";
  const safeProj = projectId.replace(/[^a-zA-Z0-9_-]/g, "");

  if (cfAccount && cfToken && safeProj) {
    try {
      const sql = `
        SELECT
          SUM(IF(timestamp >= NOW() - INTERVAL '5' MINUTE, double1, 0)) AS req_5m,
          SUM(IF(timestamp >= NOW() - INTERVAL '5' MINUTE AND blob2 != 'ok' AND blob1 IN ('crash','log','otlp'), double1, 0)) AS err_5m,
          SUM(IF(timestamp >= NOW() - INTERVAL '30' MINUTE, double1, 0)) AS req_30m,
          SUM(IF(timestamp >= NOW() - INTERVAL '30' MINUTE AND blob2 != 'ok' AND blob1 IN ('crash','log','otlp'), double1, 0)) AS err_30m,
          SUM(IF(timestamp >= NOW() - INTERVAL '1' HOUR, double1, 0)) AS req_1h,
          SUM(IF(timestamp >= NOW() - INTERVAL '1' HOUR AND blob2 != 'ok' AND blob1 IN ('crash','log','otlp'), double1, 0)) AS err_1h,
          SUM(IF(timestamp >= NOW() - INTERVAL '6' HOUR, double1, 0)) AS req_6h,
          SUM(IF(timestamp >= NOW() - INTERVAL '6' HOUR AND blob2 != 'ok' AND blob1 IN ('crash','log','otlp'), double1, 0)) AS err_6h,
          SUM(IF(timestamp >= NOW() - INTERVAL '3' DAY, double1, 0)) AS req_3d,
          SUM(IF(timestamp >= NOW() - INTERVAL '3' DAY AND blob2 != 'ok' AND blob1 IN ('crash','log','otlp'), double1, 0)) AS err_3d
        FROM ${dataset}
        WHERE index1 = '${safeProj}' AND timestamp >= NOW() - INTERVAL '3' DAY
      `;
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/analytics_engine/sql`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${cfToken}`, "Content-Type": "text/plain" },
          body: sql,
          signal: AbortSignal.timeout(3500),
        }
      );
      if (res.ok) {
        const json = (await res.json()) as { data?: Array<Record<string, number>> };
        const row = json.data?.[0];
        if (row && Number(row.req_3d || 0) > 0) {
          return evaluateMultiWindowSloBurn({
            targetPercent,
            source: "wae_sql",
            counts: {
              "5m": { total: Number(row.req_5m || 0), failed: Number(row.err_5m || 0) },
              "30m": { total: Number(row.req_30m || 0), failed: Number(row.err_30m || 0) },
              "1h": { total: Number(row.req_1h || 0), failed: Number(row.err_1h || 0) },
              "6h": { total: Number(row.req_6h || 0), failed: Number(row.err_6h || 0) },
              "3d": { total: Number(row.req_3d || 0), failed: Number(row.err_3d || 0) },
            },
          });
        }
      }
    } catch {
      // Fall back to Turso rollups cleanly
    }
  }

  const cutoff3d = new Date(nowMs - 3 * 86_400_000).toISOString();
  const [errs, views, checks] = await Promise.all([
    db
      .select({ createdAt: errorEvents.createdAt })
      .from(errorEvents)
      .where(and(eq(errorEvents.projectId, projectId), gte(errorEvents.createdAt, cutoff3d)))
      .catch(() => []),
    db
      .select({ createdAt: pageviews.createdAt })
      .from(pageviews)
      .where(and(eq(pageviews.projectId, projectId), gte(pageviews.createdAt, cutoff3d)))
      .catch(() => []),
    db
      .select({ status: uptimeChecks.status, checkedAt: uptimeChecks.checkedAt })
      .from(uptimeChecks)
      .where(and(eq(uptimeChecks.projectId, projectId), gte(uptimeChecks.checkedAt, cutoff3d)))
      .catch(() => []),
  ]);

  const bucket = (windowMs: number) => {
    const start = nowMs - windowMs;
    const failedErrs = errs.filter((e) => Date.parse(e.createdAt) >= start).length;
    const failedChecks = checks.filter((c) => c.status === "down" && Date.parse(c.checkedAt) >= start).length;
    const okViews = views.filter((v) => Date.parse(v.createdAt) >= start).length;
    const okChecks = checks.filter((c) => c.status !== "down" && Date.parse(c.checkedAt) >= start).length;
    const failed = failedErrs + failedChecks;
    const total = failed + okViews + okChecks;
    return { total, failed };
  };

  return evaluateMultiWindowSloBurn({
    targetPercent,
    source: "turso_rollup",
    counts: {
      "5m": bucket(5 * 60_000),
      "30m": bucket(30 * 60_000),
      "1h": bucket(60 * 60_000),
      "6h": bucket(6 * 3600_000),
      "3d": bucket(3 * 86_400_000),
    },
  });
}
