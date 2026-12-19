import type { Client, InStatement } from "@libsql/client";
import { mirrorUnifiedEventsToClickHouse } from "@/db/enterprise-adapter";
import { getActiveTenantOrgId } from "@/db/postgres-oltp";
import { UNIFIED_EVENT_KINDS, type UnifiedEvent, type UnifiedEventKind } from "./contract";

/**
 * Writes validated events in one libSQL/Postgres batch (all-or-nothing for the batch).
 * `INSERT OR IGNORE` on the event id makes client retries idempotent.
 * In `DEVPULSE_STORAGE_MODE=scale` with `CLICKHOUSE_URL`, also mirrors events to ClickHouse OLAP.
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
  if ((process.env.DEVPULSE_STORAGE_MODE || "").toLowerCase() === "scale" && process.env.CLICKHOUSE_URL?.trim()) {
    await mirrorUnifiedEventsToClickHouse({
      organizationId: getActiveTenantOrgId() || "default",
      projectId,
      events,
    }).catch((err) => {
      console.warn("ClickHouse scale-mode dual-write skipped:", err instanceof Error ? err.message : String(err));
    });
  }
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

export interface UnifiedDownloadBreakdown {
  total: number;
  byName: Array<{ name: string; count: number }>;
  byRelease: Array<{ release: string; count: number }>;
  byEnvironment: Array<{ environment: string; count: number }>;
}

export interface UnifiedRevenueBreakdown {
  /** Totals are per currency. Amounts are integer minor units (e.g. cents); currencies are never summed together. */
  byCurrency: Array<{ currency: string; count: number; amountMinor: number }>;
  byName: Array<{ name: string; currency: string; count: number; amountMinor: number }>;
  daily: Array<{ date: string; currency: string; count: number; amountMinor: number }>;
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
  downloads: UnifiedDownloadBreakdown;
  revenue: UnifiedRevenueBreakdown;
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
    downloads: { total: 0, byName: [], byRelease: [], byEnvironment: [] },
    revenue: { byCurrency: [], byName: [], daily: [] },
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
  const [
    totals,
    paths,
    customs,
    daily,
    countsByKind,
    downloadTotals,
    downloadNames,
    downloadReleases,
    downloadEnvironments,
    revenueByCurrency,
    revenueByName,
    revenueDaily,
  ] = await Promise.all([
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
    client.execute({
      sql: `SELECT COUNT(*) AS total FROM unified_events
        WHERE project_id = ? AND kind = 'download' AND occurred_at >= ?`,
      args: [projectId, sinceIso],
    }),
    client.execute({
      sql: `SELECT name, COUNT(*) AS total FROM unified_events
        WHERE project_id = ? AND kind = 'download' AND occurred_at >= ?
        GROUP BY name ORDER BY total DESC, name ASC LIMIT ?`,
      args: [projectId, sinceIso, SUMMARY_TOP_LIMIT],
    }),
    client.execute({
      sql: `SELECT release, COUNT(*) AS total FROM unified_events
        WHERE project_id = ? AND kind = 'download' AND occurred_at >= ? AND release IS NOT NULL
        GROUP BY release ORDER BY total DESC, release ASC LIMIT ?`,
      args: [projectId, sinceIso, SUMMARY_TOP_LIMIT],
    }),
    client.execute({
      sql: `SELECT environment, COUNT(*) AS total FROM unified_events
        WHERE project_id = ? AND kind = 'download' AND occurred_at >= ? AND environment IS NOT NULL
        GROUP BY environment ORDER BY total DESC, environment ASC LIMIT ?`,
      args: [projectId, sinceIso, SUMMARY_TOP_LIMIT],
    }),
    client.execute({
      sql: `SELECT currency, COUNT(*) AS total, COALESCE(SUM(amount_minor), 0) AS amount
        FROM unified_events WHERE project_id = ? AND kind = 'revenue' AND occurred_at >= ?
        GROUP BY currency ORDER BY amount DESC, currency ASC`,
      args: [projectId, sinceIso],
    }),
    client.execute({
      sql: `SELECT name, currency, COUNT(*) AS total, COALESCE(SUM(amount_minor), 0) AS amount
        FROM unified_events WHERE project_id = ? AND kind = 'revenue' AND occurred_at >= ?
        GROUP BY name, currency ORDER BY amount DESC, name ASC, currency ASC LIMIT ?`,
      args: [projectId, sinceIso, SUMMARY_TOP_LIMIT],
    }),
    client.execute({
      sql: `SELECT substr(occurred_at, 1, 10) AS day, currency, COUNT(*) AS total,
          COALESCE(SUM(amount_minor), 0) AS amount
        FROM unified_events WHERE project_id = ? AND kind = 'revenue' AND occurred_at >= ?
        GROUP BY day, currency ORDER BY day ASC, currency ASC`,
      args: [projectId, sinceIso],
    }),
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
    downloads: {
      total: Number(downloadTotals.rows[0]?.total ?? 0),
      byName: downloadNames.rows.map((r) => ({ name: String(r.name), count: Number(r.total) })),
      byRelease: downloadReleases.rows.map((r) => ({ release: String(r.release), count: Number(r.total) })),
      byEnvironment: downloadEnvironments.rows.map((r) => ({
        environment: String(r.environment),
        count: Number(r.total),
      })),
    },
    revenue: {
      byCurrency: revenueByCurrency.rows.map((r) => ({
        currency: String(r.currency),
        count: Number(r.total),
        amountMinor: Number(r.amount),
      })),
      byName: revenueByName.rows.map((r) => ({
        name: String(r.name),
        currency: String(r.currency),
        count: Number(r.total),
        amountMinor: Number(r.amount),
      })),
      daily: revenueDaily.rows.map((r) => ({
        date: String(r.day),
        currency: String(r.currency),
        count: Number(r.total),
        amountMinor: Number(r.amount),
      })),
    },
  };
}
