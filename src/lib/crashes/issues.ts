import { db } from "@/db";
import { ensurePhase3Schema } from "@/db/ensure-phase3-schema";
import { crashIssues } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { computeCrashFingerprint } from "./impact";
import { recordCrashIssueUser } from "./affected-users";

const ALERT_COOLDOWN_MS = 15 * 60 * 1000; // 15-minute cooldown between repeat alerts on same issue
const ALERT_MILESTONES = new Set([10, 50, 250, 1000, 5000]);

export interface CrashIssueUpsertResult {
  issueId: string;
  fingerprint: string;
  topFrame: string;
  occurrenceCount: number;
  shouldAlert: boolean;
  isRegression: boolean;
}

/**
 * Fingerprints an incoming crash (`projectId + errorName + normalized top frame`),
 * atomically upserts its grouped `crash_issues` record (`occurrenceCount`, `firstSeenAt`, `lastSeenAt`,
 * first/last release, distinct affected users), and evaluates the anti-storm alert cooldown gate so
 * crash loops never trigger alert storms.
 *
 * `release` is the event version. `userHash` is a project-scoped HMAC of the SDK user ID (see
 * `buildCrashUserHash`). Both are optional.
 */
export async function recordCrashIssueOccurrence(params: {
  projectId: string;
  errorName: string;
  stackTrace?: string | null;
  explicitRegression?: boolean;
  release?: string | null;
  userHash?: string | null;
}): Promise<CrashIssueUpsertResult> {
  const { fingerprint, topFrame } = await computeCrashFingerprint(
    params.projectId,
    params.errorName,
    params.stackTrace
  );
  const issueId = `iss_${params.projectId}_${fingerprint}`;
  const nowIso = new Date().toISOString();
  const release = params.release ? params.release.slice(0, 200) : null;

  // Must run before the select below: that select reads the Phase 3 columns.
  await ensurePhase3Schema().catch(() => {});

  const [existing] = await db
    .select()
    .from(crashIssues)
    .where(and(eq(crashIssues.projectId, params.projectId), eq(crashIssues.fingerprint, fingerprint)))
    .limit(1)
    .catch(() => []);

  if (!existing) {
    await db
      .insert(crashIssues)
      .values({
        id: issueId,
        projectId: params.projectId,
        fingerprint,
        errorName: params.errorName.slice(0, 255),
        topFrame,
        occurrenceCount: 1,
        status: "unresolved",
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        lastAlertedAt: nowIso,
        firstRelease: release,
        lastRelease: release,
      })
      .onConflictDoUpdate({
        target: crashIssues.id,
        set: {
          occurrenceCount: sql`${crashIssues.occurrenceCount} + 1`,
          lastSeenAt: nowIso,
        },
      })
      .catch(() => {});

    if (params.userHash) {
      await recordCrashIssueUser(db, params.projectId, fingerprint, params.userHash);
    }

    return {
      issueId,
      fingerprint,
      topFrame,
      occurrenceCount: 1,
      shouldAlert: true,
      isRegression: Boolean(params.explicitRegression),
    };
  }

  const nextCount = Number(existing.occurrenceCount || 1) + 1;
  const regressed = Boolean(params.explicitRegression || existing.status === "resolved");
  const lastAlertMs = existing.lastAlertedAt ? Date.parse(existing.lastAlertedAt) : 0;
  const cooldownExpired = !lastAlertMs || Date.now() - lastAlertMs >= ALERT_COOLDOWN_MS;

  const isMilestone = ALERT_MILESTONES.has(nextCount) || (nextCount > 5000 && nextCount % 5000 === 0);
  const shouldAlert =
    existing.status !== "ignored" && (regressed || (isMilestone && cooldownExpired));

  await db
    .update(crashIssues)
    .set({
      occurrenceCount: sql`${crashIssues.occurrenceCount} + 1`,
      lastSeenAt: nowIso,
      ...(regressed ? { status: "unresolved" } : {}),
      ...(shouldAlert ? { lastAlertedAt: nowIso } : {}),
      // Issues created before Phase 3 have no first_release; the first version seen after the
      // upgrade fills it in. Older history is not backfilled.
      ...(release ? { lastRelease: release, firstRelease: existing.firstRelease ?? release } : {}),
    })
    .where(eq(crashIssues.id, existing.id))
    .catch(() => {});

  if (params.userHash) {
    await recordCrashIssueUser(db, params.projectId, fingerprint, params.userHash);
  }

  return {
    issueId: existing.id,
    fingerprint,
    topFrame,
    occurrenceCount: nextCount,
    shouldAlert,
    isRegression: regressed,
  };
}
