import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { normalizeVersionKey, type VersionDaily, type VersionTotal } from "@/lib/distribution/version-snapshots";
/**
 * Rust Crates.io Service
 * Interacts with public crates.io API (https://crates.io/api/v1/crates/{crate})
 * Fetches:
 * - Real-time downloads & 90-day velocity history
 * - Reverse dependencies (ecosystem adoption & dependency health)
 * - Version release metadata
 * Requires ZERO private tokens.
 */

export interface RustCrateStats {
  crateName: string;
  totalDownloads: number;
  recentDownloads: number; // 90-day download count
  maxVersion: string;
  reverseDependencies: number;
  dailyHistory: Array<{ date: string; downloads: number }>;
  categories: string[];
  description?: string;
  homepage?: string;
  repository?: string;
  documentation?: string;
  updatedAt?: string;
  /** Per-version totals and last-90-day daily counts (Phase 5). */
  versionDownloads?: CrateVersionDownloads;
}

export interface CrateVersionDownloads {
  totals: VersionTotal[];
  daily: VersionDaily[];
}

const MAX_DAILY_VERSIONS = 20;

/**
 * Maps crates.io `/versions` and `/downloads` responses to per-version counts. Daily rows are
 * limited to the most-downloaded versions to bound storage per refresh.
 */
export function buildCrateVersionDownloads(versionsJson: unknown, downloadsJson: unknown): CrateVersionDownloads {
  const idToNum = new Map<number, string>();
  const totals: VersionTotal[] = [];
  const versions = Array.isArray((versionsJson as { versions?: unknown })?.versions)
    ? ((versionsJson as { versions: unknown[] }).versions as Array<Record<string, unknown>>)
    : [];
  for (const v of versions) {
    const num = normalizeVersionKey(v.num);
    if (!num) continue;
    if (typeof v.id === "number") idToNum.set(v.id, num);
    const downloads = Number(v.downloads);
    if (Number.isFinite(downloads) && downloads >= 0) totals.push({ version: num, downloads });
  }

  const dailyByKey = new Map<string, VersionDaily>();
  const dailySum = new Map<string, number>();
  const downloadRows = Array.isArray((downloadsJson as { version_downloads?: unknown })?.version_downloads)
    ? ((downloadsJson as { version_downloads: unknown[] }).version_downloads as Array<Record<string, unknown>>)
    : [];
  for (const item of downloadRows) {
    const version = typeof item.version === "number" ? idToNum.get(item.version) : undefined;
    const downloads = Number(item.downloads);
    const date = typeof item.date === "string" ? item.date : "";
    if (!version || !Number.isFinite(downloads) || downloads < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const key = `${version}|${date}`;
    const existing = dailyByKey.get(key);
    if (existing) existing.downloads += downloads;
    else dailyByKey.set(key, { version, date, downloads });
    dailySum.set(version, (dailySum.get(version) || 0) + downloads);
  }

  const keepVersions = new Set(
    [...dailySum.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_DAILY_VERSIONS).map(([v]) => v)
  );
  const daily = [...dailyByKey.values()].filter((row) => keepVersions.has(row.version));
  return { totals, daily };
}

export async function fetchRustCrateStats(crateName: string): Promise<RustCrateStats | null> {
  try {
    const cleanName = encodeURIComponent(crateName.trim().toLowerCase());
    const headers = {
      "User-Agent": `DevPulse-HQ/1.0 (${PUBLIC_APP_URL})`,
      Accept: "application/json",
    };

    // Respect crates.io <=1 req/sec crawler policy via sequential/cached requests
    const crateRes = await fetch(`https://crates.io/api/v1/crates/${cleanName}`, {
      headers,
      next: { revalidate: 3600 },
    }).catch(() => null);
    if (!crateRes || !crateRes.ok) {
      return null;
    }

    const revRes = await fetch(`https://crates.io/api/v1/crates/${cleanName}/reverse_dependencies`, {
      headers,
      next: { revalidate: 7200 },
    }).catch(() => null);

    const dlRes = await fetch(`https://crates.io/api/v1/crates/${cleanName}/downloads`, {
      headers,
      next: { revalidate: 3600 },
    }).catch(() => null);

    const crateJson = await crateRes.json();
    const c = crateJson.crate;
    if (!c) return null;

    // Parse reverse dependencies
    let reverseDependencies = 0;
    if (revRes && revRes.ok) {
      try {
        const revJson = await revRes.json();
        reverseDependencies = revJson.meta?.total || (Array.isArray(revJson.dependencies) ? revJson.dependencies.length : 0);
      } catch {
        reverseDependencies = 0;
      }
    }

    // Parse download history (aggregate daily downloads from versions)
    const dailyMap: Record<string, number> = {};
    let downloadsJson: unknown = null;
    if (dlRes && dlRes.ok) {
      try {
        const dlJson = await dlRes.json();
        downloadsJson = dlJson;
        if (Array.isArray(dlJson.version_downloads)) {
          for (const item of dlJson.version_downloads) {
            if (item.date && item.downloads) {
              dailyMap[item.date] = (dailyMap[item.date] || 0) + item.downloads;
            }
          }
        }
      } catch {
        // ignore
      }
    }

    const versionsRes = await fetch(`https://crates.io/api/v1/crates/${cleanName}/versions`, {
      headers,
      next: { revalidate: 3600 },
    }).catch(() => null);
    let versionsJson: unknown = null;
    if (versionsRes && versionsRes.ok) {
      try {
        versionsJson = await versionsRes.json();
      } catch {
        versionsJson = null;
      }
    }

    const dailyHistory = Object.entries(dailyMap)
      .map(([date, downloads]) => ({ date, downloads }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30);

    return {
      crateName: c.name || crateName,
      totalDownloads: c.downloads || 0,
      recentDownloads: c.recent_downloads || 0,
      maxVersion: c.max_version || c.default_version || "0.1.0",
      reverseDependencies,
      dailyHistory,
      categories: Array.isArray(c.categories) ? c.categories : [],
      description: c.description || "",
      homepage: c.homepage || undefined,
      repository: c.repository || undefined,
      documentation: c.documentation || `https://docs.rs/${cleanName}`,
      updatedAt: c.updated_at || undefined,
      versionDownloads: buildCrateVersionDownloads(versionsJson, downloadsJson),
    };
  } catch (err) {
    console.warn("Failed to fetch crate stats for", crateName, err);
    return null;
  }
}
