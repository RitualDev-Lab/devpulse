import type {
  CloudflareExecutionCtxLike,
  DevPulseCloudflareEnv,
  QueueBatchLike,
} from "@/lib/cloudflare/env";
import type { DevPulseIngestQueueMessage } from "@/lib/ingest/types";

export { DevPulseLiveRoom, DevPulseRateLimiter } from "./durable-objects";

const CF_CONTEXT_SYMBOL = Symbol.for("__cloudflare-context__");

function attachWorkerContext(
  env: DevPulseCloudflareEnv,
  ctx?: CloudflareExecutionCtxLike
): void {
  try {
    const desc = Object.getOwnPropertyDescriptor(globalThis, CF_CONTEXT_SYMBOL);
    if (!desc || desc.writable || typeof desc.set === "function") {
      (globalThis as Record<symbol, unknown>)[CF_CONTEXT_SYMBOL] = { env, ctx };
    }
  } catch {
    // OpenNext registers Symbol(__cloudflare-context__) as a read-only AsyncLocalStorage getter during fetch()
  }

  // Propagate string bindings/secrets so modules reading process.env in queue/cron handlers work identically to fetch().
  if (typeof process !== "undefined" && process.env) {
    for (const [key, value] of Object.entries(env)) {
      if (typeof value === "string" && value.length > 0) {
        process.env[key] = value;
      }
    }
  }
}

const PREFLIGHT_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Scope-OrgID, x-devpulse-key",
  "Access-Control-Max-Age": "86400",
};

const HOT_INGEST_PATHS = [
  "/api/v1/event",
  "/api/v1/ingest/otlp/traces",
  "/api/v1/ingest/unified",
  "/api/v1/loki/api/v1/push",
  "/api/v1/analytics",
];

function isHotIngestPath(pathname: string): boolean {
  return (
    HOT_INGEST_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
    (pathname.startsWith("/api/v1/sentry/") && pathname.endsWith("/envelope"))
  );
}

function isBadgePath(pathname: string): boolean {
  return pathname.startsWith("/api/badge/") || pathname.startsWith("/api/v1/badge/");
}

function getDefaultEdgeCache(): {
  match: (req: Request) => Promise<Response | undefined>;
  put: (req: Request, res: Response) => Promise<void>;
} | null {
  try {
    const cache = (globalThis as unknown as { caches?: { default?: unknown } })?.caches?.default as
      | { match?: (req: Request) => Promise<Response | undefined>; put?: (req: Request, res: Response) => Promise<void> }
      | undefined;
    if (cache && typeof cache.match === "function" && typeof cache.put === "function") {
      return cache as {
        match: (req: Request) => Promise<Response | undefined>;
        put: (req: Request, res: Response) => Promise<void>;
      };
    }
  } catch {
    // Outside Cloudflare Workers cache API
  }
  return null;
}

/**
 * Lightweight Worker pre-router executed before waking OpenNext's Next.js 16 bundle:
 *  1. Instant 0ms CORS preflight on telemetry ingest endpoints
 *  2. Edge PoP `CF_INGEST_RATE_LIMIT` flood shedding before DO/Turso hits
 *  3. Edge Cache API fast-hit lookup for public SVG badges (`/api/badge/*`, `/api/v1/badge/*`)
 */
export async function handleFastPathPreRouter(
  request: Request,
  env: DevPulseCloudflareEnv,
  ctx?: CloudflareExecutionCtxLike,
  fallbackFetch?: (req: Request, env: DevPulseCloudflareEnv, ctx?: CloudflareExecutionCtxLike) => Promise<Response>
): Promise<Response | null> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (request.method === "OPTIONS" && (isHotIngestPath(pathname) || pathname.startsWith("/api/v1/"))) {
    return new Response(null, { status: 204, headers: PREFLIGHT_CORS_HEADERS });
  }

  if (
    request.method === "POST" &&
    isHotIngestPath(pathname) &&
    env.CF_INGEST_RATE_LIMIT &&
    typeof env.CF_INGEST_RATE_LIMIT.limit === "function"
  ) {
    try {
      const clientIp = request.headers.get("cf-connecting-ip")?.trim() || "edge-anon";
      const { success } = await env.CF_INGEST_RATE_LIMIT.limit({ key: `pop:${clientIp}` });
      if (!success) {
        return new Response(
          JSON.stringify({
            error: "Edge PoP ingestion rate limit exceeded.",
            code: "EDGE_RATE_LIMIT_EXCEEDED",
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "10",
              ...PREFLIGHT_CORS_HEADERS,
            },
          }
        );
      }
    } catch {
      // Do not fail open/closed unexpectedly on binding transport glitch; downstream DO/Turso check runs next
    }
  }

  if (request.method === "GET" && isBadgePath(pathname)) {
    const edgeCache = getDefaultEdgeCache();
    if (edgeCache) {
      const cacheKeyReq = new Request(url.toString(), { method: "GET" });
      const cached = await edgeCache.match(cacheKeyReq).catch(() => undefined);
      if (cached) {
        return cached;
      }
      if (fallbackFetch) {
        const res = await fallbackFetch(request, env, ctx);
        if (res.status === 200 && res.headers.get("content-type")?.includes("image/svg+xml")) {
          const clone = res.clone();
          const cacheWrite = edgeCache.put(cacheKeyReq, clone).catch(() => {});
          if (ctx && typeof ctx.waitUntil === "function") {
            ctx.waitUntil(cacheWrite);
          } else {
            await cacheWrite;
          }
        }
        return res;
      }
    }
  }

  return null;
}

export async function handleScheduledCron(
  controller: { scheduledTime?: number; cron?: string },
  env: DevPulseCloudflareEnv,
  ctx: CloudflareExecutionCtxLike,
  openNextFetch: (req: Request, env: DevPulseCloudflareEnv, ctx: CloudflareExecutionCtxLike) => Promise<Response>
): Promise<void> {
  attachWorkerContext(env, ctx);

  const cronBaseUrl =
    (typeof env.NEXT_PUBLIC_APP_URL === "string" && env.NEXT_PUBLIC_APP_URL) ||
    (typeof process !== "undefined" && process.env?.NEXT_PUBLIC_APP_URL) ||
    "https://devpulse.internal";
  const normalizedBase = cronBaseUrl.replace(/\/+$/, "");
  const cronSecret =
    (typeof env.CRON_SECRET === "string" && env.CRON_SECRET) ||
    (typeof process !== "undefined" && process.env?.CRON_SECRET) ||
    "";

  const req = new Request(`${normalizedBase}/api/cron/sync`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": `Cloudflare-Workers-Cron/1.0 (${controller?.cron || "0 */6 * * *"})`,
      ...(cronSecret ? { Authorization: `Bearer ${cronSecret}` } : {}),
    },
  });

  const task = openNextFetch(req, env, ctx).then(async (res) => {
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error(`Cron sync returned HTTP ${res.status}:`, body.slice(0, 500));
    }
  });

  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(task);
  } else {
    await task;
  }
}

export async function handleIngestQueue(
  batch: QueueBatchLike<DevPulseIngestQueueMessage>,
  env: DevPulseCloudflareEnv,
  ctx: CloudflareExecutionCtxLike
): Promise<void> {
  attachWorkerContext(env, ctx);
  // Lazy import after attachWorkerContext so src/db/index.ts sees TURSO_DATABASE_URL & TURSO_AUTH_TOKEN from env.
  const { processDeadLetterQueueBatch, processIngestQueueBatch } = await import(
    "@/lib/ingest/processors"
  );
  if (typeof batch.queue === "string" && batch.queue.endsWith("-dlq")) {
    await processDeadLetterQueueBatch(batch.queue, batch.messages, env);
    return;
  }
  await processIngestQueueBatch(batch.messages, env);
}
