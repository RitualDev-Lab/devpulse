import { PUBLIC_APP_URL } from "@/lib/config/app-url";

/**
 * Canonical App Origin & Safe Relative Redirect Helpers
 * Prevents Host/X-Forwarded-Host header poisoning, Origin spoofing, and open redirects.
 */

function parseHttpOrigin(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getCanonicalAppOrigin(): string {
  const configured =
    parseHttpOrigin(process.env.NEXT_PUBLIC_APP_URL) ||
    parseHttpOrigin(process.env.NEXT_PUBLIC_SITE_URL) ||
    parseHttpOrigin(PUBLIC_APP_URL);
  return configured || "http://localhost:3000";
}

export function getAllowedAppOrigins(): Set<string> {
  const allowed = new Set<string>();
  allowed.add(getCanonicalAppOrigin());

  const siteOrigin = parseHttpOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  if (siteOrigin) allowed.add(siteOrigin);

  const extra = process.env.ALLOWED_APP_ORIGINS;
  if (extra) {
    for (const entry of extra.split(",")) {
      const origin = parseHttpOrigin(entry);
      if (origin) allowed.add(origin);
    }
  }
  return allowed;
}

function isLocalDevOrigin(origin: string): boolean {
  if (process.env.NODE_ENV !== "development") return false;
  try {
    const u = new URL(origin);
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

function isOriginAllowed(candidateOrigin: string, allowed: Set<string>): boolean {
  return allowed.has(candidateOrigin) || isLocalDevOrigin(candidateOrigin);
}

/**
 * Resolves a safe public origin from an incoming request by validating
 * `x-forwarded-host`, `x-forwarded-proto`, and request URL origin strictly
 * against configured canonical app origins. Untrusted headers are ignored.
 */
export function resolveSafePublicOrigin(req: {
  headers: Pick<Headers, "get">;
  url?: string;
  nextUrl?: { origin?: string };
}): string {
  const canonical = getCanonicalAppOrigin();
  const allowed = getAllowedAppOrigins();

  const rawFwdHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || "";
  const rawFwdProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() || "";

  if (rawFwdHost) {
    // Reject host values with credentials, slashes, spaces, or control chars
    if (/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawFwdHost)) {
      const proto = rawFwdProto === "http" || rawFwdProto === "https" ? rawFwdProto : "https";
      const candidate = parseHttpOrigin(`${proto}://${rawFwdHost}`);
      if (candidate && isOriginAllowed(candidate, allowed)) {
        return candidate;
      }
    }
  }

  const reqOrigin =
    parseHttpOrigin(req.nextUrl?.origin) ||
    (req.url ? parseHttpOrigin(new URL(req.url).origin) : null);
  if (reqOrigin && isOriginAllowed(reqOrigin, allowed)) {
    return reqOrigin;
  }

  return canonical;
}

/**
 * Validates an `Origin` request header against configured canonical origins.
 * Falls back to the canonical app origin if missing or untrusted.
 */
export function resolveSafeRequestOriginHeader(originHeader: string | null | undefined): string {
  const canonical = getCanonicalAppOrigin();
  const allowed = getAllowedAppOrigins();
  const parsed = parseHttpOrigin(originHeader);
  if (parsed && isOriginAllowed(parsed, allowed)) {
    return parsed;
  }
  return canonical;
}

/**
 * Sanitizes a post-login or callback `next` / `redirect` parameter so it can ONLY
 * resolve to a relative path on the canonical app origin (never external URLs,
 * protocol-relative `//`, backslash `/\`, or `@` authority tricks).
 */
export function sanitizeRelativeRedirectPath(
  raw?: string | null,
  fallback = "/dashboard"
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  // Reject control chars, backslashes, or non-leading-slash paths
  if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) return fallback;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return fallback;
  }

  try {
    const decoded = decodeURIComponent(trimmed);
    if (decoded.startsWith("//") || decoded.startsWith("/\\") || decoded.includes("\\")) {
      return fallback;
    }
  } catch {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, "https://canonical.invalid");
    if (parsed.origin !== "https://canonical.invalid") return fallback;
    if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
