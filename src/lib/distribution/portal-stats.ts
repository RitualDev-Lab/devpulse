import type { Client } from "@libsql/client";
import { shiftUtcDate, utcDate, type DistributionSource } from "./version-snapshots";

export const PORTAL_TOP_VERSIONS = 10;
const WINDOW_DAYS = 30;

export const PORTAL_DISTRIBUTION_CAVEATS = [
  "Counts are public registry totals. GitHub covers release assets from the latest 30 releases (source archives are not counted). crates.io and RubyGems cover every published version.",
  "Last 30 days sums the daily counts that were recorded. Days without a snapshot are not counted.",
];

export interface PortalVersionTotalRow {
  source: string;
  packageName: string;
  version: string;
  snapshotDate: string;
  downloadsTotal: number;
}

export interface PortalWindowRow {
  source: string;
  packageName: string;
  downloadsLast30: number | null;
}

export interface PortalDistributionSource {
  source: DistributionSource;
  packageName: string;
  totalDownloads: number;
  last30Days: number | null;
  versionCount: number;
  asOf: string;
  topVersions: Array<{ version: string; downloadsTotal: number }>;
}

export interface PortalDistribution {
  sources: PortalDistributionSource[];
  caveats: string[];
}

function isDistributionSource(raw: string): raw is DistributionSource {
  return raw === "github" || raw === "crates" || raw === "rubygems";
}

/**
 * Pure: turns the latest total per (source, package, version) and the 30-day daily sums into the
 * public portal section. Versions with no recorded total are excluded rather than counted as zero.
 */
export function buildPortalDistribution(input: {
  versions: PortalVersionTotalRow[];
  windows: PortalWindowRow[];
}): PortalDistribution {
  const windowByKey = new Map<string, number | null>();
  for (const w of input.windows) {
    windowByKey.set(`${w.source}\u0000${w.packageName}`, w.downloadsLast30);
  }

  const groups = new Map<string, { source: DistributionSource; packageName: string; versions: PortalVersionTotalRow[] }>();
  for (const row of input.versions) {
    if (!isDistributionSource(row.source)) continue;
    const key = `${row.source}\u0000${row.packageName}`;
    let group = groups.get(key);
    if (!group) {
      group = { source: row.source, packageName: row.packageName, versions: [] };
      groups.set(key, group);
    }
    group.versions.push(row);
  }

  const sources: PortalDistributionSource[] = [];
  for (const [key, group] of groups) {
    const sorted = [...group.versions].sort(
      (a, b) => b.downloadsTotal - a.downloadsTotal || (a.version < b.version ? 1 : a.version > b.version ? -1 : 0)
    );
    const totalDownloads = sorted.reduce((sum, v) => sum + v.downloadsTotal, 0);
    const asOf = sorted.reduce((max, v) => (v.snapshotDate > max ? v.snapshotDate : max), "");
    sources.push({
      source: group.source,
      packageName: group.packageName,
      totalDownloads,
      last30Days: windowByKey.get(key) ?? null,
      versionCount: sorted.length,
      asOf,
      topVersions: sorted
        .slice(0, PORTAL_TOP_VERSIONS)
        .map((v) => ({ version: v.version, downloadsTotal: v.downloadsTotal })),
    });
  }

  sources.sort((a, b) => b.totalDownloads - a.totalDownloads || a.packageName.localeCompare(b.packageName));
  return { sources, caveats: PORTAL_DISTRIBUTION_CAVEATS };
}

/**
 * Loads the public distribution section for one project. Read-only; returns null when the
 * snapshot table does not exist yet (the table is created by the refresh path, not by portal reads).
 */
export async function loadPortalDistribution(
  client: Client,
  projectId: string,
  now: number = Date.now()
): Promise<PortalDistribution | null> {
  const windowStart = shiftUtcDate(utcDate(new Date(now)), -(WINDOW_DAYS - 1));

  try {
    const [versionRes, windowRes] = await Promise.all([
      client.execute({
        sql: `SELECT s.source, s.package_name, s.version, s.snapshot_date, s.downloads_total
              FROM package_version_snapshots s
              JOIN (
                SELECT source, package_name, version, MAX(snapshot_date) AS d
                FROM package_version_snapshots
                WHERE project_id = ? AND downloads_total IS NOT NULL
                GROUP BY source, package_name, version
              ) m
                ON s.source = m.source AND s.package_name = m.package_name
               AND s.version = m.version AND s.snapshot_date = m.d
              WHERE s.project_id = ? AND s.downloads_total IS NOT NULL`,
        args: [projectId, projectId],
      }),
      client.execute({
        sql: `SELECT source, package_name, SUM(downloads_day) AS d, COUNT(downloads_day) AS n
              FROM package_version_snapshots
              WHERE project_id = ? AND snapshot_date >= ?
              GROUP BY source, package_name`,
        args: [projectId, windowStart],
      }),
    ]);

    const versions: PortalVersionTotalRow[] = versionRes.rows.map((r) => ({
      source: String(r.source),
      packageName: String(r.package_name),
      version: String(r.version),
      snapshotDate: String(r.snapshot_date),
      downloadsTotal: Number(r.downloads_total) || 0,
    }));
    const windows: PortalWindowRow[] = windowRes.rows.map((r) => ({
      source: String(r.source),
      packageName: String(r.package_name),
      downloadsLast30: Number(r.n) > 0 ? Number(r.d) || 0 : null,
    }));

    if (versions.length === 0) return { sources: [], caveats: PORTAL_DISTRIBUTION_CAVEATS };
    return buildPortalDistribution({ versions, windows });
  } catch (err) {
    if (err instanceof Error && /no such (table|column)/i.test(err.message)) return null;
    throw err;
  }
}
