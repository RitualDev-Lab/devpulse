import type { Client } from "@libsql/client";
import { ATTRIBUTION_PAID_KINDS, toSqliteTimestamp } from "./attribution";

/**
 * Release card (Phase 4e). For one release: new error issues, the users they hit, the gross revenue
 * those users paid, and the signup-to-paid conversion change across the release date.
 *
 * Joins: crash_issue_users.user_hash = billing_events.app_user_hash (same project-scoped HMAC of the
 * SDK user ID), and user_acquisitions.user_hash = billing_events.customer_user_hash (identify route).
 * Module has no runtime import of @/db so it can be tested against an in-memory libSQL client.
 */

const DAY_MS = 86_400_000;
const PAID_PLACEHOLDERS = ATTRIBUTION_PAID_KINDS.map(() => "?").join(", ");

/** Honest limits of the card, returned with every response. */
export const RELEASE_CARD_CAVEATS = [
  "Affected users are counted only when the SDK calls setUser.",
  "Affected revenue links payments recorded after app_user_hash was added; older rows are not linked.",
  "Affected revenue is gross per currency and all-time. Refunds are not netted and currencies are never summed.",
] as const;

export interface ReleaseErrors {
  /** Issues whose first_release is this version. */
  newIssues: number;
  /** Lifetime occurrences of those issues. */
  occurrences: number;
  /** Distinct hashed users across those issues. */
  affectedUsers: number;
}

export interface ReleaseRevenue {
  /** Distinct paying users among the affected users. */
  affectedPayingUsers: number;
  revenueByCurrency: Record<string, number>;
}

export interface ReleaseCohort {
  signups: number;
  payingUsers: number;
  /** payingUsers / signups, or null when there are no signups. */
  conversionRate: number | null;
}

export interface ReleaseCardData {
  projectId: string;
  version: string;
  releasedAt: string;
  windowDays: number;
  errors: ReleaseErrors;
  revenue: ReleaseRevenue;
  conversion: {
    before: ReleaseCohort;
    after: ReleaseCohort;
    /** Percentage points, after minus before. Null when either cohort has no signups. */
    changePoints: number | null;
    /** False while the post-release window is still open; the after cohort is then provisional. */
    postWindowComplete: boolean;
  };
  caveats: readonly string[];
}

export function buildCohort(signups: number, payingUsers: number): ReleaseCohort {
  return {
    signups,
    payingUsers,
    conversionRate: signups > 0 ? payingUsers / signups : null,
  };
}

/** Percentage-point change in conversion, rounded to two decimals. Null if either side is unknown. */
export function conversionChangePoints(before: ReleaseCohort, after: ReleaseCohort): number | null {
  if (before.conversionRate === null || after.conversionRate === null) return null;
  return Math.round((after.conversionRate - before.conversionRate) * 10_000) / 100;
}

/** Pure assembly of the card. The loader supplies the counts; this function only shapes them. */
export function buildReleaseCard(input: {
  projectId: string;
  version: string;
  releasedAt: string;
  windowDays: number;
  errors: ReleaseErrors;
  revenue: ReleaseRevenue;
  before: { signups: number; payingUsers: number };
  after: { signups: number; payingUsers: number };
  postWindowComplete: boolean;
}): ReleaseCardData {
  const before = buildCohort(input.before.signups, input.before.payingUsers);
  const after = buildCohort(input.after.signups, input.after.payingUsers);
  return {
    projectId: input.projectId,
    version: input.version,
    releasedAt: input.releasedAt,
    windowDays: input.windowDays,
    errors: input.errors,
    revenue: input.revenue,
    conversion: {
      before,
      after,
      changePoints: conversionChangePoints(before, after),
      postWindowComplete: input.postWindowComplete,
    },
    caveats: input.postWindowComplete
      ? RELEASE_CARD_CAVEATS
      : [...RELEASE_CARD_CAVEATS, "The post-release window is still open, so the after cohort is provisional."],
  };
}

/** Parses a SQLite UTC timestamp ("YYYY-MM-DD HH:MM:SS") or an ISO string into epoch ms. */
export function parseUtcMs(value: string): number {
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  return Date.parse(hasZone ? iso : `${iso}Z`);
}

/**
 * Loads the card for one release. `version` null selects the most recent release. Returns null when
 * the release is unknown. Requires the Phase 3 and Phase 4 schema.
 */
export async function loadReleaseCard(
  client: Client,
  projectId: string,
  version: string | null,
  windowDays: number,
  now: number = Date.now()
): Promise<ReleaseCardData | null> {
  const resolved = version ?? (await latestVersion(client, projectId));
  if (!resolved) return null;

  const releasedAtMs = await resolveReleasedAtMs(client, projectId, resolved);
  if (releasedAtMs === null) return null;

  const [errorRes, revenueRes, paidUsersRes, beforeCohort, afterCohort] = await Promise.all([
    client.execute({
      sql: `SELECT COUNT(*) AS issues, COALESCE(SUM(occurrence_count), 0) AS occ
            FROM crash_issues WHERE project_id = ? AND first_release = ?`,
      args: [projectId, resolved],
    }),
    client.execute({
      sql: `SELECT currency, SUM(amount_cents) AS cents FROM billing_events
            WHERE project_id = ? AND status = 'succeeded' AND event_kind IN (${PAID_PLACEHOLDERS})
              AND app_user_hash IN (${AFFECTED_HASHES_SQL})
            GROUP BY 1`,
      args: [projectId, ...ATTRIBUTION_PAID_KINDS, projectId, resolved],
    }),
    client.execute({
      sql: `SELECT COUNT(DISTINCT app_user_hash) AS n FROM billing_events
            WHERE project_id = ? AND status = 'succeeded' AND event_kind IN (${PAID_PLACEHOLDERS})
              AND app_user_hash IN (${AFFECTED_HASHES_SQL})`,
      args: [projectId, ...ATTRIBUTION_PAID_KINDS, projectId, resolved],
    }),
    cohortCounts(client, projectId, toSqliteTimestamp(releasedAtMs - windowDays * DAY_MS), toSqliteTimestamp(releasedAtMs)),
    cohortCounts(client, projectId, toSqliteTimestamp(releasedAtMs), toSqliteTimestamp(releasedAtMs + windowDays * DAY_MS)),
  ]);

  const usersRes = await client.execute({
    sql: `SELECT COUNT(DISTINCT u.user_hash) AS n FROM crash_issue_users u
          JOIN crash_issues i ON i.project_id = u.project_id AND i.fingerprint = u.fingerprint
          WHERE i.project_id = ? AND i.first_release = ?`,
    args: [projectId, resolved],
  });

  const errorRow = errorRes.rows[0];
  return buildReleaseCard({
    projectId,
    version: resolved,
    releasedAt: new Date(releasedAtMs).toISOString(),
    windowDays,
    errors: {
      newIssues: Number(errorRow?.issues ?? 0),
      occurrences: Number(errorRow?.occ ?? 0),
      affectedUsers: Number(usersRes.rows[0]?.n ?? 0),
    },
    revenue: {
      affectedPayingUsers: Number(paidUsersRes.rows[0]?.n ?? 0),
      revenueByCurrency: Object.fromEntries(
        revenueRes.rows.map((r) => [String(r.currency), Number(r.cents)])
      ),
    },
    before: beforeCohort,
    after: afterCohort,
    postWindowComplete: releasedAtMs + windowDays * DAY_MS <= now,
  });
}

/** Issues first seen on the release, as their hashed users. Parameters: projectId, release. */
const AFFECTED_HASHES_SQL = `SELECT u.user_hash FROM crash_issue_users u
  JOIN crash_issues i ON i.project_id = u.project_id AND i.fingerprint = u.fingerprint
  WHERE i.project_id = ? AND i.first_release = ?`;

async function latestVersion(client: Client, projectId: string): Promise<string | null> {
  const res = await client.execute({
    sql: `SELECT version FROM project_releases WHERE project_id = ? ORDER BY released_at DESC LIMIT 1`,
    args: [projectId],
  });
  return res.rows[0] ? String(res.rows[0].version) : null;
}

/** Release date from project_releases; falls back to the first issue seen on the release. */
async function resolveReleasedAtMs(client: Client, projectId: string, version: string): Promise<number | null> {
  const release = await client.execute({
    sql: `SELECT MIN(released_at) AS t FROM project_releases WHERE project_id = ? AND version = ?`,
    args: [projectId, version],
  });
  const fromRelease = release.rows[0]?.t;
  if (fromRelease) return parseUtcMs(String(fromRelease));

  const issue = await client.execute({
    sql: `SELECT MIN(first_seen_at) AS t FROM crash_issues WHERE project_id = ? AND first_release = ?`,
    args: [projectId, version],
  });
  const fromIssue = issue.rows[0]?.t;
  return fromIssue ? parseUtcMs(String(fromIssue)) : null;
}

/** Signups in [start, end) and how many of them have a succeeded paid payment. Timestamps are SQLite UTC. */
async function cohortCounts(
  client: Client,
  projectId: string,
  start: string,
  end: string
): Promise<{ signups: number; payingUsers: number }> {
  const [signups, payers] = await Promise.all([
    client.execute({
      sql: `SELECT COUNT(*) AS n FROM user_acquisitions
            WHERE project_id = ? AND created_at >= ? AND created_at < ?`,
      args: [projectId, start, end],
    }),
    client.execute({
      sql: `SELECT COUNT(DISTINCT a.user_hash) AS n FROM user_acquisitions a
            JOIN billing_events b ON b.project_id = a.project_id AND b.customer_user_hash = a.user_hash
            WHERE a.project_id = ? AND a.created_at >= ? AND a.created_at < ?
              AND b.status = 'succeeded' AND b.event_kind IN (${PAID_PLACEHOLDERS})`,
      args: [projectId, start, end, ...ATTRIBUTION_PAID_KINDS],
    }),
  ]);
  return {
    signups: Number(signups.rows[0]?.n ?? 0),
    payingUsers: Number(payers.rows[0]?.n ?? 0),
  };
}
