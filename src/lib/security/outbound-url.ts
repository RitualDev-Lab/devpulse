import { trimCharEdges } from "@/lib/utils/strings";

/**
 * Outbound Public Registry URL Allowlist & Strict Path Segment Encoders.
 * Prevents SSRF and server-side URL path traversal across registry & Git API clients.
 */

export const ALLOWED_PUBLIC_REGISTRY_ORIGINS: Readonly<Record<string, string>> = {
  "api.github.com": "https://api.github.com",
  "raw.githubusercontent.com": "https://raw.githubusercontent.com",
  "api.bitbucket.org": "https://api.bitbucket.org",
  "gitlab.com": "https://gitlab.com",
  "codeberg.org": "https://codeberg.org",
  "registry.npmjs.org": "https://registry.npmjs.org",
  "api.npmjs.org": "https://api.npmjs.org",
  "pypi.org": "https://pypi.org",
  "pypistats.org": "https://pypistats.org",
  "crates.io": "https://crates.io",
  "hub.docker.com": "https://hub.docker.com",
  "registry.hub.docker.com": "https://registry.hub.docker.com",
  "open-vsx.org": "https://open-vsx.org",
  "registry.smithery.ai": "https://registry.smithery.ai",
  "glama.ai": "https://glama.ai",
  "mcp.ritualdev.in": "https://mcp.ritualdev.in",
  "registry.modelcontextprotocol.io": "https://registry.modelcontextprotocol.io",
  "proxy.golang.org": "https://proxy.golang.org",
  "trunk.cocoapods.org": "https://trunk.cocoapods.org",
  "clojars.org": "https://clojars.org",
  "bcr.bazel.build": "https://bcr.bazel.build",
  "search.maven.org": "https://search.maven.org",
  "quay.io": "https://quay.io",
  "public.ecr.aws": "https://public.ecr.aws",
  "sources.debian.org": "https://sources.debian.org",
  "aur.archlinux.org": "https://aur.archlinux.org",
  "repology.org": "https://repology.org",
  "huggingface.co": "https://huggingface.co",
  "bioconductor.org": "https://bioconductor.org",
  "packagist.org": "https://packagist.org",
  "pub.dev": "https://pub.dev",
  "rubygems.org": "https://rubygems.org",
  "hex.pm": "https://hex.pm",
  "api.jsr.io": "https://api.jsr.io",
  "crandb.r-pkg.org": "https://crandb.r-pkg.org",
  "azuresearch-usnc.nuget.org": "https://azuresearch-usnc.nuget.org",
  "api.nuget.org": "https://api.nuget.org",
  "formulae.brew.sh": "https://formulae.brew.sh",
  "swiftpackageindex.com": "https://swiftpackageindex.com",
  "hackage.haskell.org": "https://hackage.haskell.org",
  "fastapi.metacpan.org": "https://fastapi.metacpan.org",
  "luarocks.org": "https://luarocks.org",
  "juliahub.com": "https://juliahub.com",
  "us-docker.pkg.dev": "https://us-docker.pkg.dev",
  "us-central1-docker.pkg.dev": "https://us-central1-docker.pkg.dev",
  "us-east1-docker.pkg.dev": "https://us-east1-docker.pkg.dev",
  "us-west1-docker.pkg.dev": "https://us-west1-docker.pkg.dev",
  "europe-docker.pkg.dev": "https://europe-docker.pkg.dev",
  "europe-west1-docker.pkg.dev": "https://europe-west1-docker.pkg.dev",
  "asia-docker.pkg.dev": "https://asia-docker.pkg.dev",
  "asia-northeast1-docker.pkg.dev": "https://asia-northeast1-docker.pkg.dev",
};

const SLUG_SEGMENT_RE = /^[a-zA-Z0-9._~!-]+$/;

/**
 * Validates and encodes a single URL path segment, rejecting dot-segments and slashes.
 */
export function encodeSingleSegment(raw: string): string | null {
  const s = raw.trim();
  if (!s || s === "." || s === ".." || s.includes("/") || s.includes("\\")) {
    return null;
  }
  return encodeURIComponent(s);
}

/**
 * Validates and encodes a multi-segment repository/module path (e.g. `owner/repo`),
 * rejecting empty or traversal segments (`.` or `..`).
 */
export function encodeSafePathSegments(
  rawPath: string,
  options: { strictChars?: boolean } = {}
): string | null {
  const clean = trimCharEdges(rawPath.trim(), "/");
  if (!clean) return null;
  const parts = clean.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  const encoded: string[] = [];
  for (const part of parts) {
    if (part === "." || part === ".." || part.includes("\\")) return null;
    if (options.strictChars && !SLUG_SEGMENT_RE.test(part)) return null;
    encoded.push(encodeURIComponent(part));
  }
  return encoded.join("/");
}

/**
 * Resolves a public registry/API URL strictly against the fixed allowlist of HTTPS origins.
 */
export function resolveAllowedRegistryUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_PUBLIC_REGISTRY_ORIGINS, host)) {
      return null;
    }
    const literalOrigin = ALLOWED_PUBLIC_REGISTRY_ORIGINS[host];
    return `${literalOrigin}${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}
