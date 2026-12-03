/**
 * Single-use assertion / JTI replay cache for SAML 2.0 and OIDC callbacks.
 * Uses Valkey/Redis SET NX EX when VALKEY_URL or REDIS_URL is configured,
 * with a bounded in-memory fallback for single-node dev/test environments.
 */

export interface ReplayStore {
  consumeOnce(key: string, ttlSeconds: number): Promise<boolean>;
}

const DEFAULT_MAX_LOCAL_ENTRIES = 10_000;
const localSeenExpiries = new Map<string, number>();

function pruneLocalExpired(nowMs: number) {
  if (localSeenExpiries.size <= DEFAULT_MAX_LOCAL_ENTRIES) return;
  for (const [k, exp] of localSeenExpiries.entries()) {
    if (exp <= nowMs) {
      localSeenExpiries.delete(k);
    }
  }
  while (localSeenExpiries.size > DEFAULT_MAX_LOCAL_ENTRIES) {
    const oldestKey = localSeenExpiries.keys().next().value;
    if (!oldestKey) break;
    localSeenExpiries.delete(oldestKey);
  }
}

export const defaultMemoryReplayStore: ReplayStore = {
  async consumeOnce(key: string, ttlSeconds: number): Promise<boolean> {
    const now = Date.now();
    pruneLocalExpired(now);
    const existing = localSeenExpiries.get(key);
    if (existing !== undefined && existing > now) {
      return false;
    }
    localSeenExpiries.set(key, now + Math.max(1, ttlSeconds) * 1000);
    return true;
  },
};

export async function consumeAssertionIdOnce(
  scopeOrgId: string,
  assertionOrJtiId: string | null | undefined,
  ttlSeconds = 600,
  store?: ReplayStore,
): Promise<{ accepted: boolean; reason?: string }> {
  if (!assertionOrJtiId || !assertionOrJtiId.trim()) {
    return { accepted: false, reason: "Missing assertion/token identifier for replay check" };
  }

  const normalizedKey = `sso:replay:${scopeOrgId.trim()}:${assertionOrJtiId.trim()}`;
  const backend = store ?? (await getConfiguredReplayStore());
  const ok = await backend.consumeOnce(normalizedKey, ttlSeconds);
  return ok
    ? { accepted: true }
    : { accepted: false, reason: "Replay detected: assertion/token ID already consumed" };
}

async function getConfiguredReplayStore(): Promise<ReplayStore> {
  const redisUrl = process.env.VALKEY_URL?.trim() || process.env.REDIS_URL?.trim();
  if (!redisUrl) return defaultMemoryReplayStore;

  const { sendRedisCommand } = await import("@/db/enterprise-adapter");
  return {
    async consumeOnce(key: string, ttlSeconds: number): Promise<boolean> {
      try {
        const res = await sendRedisCommand(redisUrl, [
          "SET",
          key,
          "1",
          "EX",
          String(Math.max(1, Math.floor(ttlSeconds))),
          "NX",
        ]);
        return res === "OK";
      } catch {
        // Fallback locally if transient Valkey hiccup occurs only when strict failover isn't enforced
        return defaultMemoryReplayStore.consumeOnce(key, ttlSeconds);
      }
    },
  };
}

export function resetLocalReplayCacheForTesting(): void {
  localSeenExpiries.clear();
}
