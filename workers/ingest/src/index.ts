import type {
  CloudflareExecutionCtxLike,
  DevPulseCloudflareEnv,
} from "../../../src/lib/cloudflare/env";

const HOT_INGEST_PATHS = [
  "/api/v1/event",
  "/api/v1/ingest/otlp/traces",
  "/api/v1/ingest/unified",
  "/api/v1/loki/api/v1/push",
  "/api/v1/analytics",
];

const QUEUE_CLAIM_THRESHOLD_BYTES = 60 * 1024; // Offload payloads >60 KB to R2 before forwarding/enqueuing

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Scope-OrgID, x-devpulse-key, Idempotency-Key, traceparent",
  "Access-Control-Max-Age": "86400",
};

function isHotIngestPath(pathname: string): boolean {
  return (
    HOT_INGEST_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
    (pathname.startsWith("/api/v1/sentry/") && pathname.endsWith("/envelope"))
  );
}

function isBadgePath(pathname: string): boolean {
  return pathname.startsWith("/api/badge/") || pathname.startsWith("/api/v1/badge/");
}

function hasIngestCredential(request: Request, url: URL): boolean {
  if (request.headers.get("authorization")?.trim()) return true;
  if (request.headers.get("x-devpulse-key")?.trim()) return true;
  if (request.headers.get("x-sentry-auth")?.trim()) return true;
  if (url.searchParams.get("sentry_key")?.trim()) return true;
  return false;
}

export interface StandaloneIngestEnv extends DevPulseCloudflareEnv {
  DEVPULSE_WEB?: {
    fetch: (request: Request) => Promise<Response>;
  };
}

/**
 * Lightweight Cloudflare Edge Ingestion Worker (`devpulse-ingest`).
 * Keeps ingestion cold starts far below 500 KiB gzipped by isolating hot beacons,
 * PoP rate limiting, auth fail-fast, badge edge caching, and R2 claim-checks from OpenNext.
 */
const ingestWorker = {
  async fetch(
    request: Request,
    env: StandaloneIngestEnv,
    ctx: CloudflareExecutionCtxLike
  ): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "GET" && pathname === "/healthz") {
      return new Response(
        JSON.stringify({ status: "healthy", worker: "devpulse-ingest", ts: new Date().toISOString() }),
        { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }
      );
    }

    if (request.method === "OPTIONS" && (isHotIngestPath(pathname) || pathname.startsWith("/api/v1/"))) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (
      request.method === "POST" &&
      isHotIngestPath(pathname) &&
      env.CF_INGEST_RATE_LIMIT &&
      typeof env.CF_INGEST_RATE_LIMIT.limit === "function"
    ) {
      const clientIp = request.headers.get("cf-connecting-ip")?.trim() || "edge-anon";
      try {
        const { success } = await env.CF_INGEST_RATE_LIMIT.limit({ key: `ingest:${clientIp}` });
        if (!success) {
          return new Response(
            JSON.stringify({
              error: "Edge PoP ingestion rate limit exceeded.",
              code: "EDGE_RATE_LIMIT_EXCEEDED",
            }),
            {
              status: 429,
              headers: { "Content-Type": "application/json", "Retry-After": "10", ...CORS_HEADERS },
            }
          );
        }
      } catch {
        // Proceed cleanly to downstream verification if binding transport fails
      }
    }

    if (
      request.method === "POST" &&
      isHotIngestPath(pathname) &&
      pathname !== "/api/v1/analytics" &&
      !hasIngestCredential(request, url)
    ) {
      return new Response(
        JSON.stringify({ error: "Missing telemetry API key", code: "MISSING_API_KEY" }),
        { status: 401, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
      );
    }

    if (request.method === "GET" && isBadgePath(pathname)) {
      const cache = (globalThis as unknown as { caches?: { default?: Cache } })?.caches?.default;
      if (cache) {
        const cacheKey = new Request(url.toString(), { method: "GET" });
        const hit = await cache.match(cacheKey).catch(() => undefined);
        if (hit) return hit;
        if (env.DEVPULSE_WEB) {
          const webRes = await env.DEVPULSE_WEB.fetch(request);
          if (webRes.status === 200 && webRes.headers.get("content-type")?.includes("image/svg+xml")) {
            ctx.waitUntil?.(cache.put(cacheKey, webRes.clone()).catch(() => {}));
          }
          return webRes;
        }
      }
    }

    if (!env.DEVPULSE_WEB || typeof env.DEVPULSE_WEB.fetch !== "function") {
      return new Response(
        JSON.stringify({ error: "Upstream DEVPULSE_WEB service binding is unavailable" }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      );
    }

    const forwardHeaders = new Headers(request.headers);
    forwardHeaders.set("x-devpulse-from-ingest", "1");
    const idempotencyKey =
      forwardHeaders.get("idempotency-key")?.trim() ||
      forwardHeaders.get("x-devpulse-idempotency-key")?.trim() ||
      crypto.randomUUID();
    forwardHeaders.set("x-devpulse-idempotency-key", idempotencyKey);

    let forwardBody: BodyInit | null | undefined =
      request.method === "GET" || request.method === "HEAD" ? undefined : request.body;

    // Stage oversized (>60 KB) payloads to R2 claim-check at ingest edge when R2 binding is available
    const declaredLen = Number(request.headers.get("content-length") || 0);
    if (
      request.method === "POST" &&
      isHotIngestPath(pathname) &&
      env.DEVPULSE_R2 &&
      Number.isFinite(declaredLen) &&
      declaredLen > QUEUE_CLAIM_THRESHOLD_BYTES &&
      declaredLen <= 2 * 1024 * 1024 &&
      request.body
    ) {
      const buf = await request.arrayBuffer();
      const day = new Date().toISOString().slice(0, 10);
      const claimKey = `ingest-claim/${day}/${idempotencyKey}.bin`;
      await env.DEVPULSE_R2.put(claimKey, buf, {
        httpMetadata: {
          contentType: request.headers.get("content-type") || "application/octet-stream",
        },
      }).catch(() => {});
      forwardHeaders.set("x-devpulse-edge-claim-key", claimKey);
      forwardHeaders.set("x-devpulse-edge-claim-bytes", String(buf.byteLength));
      forwardBody = buf;
    }

    return env.DEVPULSE_WEB.fetch(
      new Request(request.url, {
        method: request.method,
        headers: forwardHeaders,
        body: forwardBody,
      })
    );
  },

  async scheduled(
    controller: { scheduledTime?: number; cron?: string },
    env: StandaloneIngestEnv,
    ctx: CloudflareExecutionCtxLike
  ): Promise<void> {
    if (!env.DEVPULSE_WEB || typeof env.DEVPULSE_WEB.fetch !== "function") return;
    const baseUrl = (env.NEXT_PUBLIC_APP_URL || "https://devpulse.ritualdev.in").replace(/\/+$/, "");
    const cronSecret = typeof env.CRON_SECRET === "string" ? env.CRON_SECRET : "";
    const req = new Request(`${baseUrl}/api/cron/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": `Cloudflare-Workers-Cron/1.0 (${controller?.cron || "0 */6 * * *"})`,
        ...(cronSecret ? { Authorization: `Bearer ${cronSecret}` } : {}),
      },
    });
    const run = env.DEVPULSE_WEB.fetch(req);
    if (ctx.waitUntil) ctx.waitUntil(run);
    else await run;
  },
};

export default ingestWorker;
