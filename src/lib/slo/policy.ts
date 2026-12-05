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

export interface ReleaseGateEvaluation {
  passed: boolean;
  projectId: string;
  version: string;
  crashFreeRate: number;
  minCrashFreePercent: number;
  totalSessions: number;
  crashCount: number;
  burnRate1h: number;
  maxBurnRate: number;
  reasons: string[];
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

export function evaluateReleaseGatePolicy(params: {
  projectId: string;
  version: string;
  totalSessions: number;
  crashCount: number;
  minCrashFreePercent: number;
  burnRate1h: number;
  maxBurnRate: number;
}): ReleaseGateEvaluation {
  const sessions = Math.max(params.totalSessions, params.crashCount);
  const crashFreeRate =
    sessions > 0
      ? Number(Math.max(0, ((sessions - params.crashCount) / sessions) * 100).toFixed(3))
      : 0;

  // Fail closed: a release with no sessions (or an unknown version) is unverified, not crash-free.
  const reasons: string[] = [];
  if (sessions === 0) {
    reasons.push(
      `No session data for release ${params.version}; crash-free rate cannot be verified`
    );
  } else if (crashFreeRate < params.minCrashFreePercent) {
    reasons.push(
      `Crash-free rate ${crashFreeRate}% is below threshold ${params.minCrashFreePercent}%`
    );
  }
  if (params.burnRate1h > params.maxBurnRate) {
    reasons.push(
      `1h SLO error-budget burn rate ${params.burnRate1h}x exceeds limit ${params.maxBurnRate}x`
    );
  }

  return {
    passed: reasons.length === 0,
    projectId: params.projectId,
    version: params.version,
    crashFreeRate,
    minCrashFreePercent: params.minCrashFreePercent,
    totalSessions: sessions,
    crashCount: params.crashCount,
    burnRate1h: params.burnRate1h,
    maxBurnRate: params.maxBurnRate,
    reasons,
  };
}
