import type { client as DefaultClientType, db as DefaultDb } from "@/db";
import { crashIssues, crashIssueUsers } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import type { AlertScope } from "@/lib/alerts/scope";

/**
 * Counts each distinct end user once per crash issue. The primary-key insert is the dedupe: the
 * issue's affected_users counter only moves when the insert actually added a row.
 */
export async function recordCrashIssueUser(
  database: typeof DefaultDb,
  projectId: string,
  fingerprint: string,
  userHash: string
): Promise<boolean> {
  const inserted = await database
    .insert(crashIssueUsers)
    // ISO timestamp so the alert window compares correctly against app-written ISO strings.
    .values({ projectId, fingerprint, userHash, firstSeenAt: new Date().toISOString() })
    .onConflictDoNothing()
    .returning({ userHash: crashIssueUsers.userHash })
    .catch((err: unknown) => {
      console.error("[crash-issues] failed to record affected user", err);
      return [];
    });
  if (inserted.length === 0) return false;
  await database
    .update(crashIssues)
    .set({ affectedUsers: sql`${crashIssues.affectedUsers} + 1` })
    .where(and(eq(crashIssues.projectId, projectId), eq(crashIssues.fingerprint, fingerprint)))
    .catch(() => {});
  return true;
}

/**
 * Counts distinct end users first seen on in-scope crash issues since `windowStartIso`.
 * A user counts once even if several issues hit them. A release scope uses issues whose latest
 * release matches, because user rows do not store a release. Timestamps are app-written ISO
 * strings, so string comparison orders them.
 */
export async function countNewAffectedUsers(
  client: typeof DefaultClientType,
  projectId: string,
  windowStartIso: string,
  scope: AlertScope
): Promise<number> {
  let result;
  if (scope.scopeType === "issue") {
    result = await client.execute({
      sql: `SELECT COUNT(DISTINCT user_hash) AS n FROM crash_issue_users
            WHERE project_id = ? AND fingerprint = ? AND first_seen_at >= ?`,
      args: [projectId, scope.scopeValue ?? "", windowStartIso],
    });
  } else if (scope.scopeType === "release") {
    result = await client.execute({
      sql: `SELECT COUNT(DISTINCT u.user_hash) AS n FROM crash_issue_users u
            JOIN crash_issues i ON i.project_id = u.project_id AND i.fingerprint = u.fingerprint
            WHERE u.project_id = ? AND i.last_release = ? AND u.first_seen_at >= ?`,
      args: [projectId, scope.scopeValue ?? "", windowStartIso],
    });
  } else {
    result = await client.execute({
      sql: `SELECT COUNT(DISTINCT user_hash) AS n FROM crash_issue_users
            WHERE project_id = ? AND first_seen_at >= ?`,
      args: [projectId, windowStartIso],
    });
  }
  return Number(result.rows[0]?.n ?? 0);
}
