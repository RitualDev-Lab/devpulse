import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { encodeSafePathSegments, encodeSingleSegment } from "@/lib/security/outbound-url";
import { assertSafePublicHttpsUrl } from "@/lib/security/ssrf";

export interface GatewayTargetProjectFields {
  slug: string;
  npmPackage?: string | null;
  pypiPackage?: string | null;
  rustCrate?: string | null;
  goModule?: string | null;
  dockerImage?: string | null;
  githubRepo?: string | null;
}

const ALLOWED_GATEWAY_HOSTS: Readonly<Record<string, string>> = {
  npm: "www.npmjs.com",
  pypi: "pypi.org",
  crates: "crates.io",
  go: "pkg.go.dev",
  docker: "hub.docker.com",
  github: "github.com",
};

function verifyPinnedHttpsHost(candidateUrl: string, expectedHost: string): string | null {
  try {
    const normalized = assertSafePublicHttpsUrl(candidateUrl);
    const parsed = new URL(normalized);
    if (parsed.hostname.toLowerCase() !== expectedHost) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function encodeNpmPackagePath(rawName: string): string | null {
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.includes("\\") || trimmed.includes("?") || trimmed.includes("#")) {
    return null;
  }
  if (trimmed.startsWith("@")) {
    const parts = trimmed.split("/");
    if (parts.length !== 2) return null;
    const scope = encodeSingleSegment(parts[0].slice(1));
    const pkg = encodeSingleSegment(parts[1]);
    if (!scope || !pkg) return null;
    return `@${scope}/${pkg}`;
  }
  return encodeSingleSegment(trimmed);
}

/**
 * Resolves a validated HTTPS destination URL for `/api/v1/gateway/{slug}` using strict
 * path segment encoding and host-pinned `assertSafePublicHttpsUrl` verification.
 */
export function resolveSafeGatewayTargetUrl(
  project: GatewayTargetProjectFields,
  target: string,
  appBaseUrl: string = PUBLIC_APP_URL
): string {
  const normalizedTarget = target.trim().toLowerCase();
  const fallbackSlug = encodeSingleSegment(project.slug) || "demo";
  const fallbackUrl = `${appBaseUrl.replace(/\/$/, "")}/portal/${fallbackSlug}`;

  let candidate: string | null = null;

  switch (normalizedTarget) {
    case "npm": {
      if (project.npmPackage) {
        const pkgPath = encodeNpmPackagePath(project.npmPackage);
        if (pkgPath) {
          candidate = `https://www.npmjs.com/package/${pkgPath}`;
        }
      }
      break;
    }
    case "pypi": {
      if (project.pypiPackage) {
        const seg = encodeSingleSegment(project.pypiPackage);
        if (seg) {
          candidate = `https://pypi.org/project/${seg}/`;
        }
      }
      break;
    }
    case "crates": {
      if (project.rustCrate) {
        const seg = encodeSingleSegment(project.rustCrate);
        if (seg) {
          candidate = `https://crates.io/crates/${seg}`;
        }
      }
      break;
    }
    case "go": {
      if (project.goModule) {
        const encodedMod = encodeSafePathSegments(project.goModule, { strictChars: true });
        if (encodedMod) {
          candidate = `https://pkg.go.dev/${encodedMod}`;
        }
      }
      break;
    }
    case "docker": {
      if (project.dockerImage) {
        const rawImg = project.dockerImage.trim();
        if (/[?#\\]/.test(rawImg)) break;
        const atIdx = rawImg.indexOf("@");
        if (atIdx !== -1 && !/@sha256:[a-f0-9]{64}$/i.test(rawImg.slice(atIdx))) {
          break;
        }
        const withoutDigest = atIdx !== -1 ? rawImg.slice(0, atIdx) : rawImg;
        const colonIdx = withoutDigest.indexOf(":");
        if (colonIdx !== -1 && !/^[a-zA-Z0-9._-]+$/.test(withoutDigest.slice(colonIdx + 1))) {
          break;
        }
        const imagePath = colonIdx !== -1 ? withoutDigest.slice(0, colonIdx) : withoutDigest;
        const encodedImg = encodeSafePathSegments(imagePath, { strictChars: true });
        if (encodedImg) {
          const segments = encodedImg.split("/");
          if (segments.length === 1) {
            candidate = `https://hub.docker.com/_/${segments[0]}`;
          } else if (segments.length === 2) {
            candidate = `https://hub.docker.com/r/${segments[0]}/${segments[1]}`;
          }
        }
      }
      break;
    }
    case "github": {
      if (project.githubRepo) {
        const encodedRepo = encodeSafePathSegments(project.githubRepo, { strictChars: true });
        if (encodedRepo && encodedRepo.split("/").length === 2) {
          candidate = `https://github.com/${encodedRepo}`;
        }
      }
      break;
    }
  }

  const expectedHost = ALLOWED_GATEWAY_HOSTS[normalizedTarget];
  if (candidate && expectedHost) {
    const verified = verifyPinnedHttpsHost(candidate, expectedHost);
    if (verified) return verified;
  }

  return fallbackUrl;
}
