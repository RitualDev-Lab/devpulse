import { NextResponse, type NextRequest } from "next/server";
import { PRIMARY_PORTAL_DOMAIN } from "@/lib/domains/cloudflare-saas";
import { applySecurityHeaders, generateCspNonce } from "@/lib/security/headers";
import { devpulseMetrics, extractOrCreateRequestId, parseTraceparent, formatTraceparent } from "@/lib/telemetry/otel";

const MAIN_APP_HOSTS = new Set([
  PRIMARY_PORTAL_DOMAIN,
  `www.${PRIMARY_PORTAL_DOMAIN}`,
  `cname.${PRIMARY_PORTAL_DOMAIN}`,
  "devpulse.internal",
  "localhost",
  "127.0.0.1",
]);

function stripPort(hostHeader: string): string {
  return hostHeader.split(":")[0].trim().toLowerCase();
}

// Top-level segments the app serves. Anything else is bucketed as "other" so metric labels stay bounded.
const KNOWN_ROUTE_GROUPS = new Set([
  "/", "/api", "/dashboard", "/portal", "/report", "/pulse", "/auth", "/embed",
  "/trust", "/privacy", "/docs", "/accessibility", "/ossinsight-alternative",
]);

function routeGroup(pathname: string): string {
  const first = `/${pathname.split("/")[1] ?? ""}`;
  return KNOWN_ROUTE_GROUPS.has(first) ? first : "other";
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const requestId = extractOrCreateRequestId(request.headers);
  const nonce = generateCspNonce();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  const { traceId } = parseTraceparent(request.headers.get("traceparent"));
  const traceparent = formatTraceparent(
    traceId,
    requestId.replace(/[^0-9a-f]/g, "").padEnd(16, "0").slice(0, 16)
  );
  devpulseMetrics.inc("devpulse_proxy_requests_total", { route_group: routeGroup(pathname) });
  const attachCorrelation = (res: NextResponse) => {
    res.headers.set("X-Request-Id", requestId);
    res.headers.set("traceparent", traceparent);
    return applySecurityHeaders(res, pathname, nonce);
  };
  const rawHost = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  const host = stripPort(rawHost);

  // Consolidate legacy devpulse.rolenest.in domain onto canonical devpulse.ritualdev.in
  if (host === "devpulse.rolenest.in") {
    const targetUrl = new URL(`https://${PRIMARY_PORTAL_DOMAIN}${pathname}${search}`);
    const status = pathname.startsWith("/api/") ? 308 : 301;
    return NextResponse.redirect(targetUrl, status);
  }

  // Ad-blocker resilient first-party script alias (/pulse/s.js -> /tracker.js)
  if (pathname === "/pulse/s.js") {
    const scriptUrl = request.nextUrl.clone();
    scriptUrl.pathname = "/tracker.js";
    return NextResponse.rewrite(scriptUrl);
  }

  // Skip internal Next assets, APIs, auth callback, report pages, and direct portal routes
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname.startsWith("/.well-known/") ||
    pathname.startsWith("/pulse") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/portal") ||
    pathname.startsWith("/report") ||
    pathname.startsWith("/embed") ||
    pathname.startsWith("/trust") ||
    pathname.startsWith("/privacy") ||
    pathname === "/favicon.ico" ||
    /\.(svg|png|jpe?g|gif|webp|ico|css|js|map|txt|xml)$/i.test(pathname)
  ) {
    return attachCorrelation(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  if (!host || MAIN_APP_HOSTS.has(host) || host.endsWith(".pages.dev")) {
    // Handle Supabase OAuth code landing on Site URL root (/?code=...) by forwarding to /auth/callback
    if (pathname === "/" && request.nextUrl.searchParams.has("code")) {
      const callbackUrl = request.nextUrl.clone();
      callbackUrl.pathname = "/auth/callback";
      return NextResponse.redirect(callbackUrl);
    }
    return attachCorrelation(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  let hostKey: string | null = null;

  // 1. Free Subdomain Routing (*.<portal domain>)
  if (host.endsWith(`.${PRIMARY_PORTAL_DOMAIN}`)) {
    const sub = host.slice(0, -(PRIMARY_PORTAL_DOMAIN.length + 1));
    if (sub && sub !== "www" && sub !== "cname" && sub !== "api") {
      hostKey = sub;
    }
  } else if (host.endsWith(".localhost")) {
    // Local multi-tenant subdomain development (*.localhost:3000)
    const sub = host.slice(0, -".localhost".length);
    if (sub && sub !== "www") {
      hostKey = sub;
    }
  } else {
    // 2. Custom Domain Routing (Cloudflare for SaaS custom hostname)
    hostKey = host;
  }

  if (!hostKey) {
    return attachCorrelation(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  const rewriteUrl = request.nextUrl.clone();
  const subPath =
    pathname === "/changelog"
      ? "/changelog"
      : pathname === "/status"
      ? "/status"
      : "";
  rewriteUrl.pathname = `/portal/${encodeURIComponent(hostKey)}${subPath}`;
  if (search) {
    rewriteUrl.search = search;
  }

  requestHeaders.set("x-devpulse-portal-host", host);

  return attachCorrelation(
    NextResponse.rewrite(rewriteUrl, {
      request: { headers: requestHeaders },
    })
  );
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
