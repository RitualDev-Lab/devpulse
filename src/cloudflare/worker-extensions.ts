import type {
  CloudflareExecutionCtxLike,
  DevPulseCloudflareEnv,
} from "@/lib/cloudflare/env";
import type { DevPulseIngestQueueMessage } from "@/lib/ingest/types";

export { DevPulseLiveRoom, DevPulseRateLimiter } from "./durable-objects";

const CF_CONTEXT_SYMBOL = Symbol.for("__cloudflare-context__");

function attachWorkerContext(
  env: DevPulseCloudflareEnv,
  ctx?: CloudflareExecutionCtxLike
): void {
  (globalThis as Record<symbol, unknown>)[CF_CONTEXT_SYMBOL] = { env, ctx };

  // Propagate string bindings/secrets so modules reading process.env in queue/cron handlers work identically to fetch().
  if (typeof process !== "undefined" && process.env) {
    for (const [key, value] of Object.entries(env)) {
      if (typeof value === "string" && value.length > 0) {
        process.env[key] = value;
      }
    }
  }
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
  batch: {
    queue?: string;
    messages: Array<{
      id?: string;
      body: DevPulseIngestQueueMessage;
      ack: () => void;
      retry: () => void;
    }>;
  },
  env: DevPulseCloudflareEnv,
  ctx: CloudflareExecutionCtxLike
): Promise<void> {
  attachWorkerContext(env, ctx);
  // Lazy import after attachWorkerContext so src/db/index.ts sees TURSO_DATABASE_URL & TURSO_AUTH_TOKEN from env.
  const { processIngestQueueBatch } = await import("@/lib/ingest/processors");
  await processIngestQueueBatch(batch.messages, env);
}
