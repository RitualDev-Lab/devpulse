import { client } from "@/db";
import { getCloudflareEnv } from "@/lib/cloudflare/env";
import { buildRateLimitHeaders, type RateLimitResult } from "./rate-limit-headers";

export { buildRateLimitHeaders, type RateLimitResult };

export async function pruneExpiredRateLimits(): Promise<number> {
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const res = await client.execute({
      sql: `DELETE FROM rate_limit_counters WHERE expires_at <= ?`,
      args: [nowSec],
    });
    return Number(res.rowsAffected || 0);
  } catch {
    return 0;
  }
}

const DEFAULT_DO_RATE_LIMIT_SHARDS = 8;

const SHARDED_HOT_KEY_PREFIXES = [
  "event:",
  "loki:",
  "otlp:",
  "analytics:",
  "sentry_env:",
  "unified:",
];

function fnv1aHash32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Computes a sharded Durable Object key and per-shard limit to avoid single-DO 1,000 RPS contention
 * on high-throughput ingest buckets, while keeping `shards: 1` for strict global quotas.
 */
export function resolveShardedRateLimitKey(opts: {
  key: string;
  limit: number;
  shards?: number;
  shardSeed?: string;
}): {
  shardKey: string;
  shardLimit: number;
  shardCount: number;
  shardIndex: number;
} {
  const autoShards = SHARDED_HOT_KEY_PREFIXES.some((p) => opts.key.startsWith(p))
    ? DEFAULT_DO_RATE_LIMIT_SHARDS
    : 1;
  const shardCount = Math.max(1, Math.min(64, Math.floor(opts.shards ?? autoShards)));
  if (shardCount === 1) {
    return {
      shardKey: opts.key,
      shardLimit: Math.max(1, opts.limit),
      shardCount: 1,
      shardIndex: 0,
    };
  }

  let shardIndex: number;
  if (opts.shardSeed && opts.shardSeed.trim()) {
    shardIndex = fnv1aHash32(`${opts.key}:${opts.shardSeed.trim()}`) % shardCount;
  } else if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    shardIndex = buf[0] % shardCount;
  } else {
    shardIndex = 0;
  }

  return {
    shardKey: `${opts.key}#s${shardIndex}`,
    shardLimit: Math.max(1, Math.ceil(opts.limit / shardCount)),
    shardCount,
    shardIndex,
  };
}

/**
 * Fixed-window rate limiter.
 * Priority on Cloudflare Workers:
 *   1. Native Cloudflare Rate Limiting binding (`CF_INGEST_RATE_LIMIT`) when bound (zero latency).
 *   2. Sharded `DEVPULSE_RATE_LIMITER` Durable Object counters (eliminates single-DO 1,000 RPS bottleneck).
 *   3. Turso `rate_limit_counters` SQL fallback for Node/Docker/local dev (fail-closed).
 */
export async function checkRateLimit(opts: {
  key: string;
  limit: number;
  windowSeconds: number;
  shards?: number;
  shardSeed?: string;
}): Promise<RateLimitResult> {
  const nowSec = Math.floor(Date.now() / 1000);
  const windowBucket = Math.floor(nowSec / opts.windowSeconds);
  const resetAtEpoch = (windowBucket + 1) * opts.windowSeconds;
  const bucketKey = `${opts.key}:${windowBucket}`;

  const cfEnv = getCloudflareEnv();

  // 1. Optional native Cloudflare Rate Limiting binding (global edge PoP limit)
  if (cfEnv?.CF_INGEST_RATE_LIMIT && typeof cfEnv.CF_INGEST_RATE_LIMIT.limit === "function") {
    try {
      const { success } = await cfEnv.CF_INGEST_RATE_LIMIT.limit({ key: opts.key });
      if (!success) {
        return {
          allowed: false,
          limit: opts.limit,
          remaining: 0,
          resetAtEpoch,
          retryAfterSeconds: Math.max(1, resetAtEpoch - nowSec),
        };
      }
    } catch {
      // Fall through to Durable Object or Turso
    }
  }

  // 2. Sharded Durable Object atomic window counter (eliminates Turso writes & 1k RPS DO cap)
  if (cfEnv?.DEVPULSE_RATE_LIMITER) {
    try {
      const sharded = resolveShardedRateLimitKey(opts);
      const id = cfEnv.DEVPULSE_RATE_LIMITER.idFromName(sharded.shardKey);
      const stub = cfEnv.DEVPULSE_RATE_LIMITER.get(id);
      const doRes = await stub.fetch("https://rate-limiter.internal/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: sharded.shardKey,
          limit: sharded.shardLimit,
          windowSeconds: opts.windowSeconds,
        }),
      });
      if (doRes.ok) {
        const data = (await doRes.json()) as RateLimitResult;
        return {
          ...data,
          limit: opts.limit,
          remaining: data.remaining * sharded.shardCount,
        };
      }
    } catch (err) {
      // Fail closed if DO limiter errors unexpectedly
      console.error("Durable Object rate limiter error:", err);
      return {
        allowed: false,
        limit: opts.limit,
        remaining: 0,
        resetAtEpoch,
        retryAfterSeconds: opts.windowSeconds,
      };
    }
  }

  // Opportunistic inline cleanup (~3% of checks) to keep table bounded between cron runs
  if (Math.random() < 0.03) {
    client
      .execute({
        sql: `DELETE FROM rate_limit_counters WHERE expires_at <= ?`,
        args: [nowSec - 60],
      })
      .catch(() => {});
  }

  try {
    const res = await client.execute({
      sql: `
        INSERT INTO rate_limit_counters (bucket_key, count, expires_at)
        VALUES (?, 1, ?)
        ON CONFLICT(bucket_key) DO UPDATE SET
          count = CASE
            WHEN rate_limit_counters.expires_at <= ? THEN 1
            ELSE rate_limit_counters.count + 1
          END,
          expires_at = CASE
            WHEN rate_limit_counters.expires_at <= ? THEN ?
            ELSE rate_limit_counters.expires_at
          END
        RETURNING count, expires_at;
      `,
      args: [bucketKey, resetAtEpoch, nowSec, nowSec, resetAtEpoch],
    });

    const row = res.rows[0] as unknown as { count?: number; expires_at?: number } | undefined;
    const count = Number(row?.count || 1);
    const expiresAt = Number(row?.expires_at || resetAtEpoch);
    const remaining = Math.max(0, opts.limit - count);

    return {
      allowed: count <= opts.limit,
      limit: opts.limit,
      remaining,
      resetAtEpoch: expiresAt,
      retryAfterSeconds: Math.max(1, expiresAt - nowSec),
    };
  } catch (err) {
    // Fail closed: if the counter store is unavailable we cannot prove the caller is under the limit.
    console.error("Rate limiter storage error:", err);
    return {
      allowed: false,
      limit: opts.limit,
      remaining: 0,
      resetAtEpoch,
      retryAfterSeconds: opts.windowSeconds,
    };
  }
}

export function getClientIp(headers: Headers): string {
  const cfIp = headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim();
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "unknown";
}

/**
 * Shared per-caller limiter for public, unauthenticated routes (gateway, ping, badge).
 * Keys on the client IP, optionally narrowed by a resource key so one busy resource cannot starve others.
 */
export async function checkPublicRouteRateLimit(
  headers: Headers,
  opts: { scope: string; limit: number; windowSeconds: number; resource?: string }
): Promise<RateLimitResult> {
  const ip = getClientIp(headers);
  const resource = opts.resource?.trim();
  return checkRateLimit({
    key: `${opts.scope}:${ip}${resource ? `:${resource}` : ""}`,
    limit: opts.limit,
    windowSeconds: opts.windowSeconds,
    shards: 4,
    shardSeed: ip,
  });
}

/**
 * Verifies a Cloudflare Turnstile token via challenges.cloudflare.com/turnstile/v0/siteverify.
 */
export async function verifyTurnstileToken(
  token: string | null | undefined,
  remoteIp?: string | null,
  options?: { requireRemoteIp?: boolean }
): Promise<{ ok: boolean; error?: string }> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    // Fail closed: a protected endpoint must not run unverified because a secret is missing.
    console.error("TURNSTILE_SECRET_KEY is not set; refusing unverified request.");
    return { ok: false, error: "Human verification is not configured on this server." };
  }

  if (!token || typeof token !== "string" || !token.trim()) {
    return {
      ok: false,
      error: "Please complete the Cloudflare Turnstile human verification check.",
    };
  }

  const normalizedIp = typeof remoteIp === "string" ? remoteIp.trim() : "";
  const hasValidIp = Boolean(normalizedIp && normalizedIp !== "unknown" && normalizedIp !== "0.0.0.0");
  if (options?.requireRemoteIp && !hasValidIp) {
    return {
      ok: false,
      error: "Client IP binding is required for Turnstile verification.",
    };
  }

  try {
    const formData = new URLSearchParams({
      secret,
      response: token.trim(),
    });
    if (hasValidIp) {
      formData.set("remoteip", normalizedIp);
    }

    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formData.toString(),
    });

    const data = (await res.json()) as {
      success?: boolean;
      "error-codes"?: string[];
    };

    if (!data.success) {
      return {
        ok: false,
        error: `Turnstile verification failed (${(data["error-codes"] || ["invalid-input-response"]).join(", ")}).`,
      };
    }

    return { ok: true };
  } catch (err) {
    console.error("Turnstile siteverify request failed:", err);
    return { ok: false, error: "Turnstile verification service is unavailable. Please try again." };
  }
}
