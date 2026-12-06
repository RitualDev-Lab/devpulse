/**
 * GitHub release asset download counts (Phase 5).
 *
 * Sums `download_count` across each release's uploaded assets. GitHub reports these counts
 * cumulatively per asset; auto-generated source archives are not assets and are not counted.
 */

import { encodeSingleSegment } from "@/lib/security/outbound-url";
import { fetchWithRetryAfter } from "@/lib/sync/concurrency";
import { normalizeVersionKey, type VersionTotal } from "@/lib/distribution/version-snapshots";

const SAFE_GH_SEG_RE = /^[a-zA-Z0-9._-]+$/;
export const MAX_GITHUB_RELEASES = 30;

/** Per-release asset download totals. Drafts and releases without an assets list are skipped. */
export function buildGitHubReleaseTotals(json: unknown): VersionTotal[] {
  if (!Array.isArray(json)) return [];
  const out: VersionTotal[] = [];
  for (const raw of json.slice(0, MAX_GITHUB_RELEASES)) {
    if (!raw || typeof raw !== "object") continue;
    const release = raw as { tag_name?: unknown; draft?: unknown; assets?: unknown };
    if (release.draft === true || !Array.isArray(release.assets)) continue;
    const version = normalizeVersionKey(release.tag_name);
    if (!version) continue;
    let downloads = 0;
    for (const asset of release.assets) {
      const count = Number((asset as { download_count?: unknown } | null)?.download_count);
      if (Number.isFinite(count) && count >= 0) downloads += Math.floor(count);
    }
    out.push({ version, downloads });
  }
  return out;
}

/** Returns null on any failure so a GitHub outage never blocks the snapshot refresh. */
export async function fetchGitHubReleaseTotals(
  repoFullName: string,
  userToken?: string
): Promise<VersionTotal[] | null> {
  try {
    const [rawOwner, rawRepo] = repoFullName.trim().split("/");
    if (!rawOwner || !rawRepo || !SAFE_GH_SEG_RE.test(rawOwner) || !SAFE_GH_SEG_RE.test(rawRepo)) {
      return null;
    }
    const owner = encodeSingleSegment(rawOwner);
    const repo = encodeSingleSegment(rawRepo);
    if (!owner || !repo) return null;

    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "DevPulse-RitualDev",
    };
    const token = userToken || process.env.GITHUB_TOKEN;
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetchWithRetryAfter(
      `https://api.github.com/repos/${owner}/${repo}/releases?per_page=${MAX_GITHUB_RELEASES}`,
      { headers, next: { revalidate: 1800 } }
    );
    if (!res.ok) return null;
    return buildGitHubReleaseTotals(await res.json());
  } catch {
    return null;
  }
}
