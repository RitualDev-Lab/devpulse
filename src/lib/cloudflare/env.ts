/**
 * Safe Cloudflare Workers Runtime Bindings & Context Accessor
 * Reads OpenNext's global Cloudflare context symbol (`__cloudflare-context__`)
 * and exposes typed accessors for R2, Queues, Analytics Engine, Durable Objects,
 * and native Rate Limiting. Returns `null` cleanly outside Cloudflare Workers
 * (local Node.js, Docker, or `tsx --test`).
 */

export interface R2ObjectBodyLike {
  text: () => Promise<string>;
  arrayBuffer: () => Promise<ArrayBuffer>;
  etag?: string;
}

export interface R2BucketLike {
  put: (
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream | null,
    options?: { httpMetadata?: { contentType?: string } }
  ) => Promise<{ etag?: string } | null>;
  get: (key: string) => Promise<R2ObjectBodyLike | null>;
  head: (key: string) => Promise<{ size?: number; etag?: string } | null>;
  delete: (keys: string | string[]) => Promise<void>;
}

export interface QueueSendOptions {
  contentType?: "json" | "text" | "bytes" | "v8";
  delaySeconds?: number;
}

export interface QueueLike<T = unknown> {
  send: (message: T, options?: QueueSendOptions) => Promise<void>;
  sendBatch?: (messages: Array<{ body: T; contentType?: "json" | "text" | "bytes" | "v8" }>) => Promise<void>;
}

export interface AnalyticsEngineDatasetLike {
  writeDataPoint: (event: {
    blobs?: Array<string | ArrayBuffer | null>;
    doubles?: Array<number | null>;
    indexes?: Array<string | ArrayBuffer | null>;
  }) => void;
}

export interface DurableObjectIdLike {
  toString: () => string;
}

export interface DurableObjectStubLike {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName: (name: string) => DurableObjectIdLike;
  get: (id: DurableObjectIdLike) => DurableObjectStubLike;
}

export interface RateLimitBindingLike {
  limit: (options: { key: string }) => Promise<{ success: boolean }>;
}

export interface QueueMessageLike<T = unknown> {
  id?: string;
  body: T;
  ack: () => void;
  retry: () => void;
}

export interface QueueBatchLike<T = unknown> {
  queue?: string;
  messages: Array<QueueMessageLike<T>>;
}

export interface DevPulseCloudflareEnv {
  ASSETS?: { fetch: (req: Request) => Promise<Response> };
  DEVPULSE_R2?: R2BucketLike;
  DEVPULSE_INGEST_QUEUE?: QueueLike;
  DEVPULSE_INGEST_DLQ?: QueueLike;
  DEVPULSE_INGEST?: { fetch: (req: Request) => Promise<Response> };
  DEVPULSE_AE?: AnalyticsEngineDatasetLike;
  DEVPULSE_LIVE_ROOM?: DurableObjectNamespaceLike;
  DEVPULSE_RATE_LIMITER?: DurableObjectNamespaceLike;
  CF_INGEST_RATE_LIMIT?: RateLimitBindingLike;
  CRON_SECRET?: string;
  NEXT_PUBLIC_APP_URL?: string;
  R2_BUCKET_NAME?: string;
  [key: string]: unknown;
}

export interface CloudflareExecutionCtxLike {
  waitUntil?: (promise: Promise<unknown>) => void;
  passThroughOnException?: () => void;
}

const CF_CONTEXT_SYMBOL = Symbol.for("__cloudflare-context__");

export function getCloudflareRuntimeContext(): {
  env: DevPulseCloudflareEnv;
  ctx?: CloudflareExecutionCtxLike;
} | null {
  try {
    const holder = (globalThis as Record<symbol, unknown>)[CF_CONTEXT_SYMBOL] as
      | { env?: DevPulseCloudflareEnv; ctx?: CloudflareExecutionCtxLike }
      | undefined;
    if (holder && holder.env && typeof holder.env === "object") {
      return { env: holder.env, ctx: holder.ctx };
    }
  } catch {
    // Not in Cloudflare Workers runtime
  }
  return null;
}

export function getCloudflareEnv(): DevPulseCloudflareEnv | null {
  return getCloudflareRuntimeContext()?.env ?? null;
}

/**
 * Schedules a non-blocking background promise on Cloudflare `ctx.waitUntil` when available.
 */
export function runWithWaitUntil(promise: Promise<unknown>): void {
  const ctx = getCloudflareRuntimeContext()?.ctx;
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(promise.catch(() => {}));
  } else {
    promise.catch(() => {});
  }
}

export interface AnalyticsEnginePointInput {
  projectId: string;
  kind: "crash" | "otlp_trace" | "loki_log" | "analytics";
  dimension1?: string;
  dimension2?: string;
  dimension3?: string;
  count?: number;
  metric1?: number;
  metric2?: number;
}

export const MAX_WAE_POINTS_PER_INVOCATION = 200; // Safe margin below Cloudflare's 250-point limit

/**
 * Pre-aggregates duplicate Analytics Engine points by dimension key and folds overflow
 * past `maxPoints` (<=250) so batched ingest calls never drop telemetry due to Cloudflare limits.
 */
export function aggregateAnalyticsEnginePoints(
  inputs: AnalyticsEnginePointInput[],
  maxPoints = MAX_WAE_POINTS_PER_INVOCATION
): AnalyticsEnginePointInput[] {
  const cap = Math.max(1, Math.min(240, maxPoints));
  const merged = new Map<string, AnalyticsEnginePointInput>();

  for (const item of inputs) {
    const dim1 = (item.dimension1 || "").slice(0, 128);
    const dim2 = (item.dimension2 || "").slice(0, 128);
    const dim3 = (item.dimension3 || "").slice(0, 128);
    const key = `${item.projectId.slice(0, 96)}\0${item.kind}\0${dim1}\0${dim2}\0${dim3}`;
    const c = Number.isFinite(item.count) ? Number(item.count) : 1;
    const m1 = Number.isFinite(item.metric1) ? Number(item.metric1) : 0;
    const m2 = Number.isFinite(item.metric2) ? Number(item.metric2) : 0;

    const existing = merged.get(key);
    if (existing) {
      existing.count = (existing.count || 0) + c;
      existing.metric1 = (existing.metric1 || 0) + m1;
      existing.metric2 = (existing.metric2 || 0) + m2;
    } else {
      merged.set(key, {
        projectId: item.projectId.slice(0, 96),
        kind: item.kind,
        dimension1: dim1,
        dimension2: dim2,
        dimension3: dim3,
        count: c,
        metric1: m1,
        metric2: m2,
      });
    }
  }

  const values = Array.from(merged.values());
  if (values.length <= cap) return values;

  values.sort((a, b) => (b.count || 0) - (a.count || 0));
  const foldOverflow = (sliceStart: number) => {
    const map = new Map<string, AnalyticsEnginePointInput>();
    for (const item of values.slice(sliceStart)) {
      const k = `${item.projectId}\0${item.kind}`;
      const existing = map.get(k);
      if (existing) {
        existing.count = (existing.count || 0) + (item.count || 0);
        existing.metric1 = (existing.metric1 || 0) + (item.metric1 || 0);
        existing.metric2 = (existing.metric2 || 0) + (item.metric2 || 0);
      } else {
        map.set(k, {
          projectId: item.projectId,
          kind: item.kind,
          dimension1: "overflow",
          dimension2: "aggregated",
          dimension3: "",
          count: item.count || 0,
          metric1: item.metric1 || 0,
          metric2: item.metric2 || 0,
        });
      }
    }
    return Array.from(map.values());
  };

  let keptCount = cap - 1;
  let overflowRows = foldOverflow(keptCount);
  while (keptCount > 0 && keptCount + overflowRows.length > cap) {
    keptCount = Math.max(0, cap - overflowRows.length);
    overflowRows = foldOverflow(keptCount);
  }

  if (keptCount + overflowRows.length <= cap) {
    return [...values.slice(0, keptCount), ...overflowRows];
  }

  // Fallback when unique (projectId, kind) overflow buckets themselves exceed `cap`
  const foldedAll = new Map<string, AnalyticsEnginePointInput>();
  for (const item of overflowRows) {
    const existing = foldedAll.get(item.projectId);
    if (existing) {
      existing.count = (existing.count || 0) + (item.count || 0);
      existing.metric1 = (existing.metric1 || 0) + (item.metric1 || 0);
      existing.metric2 = (existing.metric2 || 0) + (item.metric2 || 0);
    } else {
      foldedAll.set(item.projectId, { ...item });
    }
  }
  const byProj = Array.from(foldedAll.values());
  if (byProj.length <= cap) return byProj;
  const primary = byProj.slice(0, cap - 1);
  const globalOverflow = byProj.slice(cap - 1).reduce<AnalyticsEnginePointInput>(
    (acc, item) => ({
      ...acc,
      count: (acc.count || 0) + (item.count || 0),
      metric1: (acc.metric1 || 0) + (item.metric1 || 0),
      metric2: (acc.metric2 || 0) + (item.metric2 || 0),
    }),
    {
      projectId: "global",
      kind: byProj[0].kind,
      dimension1: "overflow",
      dimension2: "aggregated",
      dimension3: "",
      count: 0,
      metric1: 0,
      metric2: 0,
    }
  );
  return [...primary, globalOverflow];
}

/**
 * Writes a zero-latency telemetry point to Cloudflare Workers Analytics Engine (`DEVPULSE_AE`).
 * Schema convention:
 *  - indexes: [projectId]
 *  - blobs: [eventKind, sourceOrRuntime, statusOrLevel, routeOrCountry]
 *  - doubles: [count, payloadBytesOrDurationMs, impactOrStatusCode]
 */
export function writeAnalyticsEnginePoint(
  input: AnalyticsEnginePointInput,
  envOverride?: DevPulseCloudflareEnv | null
): boolean {
  const env = envOverride ?? getCloudflareEnv();
  const dataset = env?.DEVPULSE_AE;
  if (!dataset || typeof dataset.writeDataPoint !== "function") {
    return false;
  }
  try {
    dataset.writeDataPoint({
      indexes: [input.projectId.slice(0, 96)],
      blobs: [
        input.kind,
        (input.dimension1 || "").slice(0, 128),
        (input.dimension2 || "").slice(0, 128),
        (input.dimension3 || "").slice(0, 128),
      ],
      doubles: [
        Number.isFinite(input.count) ? Number(input.count) : 1,
        Number.isFinite(input.metric1) ? Number(input.metric1) : 0,
        Number.isFinite(input.metric2) ? Number(input.metric2) : 0,
      ],
    });
    return true;
  } catch {
    return false;
  }
}

export function writeAnalyticsEngineBatch(
  inputs: AnalyticsEnginePointInput[],
  envOverride?: DevPulseCloudflareEnv | null,
  maxPoints = MAX_WAE_POINTS_PER_INVOCATION
): number {
  const rolledUp = aggregateAnalyticsEnginePoints(inputs, maxPoints);
  let written = 0;
  for (const pt of rolledUp) {
    if (writeAnalyticsEnginePoint(pt, envOverride)) written++;
  }
  return written;
}

/**
 * Broadcasts a real-time crash or structured log payload to WebSocket clients connected
 * to the project's `DevPulseLiveRoom` Durable Object.
 */
export async function broadcastToLiveRoom(
  projectId: string,
  message: {
    type: "crash" | "log";
    channel: "crashes" | "logs";
    data: Record<string, unknown>;
  },
  envOverride?: DevPulseCloudflareEnv | null
): Promise<boolean> {
  const env = envOverride ?? getCloudflareEnv();
  const ns = env?.DEVPULSE_LIVE_ROOM;
  if (!ns) return false;
  try {
    const id = ns.idFromName(projectId);
    const stub = ns.get(id);
    const res = await stub.fetch("https://live-room.internal/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
    });
    return res.ok;
  } catch {
    return false;
  }
}
