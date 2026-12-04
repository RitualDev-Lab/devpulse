import type { NextResponse } from "next/server";

/**
 * Generates a cryptographic Base64 CSP nonce compatible with both Edge Workers and Node.js.
 */
export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * Builds an enforced Content-Security-Policy string scoped per pathname and optional nonce.
 */
export function buildContentSecurityPolicy(pathname: string, nonce?: string): string {
  const frameAncestors = pathname.startsWith("/embed/") ? "*" : "'none'";
  const scriptSrc = nonce
    ? `'self' 'nonce-${nonce}' https://challenges.cloudflare.com`
    : `'self' https://challenges.cloudflare.com`;

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "connect-src 'self' https: wss:",
    "frame-src https://challenges.cloudflare.com",
    `frame-ancestors ${frameAncestors}`,
    "object-src 'none'",
    "base-uri 'self'",
  ].join("; ");
}

/**
 * OWASP 2026 HTTP Security Header Baseline helper.
 * Applied uniformly in Edge Proxy/Middleware across app, dashboard, and API routes.
 */
export function applySecurityHeaders(
  response: NextResponse,
  pathname: string,
  nonce?: string
): NextResponse {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), interest-cohort=()"
  );
  response.headers.set("X-XSS-Protection", "0");
  response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

  response.headers.set("Content-Security-Policy", buildContentSecurityPolicy(pathname, nonce));
  response.headers.delete("Content-Security-Policy-Report-Only");

  // Enforce no-store cache policy on authenticated APIs, auth routes, and dashboard HTML
  if (
    (pathname.startsWith("/api/v1/") ||
      pathname.startsWith("/api/auth/") ||
      pathname.startsWith("/api/scim/") ||
      pathname.startsWith("/dashboard")) &&
    !pathname.startsWith("/api/badge/")
  ) {
    response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  }

  return response;
}
