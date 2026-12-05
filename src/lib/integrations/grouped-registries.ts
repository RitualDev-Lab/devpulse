import type { RegistryProviderId } from "./registry-adapter";
import { encodeSafePathSegments, resolveAllowedRegistryUrl } from "@/lib/security/outbound-url";
import { fetchWithRetryAfter } from "@/lib/sync/concurrency";

export type GroupedEcosystemId = Extract<
  RegistryProviderId,
  | "cocoapods"
  | "carthage"
  | "clojars"
  | "opam"
  | "bazel"
  | "gradle"
  | "ghcr"
  | "ecr"
  | "gar"
  | "quay"
  | "apt"
  | "rpm"
  | "aur"
  | "apk"
  | "winget"
  | "nix"
  | "huggingface"
  | "bioconductor"
>;

export interface GroupedRegistrySnapshot {
  provider: GroupedEcosystemId;
  identifier: string;
  latestVersion: string | null;
  metricLabel: string;
  metricValue: number | null;
  secondaryLabel?: string | null;
  secondaryValue?: string | null;
  url: string;
}

export interface GroupedSearchItem {
  id: string;
  name: string;
  version?: string | null;
  description?: string | null;
  statsLabel?: string | null;
  url: string;
}

const HEADERS = {
  Accept: "application/json",
  "User-Agent": "DevPulse-HQ/1.0 (+https://devpulse.ritualdev.in)",
};

async function fetchJson<T>(url: string, extraHeaders?: Record<string, string>): Promise<T | null> {
  try {
    const safeUrl = resolveAllowedRegistryUrl(url);
    if (!safeUrl) return null;
    const res = await fetchWithRetryAfter(safeUrl, {
      headers: extraHeaders ? { ...HEADERS, ...extraHeaders } : HEADERS,
      timeoutMs: 4500,
      maxRetries: 2,
      next: { revalidate: 1800 },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export const GROUPED_ECOSYSTEM_SET = new Set<GroupedEcosystemId>([
  "cocoapods",
  "carthage",
  "clojars",
  "opam",
  "bazel",
  "gradle",
  "ghcr",
  "ecr",
  "gar",
  "quay",
  "apt",
  "rpm",
  "aur",
  "apk",
  "winget",
  "nix",
  "huggingface",
  "bioconductor",
]);

export function isGroupedEcosystem(id: string): id is GroupedEcosystemId {
  return GROUPED_ECOSYSTEM_SET.has(id as GroupedEcosystemId);
}

/**
 * Unified snapshot fetcher for grouped Language/Build, OCI Container, OS Package, and ML/Science registries.
 */
export async function fetchGroupedRegistryStats(
  provider: GroupedEcosystemId,
  rawId: string,
  fallbackUrl?: string | null
): Promise<GroupedRegistrySnapshot | null> {
  const id = rawId.trim();
  if (!id) return null;

  switch (provider) {
    case "cocoapods": {
      const data = await fetchJson<{ versions?: Array<{ name?: string }> }>(
        `https://trunk.cocoapods.org/api/v1/pods/${encodeURIComponent(id)}`
      );
      const versions = Array.isArray(data?.versions) ? data.versions : [];
      return {
        provider,
        identifier: id,
        latestVersion: versions[0]?.name || null,
        metricLabel: "pod releases",
        metricValue: versions.length || null,
        url: fallbackUrl || `https://cocoapods.org/pods/${encodeURIComponent(id)}`,
      };
    }

    case "carthage": {
      const repo = id.replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "");
      const safeRepo = encodeSafePathSegments(repo, { strictChars: true });
      if (!safeRepo) return null;
      const rel = await fetchJson<{ tag_name?: string; assets?: Array<{ download_count?: number }> }>(
        `https://api.github.com/repos/${safeRepo}/releases/latest`
      );
      const downloads = Array.isArray(rel?.assets)
        ? rel.assets.reduce((s, a) => s + (a.download_count || 0), 0)
        : null;
      return {
        provider,
        identifier: repo,
        latestVersion: rel?.tag_name || null,
        metricLabel: downloads !== null ? "framework downloads" : "Carthage repo",
        metricValue: downloads,
        url: fallbackUrl || `https://github.com/${repo}/releases`,
      };
    }

    case "clojars": {
      const safeClojars = encodeSafePathSegments(id, { strictChars: true });
      if (!safeClojars) return null;
      const data = await fetchJson<{ latest_version?: string; downloads?: number; jar_name?: string }>(
        `https://clojars.org/api/artifacts/${safeClojars}`
      );
      return {
        provider,
        identifier: id,
        latestVersion: data?.latest_version || null,
        metricLabel: "downloads",
        metricValue: data?.downloads ?? null,
        url: fallbackUrl || `https://clojars.org/${id}`,
      };
    }

    case "opam": {
      const pkg = id.replace(/\.opam$/i, "");
      const data = await fetchJson<Array<{ name?: string }>>(
        `https://api.github.com/repos/ocaml/opam-repository/contents/packages/${encodeURIComponent(pkg)}`
      );
      const list = Array.isArray(data) ? data : [];
      const latest = list[list.length - 1]?.name?.replace(`${pkg}.`, "") || null;
      return {
        provider,
        identifier: pkg,
        latestVersion: latest,
        metricLabel: "opam versions",
        metricValue: list.length || null,
        url: fallbackUrl || `https://opam.ocaml.org/packages/${encodeURIComponent(pkg)}/`,
      };
    }

    case "bazel": {
      const data = await fetchJson<{ versions?: string[]; maintainers?: Array<{ name?: string }> }>(
        `https://bcr.bazel.build/modules/${encodeURIComponent(id)}/metadata.json`
      );
      const versions = Array.isArray(data?.versions) ? data.versions : [];
      return {
        provider,
        identifier: id,
        latestVersion: versions[versions.length - 1] || null,
        metricLabel: "BCR releases",
        metricValue: versions.length || null,
        url: fallbackUrl || `https://registry.bazel.build/modules/${encodeURIComponent(id)}`,
      };
    }

    case "gradle": {
      const data = await fetchJson<{ latestVersion?: string; versionCount?: number }>(
        `https://search.maven.org/solrsearch/select?q=id:${encodeURIComponent(`"${id}"`)}&rows=1&wt=json`
      ) as any;
      const doc = data?.response?.docs?.[0];
      return {
        provider,
        identifier: id,
        latestVersion: doc?.latestVersion || null,
        metricLabel: "releases",
        metricValue: doc?.versionCount ?? null,
        url: fallbackUrl || `https://plugins.gradle.org/search?term=${encodeURIComponent(id)}`,
      };
    }

    case "quay": {
      const repoPath = id.replace(/^quay\.io\//i, "");
      const safeQuay = encodeSafePathSegments(repoPath, { strictChars: true });
      if (!safeQuay) return null;
      const data = await fetchJson<{ tags?: Record<string, unknown>; star_count?: number }>(
        `https://quay.io/api/v1/repository/${safeQuay}`
      );
      const tags = data?.tags ? Object.keys(data.tags) : [];
      return {
        provider,
        identifier: repoPath,
        latestVersion: tags[0] || null,
        metricLabel: "OCI tags",
        metricValue: tags.length || null,
        secondaryLabel: data?.star_count !== undefined ? "stars" : null,
        secondaryValue: data?.star_count !== undefined ? String(data.star_count) : null,
        url: fallbackUrl || `https://quay.io/repository/${repoPath}`,
      };
    }

    case "ghcr":
    case "ecr":
    case "gar": {
      const clean = id.replace(/^(ghcr\.io|public\.ecr\.aws|[a-z0-9-]+-docker\.pkg\.dev)\//i, "");
      if (provider === "ghcr") {
        const ownerRepo = clean.split("/").slice(0, 2).join("/");
        const safeGhcr = encodeSafePathSegments(ownerRepo, { strictChars: true });
        if (!safeGhcr) return null;
        const repoData = await fetchJson<{ stargazers_count?: number; default_branch?: string }>(
          `https://api.github.com/repos/${safeGhcr}`
        );
        return {
          provider,
          identifier: clean,
          latestVersion: "latest",
          metricLabel: "OCI repo stars",
          metricValue: repoData?.stargazers_count ?? null,
          url: fallbackUrl || `https://ghcr.io/${clean}`,
        };
      }
      const safeOciPath = encodeSafePathSegments(clean, { strictChars: true });
      if (!safeOciPath) return null;
      const host =
        provider === "ecr" ? "https://public.ecr.aws" : `https://${id.split("/")[0]}`;
      const tagsRes = await fetchJson<{ tags?: string[] }>(`${host}/v2/${safeOciPath}/tags/list`);
      const tags = Array.isArray(tagsRes?.tags) ? tagsRes.tags : [];
      return {
        provider,
        identifier: clean,
        latestVersion: tags[tags.length - 1] || null,
        metricLabel: "OCI tags",
        metricValue: tags.length || null,
        url:
          fallbackUrl ||
          (provider === "ecr" ? `https://gallery.ecr.aws/${clean}` : `https://${id}`),
      };
    }

    case "apt": {
      const data = await fetchJson<{ versions?: Array<{ version?: string; suites?: string[] }> }>(
        `https://sources.debian.org/api/info/package/${encodeURIComponent(id)}/`
      );
      const vers = Array.isArray(data?.versions) ? data.versions : [];
      return {
        provider,
        identifier: id,
        latestVersion: vers[0]?.version || null,
        metricLabel: "Debian suites",
        metricValue: vers.length || null,
        secondaryLabel: "suite",
        secondaryValue: vers[0]?.suites?.[0] || null,
        url: fallbackUrl || `https://tracker.debian.org/pkg/${encodeURIComponent(id)}`,
      };
    }

    case "aur": {
      const data = await fetchJson<{
        results?: Array<{ Version?: string; NumVotes?: number; Popularity?: number }>;
      }>(`https://aur.archlinux.org/rpc/v5/info/${encodeURIComponent(id)}`);
      const hit = data?.results?.[0];
      return {
        provider,
        identifier: id,
        latestVersion: hit?.Version || null,
        metricLabel: "AUR votes",
        metricValue: hit?.NumVotes ?? null,
        secondaryLabel: hit?.Popularity !== undefined ? "popularity" : null,
        secondaryValue: hit?.Popularity !== undefined ? hit.Popularity.toFixed(2) : null,
        url: fallbackUrl || `https://aur.archlinux.org/packages/${encodeURIComponent(id)}`,
      };
    }

    case "rpm":
    case "apk":
    case "nix":
    case "winget": {
      const repoFilter =
        provider === "apk"
          ? "alpine_edge"
          : provider === "nix"
          ? "nix_unstable"
          : provider === "winget"
          ? "winget"
          : "fedora_rawhide";
      const entries = await fetchJson<Array<{ repo?: string; version?: string }>>(
        `https://repology.org/api/v1/project/${encodeURIComponent(id.toLowerCase())}`
      );
      const list = Array.isArray(entries) ? entries : [];
      const match = list.find((e) => e.repo === repoFilter) || list[0];
      return {
        provider,
        identifier: id,
        latestVersion: match?.version || null,
        metricLabel: "tracked distros",
        metricValue: list.length || null,
        url: fallbackUrl || `https://repology.org/project/${encodeURIComponent(id.toLowerCase())}/versions`,
      };
    }

    case "huggingface": {
      const safeHf = encodeSafePathSegments(id, { strictChars: true });
      if (!safeHf) return null;
      const model = await fetchJson<{ id?: string; downloads?: number; likes?: number }>(
        `https://huggingface.co/api/models/${safeHf}`
      );
      return {
        provider,
        identifier: model?.id || id,
        latestVersion: model?.likes !== undefined ? `${model.likes} likes` : "main",
        metricLabel: "30d downloads",
        metricValue: model?.downloads ?? null,
        url: fallbackUrl || `https://huggingface.co/${id}`,
      };
    }

    case "bioconductor": {
      const data = await fetchJson<Record<string, { Version?: string; Title?: string }>>(
        `https://bioconductor.org/packages/json/3.20/bioc/packages.json`
      );
      const pkg = data?.[id];
      return {
        provider,
        identifier: id,
        latestVersion: pkg?.Version || null,
        metricLabel: "Bioc 3.20",
        metricValue: pkg ? 1 : null,
        secondaryLabel: "summary",
        secondaryValue: pkg?.Title?.slice(0, 60) || null,
        url: fallbackUrl || `https://bioconductor.org/packages/${encodeURIComponent(id)}/`,
      };
    }
  }
}

export async function searchGroupedRegistries(
  provider: GroupedEcosystemId,
  rawQuery: string
): Promise<GroupedSearchItem[]> {
  const q = rawQuery.trim();
  if (q.length < 2) return [];

  if (provider === "huggingface") {
    const list = await fetchJson<Array<{ id?: string; downloads?: number; likes?: number }>>(
      `https://huggingface.co/api/models?search=${encodeURIComponent(q)}&limit=8`
    );
    return (Array.isArray(list) ? list : []).map((m) => ({
      id: m.id || q,
      name: m.id || q,
      description: "Hugging Face Model Hub",
      statsLabel: m.downloads ? `${m.downloads.toLocaleString()} downloads` : null,
      url: `https://huggingface.co/${m.id || q}`,
    }));
  }

  if (provider === "aur") {
    const data = await fetchJson<{
      results?: Array<{ Name: string; Version?: string; Description?: string; NumVotes?: number }>;
    }>(`https://aur.archlinux.org/rpc/v5/search/${encodeURIComponent(q)}?by=name-desc`);
    return (data?.results || []).slice(0, 8).map((r) => ({
      id: r.Name,
      name: r.Name,
      version: r.Version || null,
      description: r.Description || null,
      statsLabel: r.NumVotes ? `${r.NumVotes} votes` : "AUR",
      url: `https://aur.archlinux.org/packages/${encodeURIComponent(r.Name)}`,
    }));
  }

  if (provider === "clojars") {
    const data = await fetchJson<{
      results?: Array<{ group_name: string; jar_name: string; version?: string; description?: string; downloads?: number }>;
    }>(`https://clojars.org/search?q=${encodeURIComponent(q)}&format=json`);
    return (data?.results || []).slice(0, 8).map((r) => {
      const full = `${r.group_name}/${r.jar_name}`;
      return {
        id: full,
        name: full,
        version: r.version || null,
        description: r.description || null,
        statsLabel: r.downloads ? `${r.downloads.toLocaleString()} dl` : "Clojars",
        url: `https://clojars.org/${full}`,
      };
    });
  }

  const snap = await fetchGroupedRegistryStats(provider, q);
  if (snap) {
    return [
      {
        id: snap.identifier,
        name: snap.identifier,
        version: snap.latestVersion,
        description: `${provider.toUpperCase()} package`,
        statsLabel: snap.metricValue !== null ? `${snap.metricValue.toLocaleString()} ${snap.metricLabel}` : provider,
        url: snap.url,
      },
    ];
  }
  return [];
}
