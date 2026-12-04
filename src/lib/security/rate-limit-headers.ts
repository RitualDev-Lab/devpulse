export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtEpoch: number;
  retryAfterSeconds: number;
}

/**
 * Standardized rate-limit HTTP headers emitted across DevPulse ingestion endpoints.
 */
export function buildRateLimitHeaders(
  rl: RateLimitResult,
  options?: { includeRetryAfter?: boolean }
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-DevPulse-Rate-Limit-Limit": String(rl.limit),
    "X-DevPulse-Rate-Limit-Remaining": String(Math.max(0, rl.remaining)),
    "X-DevPulse-Rate-Limit-Reset": String(rl.resetAtEpoch),
  };
  if (options?.includeRetryAfter || !rl.allowed) {
    headers["Retry-After"] = String(Math.max(1, rl.retryAfterSeconds));
  }
  return headers;
}
