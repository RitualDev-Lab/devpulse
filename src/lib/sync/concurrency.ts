/**
 * Bounded concurrency (p-limit equivalent) and HTTP 429 Retry-After helpers
 * keeping Cloudflare Workers outbound fetches safely within the 6-connection cap.
 */
import { resolveAllowedRegistryUrl } from "@/lib/security/outbound-url";

export const REGISTRY_SOCKET_CONCURRENCY = 4;
export const SYNC_QUEUE_BATCH_SIZE = 5;

export interface ConcurrencyLimiter {
  <T>(fn: () => Promise<T>): Promise<T>;
  readonly activeCount: number;
  readonly pendingCount: number;
}

/**
 * Creates a FIFO bounded-concurrency limiter (p-limit(concurrency) semantics).
 */
export function createConcurrencyLimiter(concurrency = REGISTRY_SOCKET_CONCURRENCY): ConcurrencyLimiter {
  const maxConcurrent = Math.max(1, Math.floor(concurrency));
  let active = 0;
  const queue: Array<() => void> = [];

  const next = () => {
    if (active >= maxConcurrent) return;
    const resolve = queue.shift();
    if (!resolve) return;
    active += 1;
    resolve();
  };

  const run = (<T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const start = () => {
        Promise.resolve()
          .then(fn)
          .then(resolve, reject)
          .finally(() => {
            active = Math.max(0, active - 1);
            next();
          });
      };

      if (active < maxConcurrent) {
        active += 1;
        start();
      } else {
        queue.push(start);
      }
    })) as ConcurrencyLimiter;

  Object.defineProperty(run, "activeCount", {
    get: () => active,
  });
  Object.defineProperty(run, "pendingCount", {
    get: () => queue.length,
  });

  return run;
}

export const pLimit = createConcurrencyLimiter;

/**
 * Parses an HTTP Retry-After header (seconds or HTTP-date) into bounded milliseconds.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  defaultDelayMs = 1500,
  maxDelayMs = 15_000
): number {
  if (!headerValue || !headerValue.trim()) return defaultDelayMs;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(maxDelayMs, Math.max(50, Math.round(seconds * 1000)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return Math.min(maxDelayMs, Math.max(50, delta));
  }
  return defaultDelayMs;
}

export interface FetchWithRetryOptions extends RequestInit {
  timeoutMs?: number;
  maxRetries?: number;
  maxRetryDelayMs?: number;
  next?: { revalidate?: number; tags?: string[] };
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Executes an outbound HTTP fetch that obeys HTTP 429 (and Retry-After bearing 503) responses.
 */
export async function fetchWithRetryAfter(
  url: string,
  options: FetchWithRetryOptions = {}
): Promise<Response> {
  const {
    timeoutMs = 5000,
    maxRetries = 2,
    maxRetryDelayMs = 15_000,
    fetchImpl = fetch,
    sleepImpl = defaultSleep,
    signal: callerSignal,
    ...fetchInit
  } = options;

  const safeTarget = resolveAllowedRegistryUrl(url);
  if (!safeTarget) {
    throw new Error("fetchWithRetryAfter blocked non-allowlisted outbound registry URL");
  }

  let attempt = 0;
  while (true) {
    const signal =
      callerSignal ??
      (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(timeoutMs)
        : undefined);

    const res = await fetchImpl(safeTarget, {
      ...fetchInit,
      ...(signal ? { signal } : {}),
    } as RequestInit);

    const shouldRetry =
      attempt < maxRetries &&
      (res.status === 429 || (res.status === 503 && Boolean(res.headers?.get("retry-after"))));

    if (!shouldRetry) {
      return res;
    }

    attempt += 1;
    const retryDelayMs = parseRetryAfterMs(
      res.headers?.get("retry-after"),
      Math.min(maxRetryDelayMs, 1000 * attempt),
      maxRetryDelayMs
    );
    await sleepImpl(retryDelayMs);
  }
}
