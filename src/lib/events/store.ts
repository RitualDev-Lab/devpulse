import type { Client, InStatement } from "@libsql/client";
import { UNIFIED_EVENT_KINDS, type UnifiedEvent, type UnifiedEventKind } from "./contract";

/**
 * Writes validated events in one libSQL batch (all-or-nothing for the batch).
 * `INSERT OR IGNORE` on the event id makes client retries idempotent.
 */
export async function insertUnifiedEvents(
  client: Pick<Client, "batch">,
  projectId: string,
  events: UnifiedEvent[],
  receivedAt: string = new Date().toISOString()
): Promise<number> {
  if (events.length === 0) return 0;
  const statements: InStatement[] = events.map((event) => ({
    sql: `INSERT OR IGNORE INTO unified_events
      (id, project_id, kind, name, occurred_at, visitor_id, path, release, environment, amount_minor, currency, properties_json, received_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      event.id,
      projectId,
      event.kind,
      event.name,
      event.occurredAt,
      event.visitorId,
      event.path,
      event.release,
      event.environment,
      event.amountMinor,
      event.currency,
      JSON.stringify(event.properties),
      receivedAt,
    ],
  }));
  await client.batch(statements, "write");
  return events.length;
}

/** Counts a project's events per kind since an ISO timestamp. Every kind is present in the result. */
export async function countUnifiedEventsByKind(
  client: Pick<Client, "execute">,
  projectId: string,
  sinceIso: string
): Promise<Record<UnifiedEventKind, number>> {
  const result = await client.execute({
    sql: `SELECT kind, COUNT(*) AS total FROM unified_events
      WHERE project_id = ? AND occurred_at >= ? GROUP BY kind`,
    args: [projectId, sinceIso],
  });
  const counts = Object.fromEntries(UNIFIED_EVENT_KINDS.map((kind) => [kind, 0])) as Record<UnifiedEventKind, number>;
  for (const row of result.rows) {
    const kind = String(row.kind) as UnifiedEventKind;
    if (kind in counts) counts[kind] = Number(row.total);
  }
  return counts;
}

export interface UnifiedSummary {
  windowStart: string;
  pageviews: number;
  /** Distinct pseudonymous visitor ids among pageviews. Unidentified hits are not counted. */
  uniqueVisitors: number;
  topPaths: Array<{ path: string; count: number }>;
  topCustomEvents: Array<{ name: string; count: number }>;
  daily: Array<{ date: string; pageviews: number; uniqueVisitors: number }>;
  countsByKind: Record<UnifiedEventKind, number>;
}

const SUMMARY_TOP_LIMIT = 10;

/** True when the unified table has not been created yet (no ingest has run on this database). */
export function isMissingUnifiedEventsTable(error: unknown): boolean {
  return error instanceof Error && /no such table: unified_events/.test(error.message);
}

export function emptyUnifiedSummary(sinceIso: string): UnifiedSummary {
  return {
    windowStart: sinceIso,
    pageviews: 0,
    uniqueVisitors: 0,
    topPaths: [],
    topCustomEvents: [],
    daily: [],
    countsByKind: Object.fromEntries(UNIFIED_EVENT_KINDS.map((kind) => [kind, 0])) as Record<UnifiedEventKind, number>,
  };
}

/**
 * Read-side summary of the unified data plane since `sinceIso`. Pageview metrics are
 * computed from `kind = 'pageview'` rows only; custom event names are listed separately.
 */
export async function loadUnifiedSummary(
  client: Pick<Client, "execute">,
  projectId: string,
  sinceIso: string
): Promise<UnifiedSummary> {
  const [totals, paths, customs, daily, countsByKind] = await Promise.all([
    client.execute({
      sql: `SELECT COUNT(*) AS pageviews, COUNT(DISTINCT visitor_id) AS unique_visitors
        FROM unified_events WHERE project_id = ? AND kind = 'pageview' AND occurred_at >= ?`,
      args: [projectId, sinceIso],
    }),
    client.execute({
      sql: `SELECT path, COUNT(*) AS total FROM unified_events
        WHERE project_id = ? AND kind = 'pageview' AND occurred_at >= ? AND path IS NOT NULL
        GROUP BY path ORDER BY total DESC, path ASC LIMIT ?`,
      args: [projectId, sinceIso, SUMMARY_TOP_LIMIT],
    }),
    client.execute({
      sql: `SELECT name, COUNT(*) AS total FROM unified_events
        WHERE project_id = ? AND kind = 'custom' AND occurred_at >= ?
        GROUP BY name ORDER BY total DESC, name ASC LIMIT ?`,
      args: [projectId, sinceIso, SUMMARY_TOP_LIMIT],
    }),
    client.execute({
      sql: `SELECT substr(occurred_at, 1, 10) AS day, COUNT(*) AS pageviews,
          COUNT(DISTINCT visitor_id) AS unique_visitors
        FROM unified_events WHERE project_id = ? AND kind = 'pageview' AND occurred_at >= ?
        GROUP BY day ORDER BY day ASC`,
      args: [projectId, sinceIso],
    }),
    countUnifiedEventsByKind(client, projectId, sinceIso),
  ]);

  const row = totals.rows[0];
  return {
    windowStart: sinceIso,
    pageviews: Number(row?.pageviews ?? 0),
    uniqueVisitors: Number(row?.unique_visitors ?? 0),
    topPaths: paths.rows.map((r) => ({ path: String(r.path), count: Number(r.total) })),
    topCustomEvents: customs.rows.map((r) => ({ name: String(r.name), count: Number(r.total) })),
    daily: daily.rows.map((r) => ({
      date: String(r.day),
      pageviews: Number(r.pageviews),
      uniqueVisitors: Number(r.unique_visitors),
    })),
    countsByKind,
  };
}
