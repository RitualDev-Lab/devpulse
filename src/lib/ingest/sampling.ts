/**
 * Deterministic-or-random ingestion head sampling & workspace quota threshold helpers.
 */

export interface QuotaAlertEvaluation {
  used: number;
  limit: number;
  percentUsed: number;
  thresholdPercent: number;
  alertTriggered: boolean;
  exceeded: boolean;
}

export function normalizeSampleRateBp(raw?: number | null): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 10000;
  return Math.max(0, Math.min(10000, Math.round(raw)));
}

export function normalizeQuotaAlertPercent(raw?: number | null): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 80;
  return Math.max(1, Math.min(100, Math.round(raw)));
}

/**
 * Evaluates whether an inbound telemetry event passes head sampling (10000 = 100.00%).
 * Deterministic FNV-1a hashing is used when a seed (e.g. traceId / fingerprint) is supplied.
 */
export function shouldSampleEvent(
  sampleRateBp?: number | null,
  deterministicSeed?: string | null,
  forceSample = false
): boolean {
  if (forceSample) return true;
  const rate = normalizeSampleRateBp(sampleRateBp);
  if (rate >= 10000) return true;
  if (rate <= 0) return false;

  if (deterministicSeed && deterministicSeed.trim().length > 0) {
    let hash = 2166136261;
    const s = deterministicSeed.trim();
    for (let i = 0; i < s.length; i++) {
      hash ^= s.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const bucket = (hash >>> 0) % 10000;
    return bucket < rate;
  }

  return Math.floor(Math.random() * 10000) < rate;
}

export function evaluateQuotaAlertStatus(params: {
  used: number;
  limit: number;
  thresholdPercent?: number | null;
}): QuotaAlertEvaluation {
  const used = Math.max(0, Number(params.used) || 0);
  const limit = Math.max(1, Number(params.limit) || 1);
  const thresholdPercent = normalizeQuotaAlertPercent(params.thresholdPercent);
  const percentUsed = Number(Math.min(100, (used / limit) * 100).toFixed(1));
  return {
    used,
    limit,
    percentUsed,
    thresholdPercent,
    alertTriggered: percentUsed >= thresholdPercent,
    exceeded: used >= limit,
  };
}
