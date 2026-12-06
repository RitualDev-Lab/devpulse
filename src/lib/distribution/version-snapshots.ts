import type { Client } from "@libsql/client";

/**
 * Per-version download snapshots (Phase 5).
 *
 * One row per (project, source, package, version, day). `downloads_total` is the cumulative
 * registry count observed on `snapshot_date`; `downloads_day` is the downloads on that day,
 * either reported by the registry (crates.io) or derived from consecutive totals (GitHub,
 * RubyGems). Only public registry counts are stored: no IPs, no user identifiers.
 *
 * This module has no runtime import of "@/db" so it can be tested against an in-memory client.
 */

export type DistributionSource = "github" | "crates" | "rubygems";

export interface VersionTotal {
  version: string;
  downloads: number;
}

export interface VersionDaily {
  version: string;
  date: string;
  downloads: number;
}

export const MAX_VERSION_ROWS_PER_CALL = 200;
const PRIOR_TOTAL_WINDOW_DAYS = 30;

/** Normalizes a release tag or registry version to a comparable key ("v1.2.0" -> "1.2.0"). */
export function normalizeVersionKey(raw: unknown): string | null {
  const value = String(raw ?? "").trim().replace(/^[vV](?=\d)/, "");
  return value.length > 0 && value.length <= 64 ? value : null;
}

export function utcDate(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function shiftUtcDate(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(ms)) throw new Error(`Invalid date: ${date}`);
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function cleanCount(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/** Keeps the last observation per version and drops malformed entries. */
function cleanTotals(totals: VersionTotal[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of totals) {
    const version = normalizeVersionKey(item.version);
    const downloads = cleanCount(item.downloads);
    if (version && downloads !== null && out.size < MAX_VERSION_ROWS_PER_CALL) {
      out.set(version, downloads);
    }
  }
  return out;
}

export interface RecordVersionCountsInput {
  projectId: string;
  source: DistributionSource;
  packageName: string;
  /** UTC day the totals were observed (YYYY-MM-DD). */
  asOfDate: string;
  /** Cumulative counts observed on asOfDate. */
  totals?: VersionTotal[];
  /** When true, downloads_day = today's total minus the most recent earlier total. */
  derivesDaily?: boolean;
  /** Per-day counts reported directly by the registry. */
  daily?: VersionDaily[];
  nowIso?: string;
}

/**
 * Upserts per-version counts. Re-running the same day updates the row in place (deterministic
 * primary key). Returns the number of rows written.
 */
export async function recordVersionCounts(client: Client, input: RecordVersionCountsInput): Promise<number> {
  if (!isDay(input.asOfDate)) throw new Error(`Invalid asOfDate: ${input.asOfDate}`);
  const packageName = input.packageName.trim();
  if (!packageName) return 0;
  const fetchedAt = input.nowIso ?? new Date().toISOString();

  const rows: Array<{ version: string; date: string; total: number | null; day: number | null }> = [];

  if (input.totals && input.totals.length > 0) {
    const totals = cleanTotals(input.totals);
    const priorTotals = input.derivesDaily ? await loadPriorTotals(client, input, [...totals.keys()]) : new Map<string, number>();
    for (const [version, total] of totals) {
      const prior = priorTotals.get(version);
      const day = prior === undefined ? null : Math.max(0, total - prior);
      rows.push({ version, date: input.asOfDate, total, day });
    }
  }

  for (const item of (input.daily ?? []).slice(0, MAX_VERSION_ROWS_PER_CALL * 100)) {
    const version = normalizeVersionKey(item.version);
    const downloads = cleanCount(item.downloads);
    if (!version || downloads === null || !isDay(item.date)) continue;
    rows.push({ version, date: item.date, total: null, day: downloads });
  }

  if (rows.length === 0) return 0;

  await client.batch(
    rows.map((row) => ({
      sql: `INSERT INTO package_version_snapshots
              (project_id, source, package_name, version, snapshot_date, downloads_total, downloads_day, fetched_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (project_id, source, package_name, version, snapshot_date) DO UPDATE SET
              downloads_total = COALESCE(excluded.downloads_total, package_version_snapshots.downloads_total),
              downloads_day = COALESCE(excluded.downloads_day, package_version_snapshots.downloads_day),
              fetched_at = excluded.fetched_at`,
      args: [input.projectId, input.source, packageName, row.version, row.date, row.total, row.day, fetchedAt],
    })),
    "write"
  );
  return rows.length;
}

/** Most recent cumulative total per version, observed before asOfDate within the window. */
async function loadPriorTotals(
  client: Client,
  input: RecordVersionCountsInput,
  versions: string[]
): Promise<Map<string, number>> {
  const wanted = new Set(versions);
  const result = await client.execute({
    sql: `SELECT version, downloads_total FROM package_version_snapshots
          WHERE project_id = ? AND source = ? AND package_name = ?
            AND snapshot_date < ? AND snapshot_date >= ? AND downloads_total IS NOT NULL
          ORDER BY snapshot_date DESC`,
    args: [
      input.projectId,
      input.source,
      input.packageName.trim(),
      input.asOfDate,
      shiftUtcDate(input.asOfDate, -PRIOR_TOTAL_WINDOW_DAYS),
    ],
  });
  const prior = new Map<string, number>();
  for (const row of result.rows) {
    const version = String(row.version);
    if (wanted.has(version) && !prior.has(version)) prior.set(version, Number(row.downloads_total));
  }
  return prior;
}
