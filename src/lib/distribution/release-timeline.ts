import type { Client } from "@libsql/client";
import { toSqliteTimestamp } from "../revenue/attribution";
import { parseUtcMs } from "../revenue/release-card";
import { normalizeVersionKey, shiftUtcDate, utcDate, type DistributionSource } from "./version-snapshots";

const DAY_MS = 86_400_000;
export const MAX_TIMELINE_DAYS = 90;

export const TIMELINE_CAVEATS = [
  "Download counts are public registry totals. GitHub counts release assets only (not source archives). crates.io and RubyGems count per version.",
  "A null download day means no snapshot ran that day, not zero downloads. Share is this version's share of the day's downloads across all tracked versions.",
  "Crashes are error events tagged with this version. Sessions are a lifetime total per release, so the crash-free rate is lifetime, not per day.",
];

export interface TimelineVersionRow {
  source: string;
  packageName: string;
  version: string;
  date: string;
  total: number | null;
  day: number | null;
}

export interface TimelineDownloadDay {
  date: string;
  downloads: number | null;
  share: number | null;
}

export interface TimelineDownloadSource {
  source: DistributionSource;
  packageName: string;
  total: number | null;
  daily: TimelineDownloadDay[];
}

export interface TimelineCrashDay {
  date: string;
  count: number;
}

export interface ReleaseTimeline {
  projectId: string;
  version: string;
  releasedAt: string;
  windowDays: number;
  startDate: string;
  endDate: string;
  downloads: TimelineDownloadSource[];
  crashes: { newIssues: number; windowTotal: number; lifetimeTotal: number; daily: TimelineCrashDay[] };
  crashFree: { lifetimeSessions: number; lifetimeCrashes: number; rate: number | null };
  caveats: readonly string[];
}

export interface BuildReleaseTimelineInput {
  projectId: string;
  version: string;
  releasedAt: string;
  windowDays: number;
  startDate: string;
  endDate: string;
  rows: TimelineVersionRow[];
  crashesByDay: Array<{ date: string; count: number }>;
  newIssues: number;
  lifetimeCrashes: number;
  lifetimeSessions: number;
}

function listDates(startDate: string, endDate: string): string[] {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const dates: string[] = [];
  for (let ms = start; ms <= end; ms += DAY_MS) dates.push(new Date(ms).toISOString().slice(0, 10));
  return dates;
}

/** Combines snapshot rows, daily crashes, and lifetime sessions into one release timeline. Pure. */
export function buildReleaseTimeline(input: BuildReleaseTimelineInput): ReleaseTimeline {
  const dates = listDates(input.startDate, input.endDate);

  const groups = new Map<string, TimelineVersionRow[]>();
  for (const row of input.rows) {
    const key = `${row.source}\u0000${row.packageName}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(row);
    else groups.set(key, [row]);
  }

  const downloads: TimelineDownloadSource[] = [];
  for (const [key, rows] of groups) {
    const target = rows.filter((row) => row.version === input.version);
    if (target.length === 0) continue;

    const [source, packageName] = key.split("\u0000");
    const dayTotals = new Map<string, number>();
    for (const row of rows) {
      if (row.day !== null) dayTotals.set(row.date, (dayTotals.get(row.date) ?? 0) + row.day);
    }
    const targetByDate = new Map(target.map((row) => [row.date, row]));
    const latest = target
      .filter((row) => row.total !== null)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))[0];

    downloads.push({
      source: source as DistributionSource,
      packageName,
      total: latest?.total ?? null,
      daily: dates.map((date) => {
        const value = targetByDate.get(date)?.day ?? null;
        const dayTotal = dayTotals.get(date) ?? 0;
        const share = value !== null && dayTotal > 0 ? Number((value / dayTotal).toFixed(4)) : null;
        return { date, downloads: value, share };
      }),
    });
  }

  const crashesByDate = new Map(input.crashesByDay.map((item) => [item.date, item.count]));
  const crashDaily = dates.map((date) => ({ date, count: crashesByDate.get(date) ?? 0 }));
  const windowTotal = crashDaily.reduce((sum, item) => sum + item.count, 0);

  const sessions = Math.max(input.lifetimeSessions, input.lifetimeCrashes);
  const rate =
    sessions > 0
      ? Number((Math.max(0, (sessions - input.lifetimeCrashes) / sessions) * 100).toFixed(2))
      : null;

  return {
    projectId: input.projectId,
    version: input.version,
    releasedAt: input.releasedAt,
    windowDays: input.windowDays,
    startDate: input.startDate,
    endDate: input.endDate,
    downloads,
    crashes: {
      newIssues: input.newIssues,
      windowTotal,
      lifetimeTotal: input.lifetimeCrashes,
      daily: crashDaily,
    },
    crashFree: { lifetimeSessions: input.lifetimeSessions, lifetimeCrashes: input.lifetimeCrashes, rate },
    caveats: TIMELINE_CAVEATS,
  };
}

/** Earliest release time for the version, from project_releases, else the first issue seen on it. */
async function resolveReleasedAtMs(client: Client, projectId: string, variants: string[]): Promise<number | null> {
  const [a, b] = variants;
  const release = await client.execute({
    sql: `SELECT MIN(released_at) AS t FROM project_releases WHERE project_id = ? AND version IN (?, ?)`,
    args: [projectId, a, b],
  });
  const fromRelease = release.rows[0]?.t;
  if (fromRelease) {
    const ms = parseUtcMs(String(fromRelease));
    if (Number.isFinite(ms)) return ms;
  }
  const issue = await client.execute({
    sql: `SELECT MIN(first_seen_at) AS t FROM crash_issues WHERE project_id = ? AND first_release IN (?, ?)`,
    args: [projectId, a, b],
  });
  const fromIssue = issue.rows[0]?.t;
  if (!fromIssue) return null;
  const ms = parseUtcMs(String(fromIssue));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Loads the timeline for one release: downloads from package_version_snapshots, daily crashes from
 * error_events, lifetime sessions from project_releases. Returns null when the release is unknown.
 * `windowDays` counts from the release day; the window ends today if that comes first.
 */
export async function loadReleaseTimeline(
  client: Client,
  projectId: string,
  rawVersion: string,
  windowDays: number,
  now: number = Date.now()
): Promise<ReleaseTimeline | null> {
  const version = normalizeVersionKey(rawVersion);
  if (!version) return null;
  const variants = [version, `v${version}`];
  const [a, b] = variants;

  const releasedAtMs = await resolveReleasedAtMs(client, projectId, variants);
  if (releasedAtMs === null) return null;

  const startDate = utcDate(new Date(releasedAtMs));
  const today = utcDate(new Date(now));
  const windowEnd = shiftUtcDate(startDate, windowDays);
  const endDate = windowEnd < today ? windowEnd : today < startDate ? startDate : today;

  const [rowsRes, crashRes, lifetimeCrashRes, sessionsRes, issuesRes] = await Promise.all([
    client.execute({
      sql: `SELECT source, package_name, version, snapshot_date, downloads_total, downloads_day
            FROM package_version_snapshots
            WHERE project_id = ? AND snapshot_date >= ? AND snapshot_date <= ?
            ORDER BY source, package_name, snapshot_date`,
      args: [projectId, startDate, endDate],
    }),
    client.execute({
      sql: `SELECT substr(created_at, 1, 10) AS d, COUNT(*) AS n FROM error_events
            WHERE project_id = ? AND version IN (?, ?) AND created_at >= ? AND created_at < ?
            GROUP BY d`,
      args: [
        projectId,
        a,
        b,
        toSqliteTimestamp(Date.parse(`${startDate}T00:00:00Z`)),
        toSqliteTimestamp(Date.parse(`${endDate}T00:00:00Z`) + DAY_MS),
      ],
    }),
    client.execute({
      sql: `SELECT COUNT(*) AS n FROM error_events WHERE project_id = ? AND version IN (?, ?)`,
      args: [projectId, a, b],
    }),
    client.execute({
      sql: `SELECT COALESCE(SUM(total_sessions), 0) AS s FROM project_releases WHERE project_id = ? AND version IN (?, ?)`,
      args: [projectId, a, b],
    }),
    client.execute({
      sql: `SELECT COUNT(*) AS n FROM crash_issues WHERE project_id = ? AND first_release IN (?, ?)`,
      args: [projectId, a, b],
    }),
  ]);

  return buildReleaseTimeline({
    projectId,
    version,
    releasedAt: new Date(releasedAtMs).toISOString(),
    windowDays,
    startDate,
    endDate,
    rows: rowsRes.rows.map((row) => ({
      source: String(row.source),
      packageName: String(row.package_name),
      version: String(row.version),
      date: String(row.snapshot_date),
      total: row.downloads_total === null ? null : Number(row.downloads_total),
      day: row.downloads_day === null ? null : Number(row.downloads_day),
    })),
    crashesByDay: crashRes.rows.map((row) => ({ date: String(row.d), count: Number(row.n) })),
    newIssues: Number(issuesRes.rows[0]?.n ?? 0),
    lifetimeCrashes: Number(lifetimeCrashRes.rows[0]?.n ?? 0),
    lifetimeSessions: Number(sessionsRes.rows[0]?.s ?? 0),
  });
}
