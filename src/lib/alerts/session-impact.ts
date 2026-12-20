export interface SessionImpactEvaluationInput {
  errors: Array<{
    id: string;
    sessionKey?: string | null;
    version: string | null;
    fingerprint: string | null;
    createdAt: string;
  }>;
  sessions: Array<{
    sessionKey: string;
    createdAt: string;
  }>;
  windowMinutes: number;
  thresholdPercent: number;
  minCrashSessions?: number;
  nowMs?: number;
}

export interface SessionImpactEvaluationResult {
  crashSessions: number;
  activeSessions: number;
  impactPercent: number;
  thresholdPercent: number;
  windowMinutes: number;
  fired: boolean;
  reason: string;
}

/**
 * Evaluates rolling-window percentage-based session impact alerts
 * (`crash_sessions / total_active_sessions > thresholdPercent%`), suppressing
 * 1-off noise below `minCrashSessions` (default 2).
 */
export function evaluateSessionImpactThreshold(
  input: SessionImpactEvaluationInput,
): SessionImpactEvaluationResult {
  const nowMs = input.nowMs ?? Date.now();
  const windowMinutes = Math.max(1, Math.min(1440, Math.round(input.windowMinutes || 10)));
  const winStartIso = new Date(nowMs - windowMinutes * 60_000).toISOString();
  const minCrashSessions = Math.max(1, input.minCrashSessions ?? 2);
  const thresholdPercent = Math.max(0.05, Math.min(100, input.thresholdPercent));

  const crashSessionSet = new Set<string>();
  for (const err of input.errors) {
    if (err.createdAt < winStartIso) continue;
    const key = err.sessionKey?.trim() || err.id;
    crashSessionSet.add(key);
  }

  const activeSessionSet = new Set<string>();
  for (const s of input.sessions) {
    if (s.createdAt < winStartIso) continue;
    if (s.sessionKey?.trim()) {
      activeSessionSet.add(s.sessionKey.trim());
    }
  }

  const crashSessions = crashSessionSet.size;
  // Total active sessions is at least as large as crashing sessions when session tracking is sparse
  const activeSessions = Math.max(activeSessionSet.size, crashSessions, 1);
  const impactPercent = Number(((crashSessions / activeSessions) * 100).toFixed(2));
  const fired = crashSessions >= minCrashSessions && impactPercent > thresholdPercent;

  return {
    crashSessions,
    activeSessions,
    impactPercent,
    thresholdPercent,
    windowMinutes,
    fired,
    reason: fired
      ? `Session impact ${impactPercent}% (${crashSessions}/${activeSessions} sessions in ${windowMinutes}m) exceeded ${thresholdPercent}% threshold.`
      : `Session impact ${impactPercent}% (${crashSessions}/${activeSessions} sessions in ${windowMinutes}m) within ${thresholdPercent}% threshold.`,
  };
}
