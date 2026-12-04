import { and, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { errorEvents, pageviews, uptimeChecks } from "@/db/schema";

export interface SloWindowMetrics {
  window: "5m" | "30m" | "1h" | "6h" | "3d";
  totalRequests: number;
  failedRequests: number;
  errorRate: number;
  burnRate: number;
}

export interface SloBurnAlert {
  id: "fast_page" | "medium_ticket" | "slow_warn";
  severity: "page" | "ticket" | "warn";
  title: string;
  firing: boolean;
  thresholdBurnRate: number;
  shortWindow: "5m" | "30m" | "6h";
  longWindow: "1h" | "6h" | "3d";
  shortBurnRate: number;
  longBurnRate: number;
  budgetConsumedPercent: number;
}

export interface MultiWindowSloEvaluation {
  targetPercent: number;
  errorBudgetFraction: number;
  errorBudgetRemainingPercent: number;
  overallStatus: "healthy" | "warning" | "burning";
  source: "wae_sql" | "turso_rollup";
  windows: Record<"5m" | "30m" | "1h" | "6h" | "3d", SloWindowMetrics>;
  alerts: SloBurnAlert[];
}

export function computeWindowBurn(
  window: SloWindowMetrics["window"],
  totalRequests: number,
  failedRequests: number,
  errorBudgetFraction: number
): SloWindowMetrics {
  const safeTotal = Math.max(0, totalRequests);
  const safeFailed = Math.min(safeTotal, Math.max(0, failedRequests));
  const errorRate = safeTotal > 0 ? safeFailed / safeTotal : 0;
  const burnRate = errorBudgetFraction > 0 ? errorRate / errorBudgetFraction : 0;
  return {
    window,
    totalRequests: safeTotal,
    failedRequests: safeFailed,
    errorRate: Math.round(errorRate * 1_000_000) / 1_000_000,
    burnRate: Math.round(burnRate * 100) / 100,
  };
}

/**
 * Google SRE Multi-Window Error-Budget Burn-Rate Evaluator:
 * - Fast burn (Page): 5m & 1h >= 14.4x (consumes 2% of 30d budget in 1h)
 * - Medium burn (Ticket): 30m & 6h >= 6.0x (consumes 5% of 30d budget in 6h)
 * - Slow burn (Warn): 6h & 3d >= 1.0x (consumes 10% of 30d budget in 3d)
 */
export function evaluateMultiWindowSloBurn(params: {
  targetPercent?: number;
  source?: "wae_sql" | "turso_rollup";
  counts: Record<"5m" | "30m" | "1h" | "6h" | "3d", { total: number; failed: number }>;
}): MultiWindowSloEvaluation {
  const targetPercent = Math.min(99.999, Math.max(90, Number(params.targetPercent ?? 99.9)));
  const errorBudgetFraction = Math.max(1e-6, (100 - targetPercent) / 100);

  const w5m = computeWindowBurn("5m", params.counts["5m"].total, params.counts["5m"].failed, errorBudgetFraction);
  const w30m = computeWindowBurn("30m", params.counts["30m"].total, params.counts["30m"].failed, errorBudgetFraction);
  const w1h = computeWindowBurn("1h", params.counts["1h"].total, params.counts["1h"].failed, errorBudgetFraction);
  const w6h = computeWindowBurn("6h", params.counts["6h"].total, params.counts["6h"].failed, errorBudgetFraction);
  const w3d = computeWindowBurn("3d", params.counts["3d"].total, params.counts["3d"].failed, errorBudgetFraction);

  const alerts: SloBurnAlert[] = [
    {
      id: "fast_page",
      severity: "page",
      title: "Fast Burn (1h + 5m >= 14.4x error budget)",
      firing: w1h.totalRequests >= 5 && w1h.burnRate >= 14.4 && w5m.burnRate >= 14.4,
      thresholdBurnRate: 14.4,
      shortWindow: "5m",
      longWindow: "1h",
      shortBurnRate: w5m.burnRate,
      longBurnRate: w1h.burnRate,
      budgetConsumedPercent: Math.round(((w1h.burnRate * 1) / 720) * 10000) / 100,
    },
    {
      id: "medium_ticket",
      severity: "ticket",
      title: "Elevated Burn (6h + 30m >= 6.0x error budget)",
      firing: w6h.totalRequests >= 10 && w6h.burnRate >= 6.0 && w30m.burnRate >= 6.0,
      thresholdBurnRate: 6.0,
      shortWindow: "30m",
      longWindow: "6h",
      shortBurnRate: w30m.burnRate,
      longBurnRate: w6h.burnRate,
      budgetConsumedPercent: Math.round(((w6h.burnRate * 6) / 720) * 10000) / 100,
    },
    {
      id: "slow_warn",
      severity: "warn",
      title: "Slow Budget Drain (3d + 6h >= 1.0x error budget)",
      firing: w3d.totalRequests >= 20 && w3d.burnRate >= 1.0 && w6h.burnRate >= 1.0,
      thresholdBurnRate: 1.0,
      shortWindow: "6h",
      longWindow: "3d",
      shortBurnRate: w6h.burnRate,
      longBurnRate: w3d.burnRate,
      budgetConsumedPercent: Math.round(((w3d.burnRate * 72) / 720) * 10000) / 100,
    },
  ];

  const hasPage = alerts[0].firing;
  const hasWarn = alerts[1].firing || alerts[2].firing;
  const consumed30dPct = Math.min(100, (w3d.burnRate * 72 / 720) * 100);
  const errorBudgetRemainingPercent = Math.max(
    0,
    Math.round((100 - consumed30dPct) * 100) / 100
  );

  return {
    targetPercent,
    errorBudgetFraction,
    errorBudgetRemainingPercent,
    overallStatus: hasPage ? "burning" : hasWarn ? "warning" : "healthy",
    source: params.source || "turso_rollup",
    windows: { "5m": w5m, "30m": w30m, "1h": w1h, "6h": w6h, "3d": w3d },
    alerts,
  };
}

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
