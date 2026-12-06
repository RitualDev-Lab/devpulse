import type { Client } from "@libsql/client";

export const TRAFFIC_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

/** Trailing slash removed except on the root, so /pricing/ and /pricing count as one page. */
export function normalizeTrafficPath(path: string): string {
  const withSlash = path.startsWith("/") ? path : `/${path}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") || "/" : withSlash;
}

/**
 * Page views per pathname for one project over the trailing window. Counts the legacy `pageviews`
 * table (`pageview` event) plus `unified_events` rows (`pageview` kind) from the batch API. A beacon
 * hit is written to both tables under the same id, so unified rows already in `pageviews` are skipped.
 * Pages with no views are absent.
 */
export async function loadPageTraffic(
  client: Client,
  projectId: string,
  days: number = TRAFFIC_WINDOW_DAYS,
  now: number = Date.now()
): Promise<Map<string, number>> {
  const since = new Date(now - days * DAY_MS).toISOString().slice(0, 19).replace("T", " ");
  const res = await client.execute({
    sql: `SELECT path, COUNT(*) AS views FROM (
            SELECT path FROM pageviews
            WHERE project_id = ? AND event_name = 'pageview' AND created_at >= ?
            UNION ALL
            SELECT u.path FROM unified_events u
            WHERE u.project_id = ? AND u.kind = 'pageview' AND u.occurred_at >= ? AND u.path IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM pageviews p WHERE p.id = u.id)
          ) GROUP BY path`,
    args: [projectId, since, projectId, since],
  });
  const traffic = new Map<string, number>();
  for (const row of res.rows) {
    const path = normalizeTrafficPath(String(row.path ?? "/"));
    traffic.set(path, (traffic.get(path) ?? 0) + Number(row.views ?? 0));
  }
  return traffic;
}
