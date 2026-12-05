/**
 * Cloudflare Durable Objects for DevPulse Workers Runtime:
 * 1. `DevPulseLiveRoom`: WebSocket Hibernation API pub/sub room per project for real-time Crash & Live Log Tail.
 * 2. `DevPulseRateLimiter`: Edge-local atomic fixed-window rate limiter eliminating Turso SQL hits on ingest.
 */

interface WorkerWebSocket {
  accept?: () => void;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  serializeAttachment?: (val: unknown) => void;
  deserializeAttachment?: () => unknown;
}

interface WorkerWebSocketPair {
  0: WorkerWebSocket;
  1: WorkerWebSocket;
}

interface DurableObjectStorageLike {
  get: <T = unknown>(key: string) => Promise<T | undefined>;
  put: <T = unknown>(key: string, value: T) => Promise<void>;
  delete: (key: string | string[]) => Promise<boolean | number>;
  setAlarm: (scheduledTime: number) => Promise<void>;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
  acceptWebSocket?: (ws: WorkerWebSocket, tags?: string[]) => void;
  getWebSockets?: (tag?: string) => WorkerWebSocket[];
  blockConcurrencyWhile?: <T>(fn: () => Promise<T>) => Promise<T>;
  setWebSocketAutoResponse?: (pair: unknown) => void;
}

declare const WebSocketPair: {
  new (): WorkerWebSocketPair;
};

declare const WebSocketRequestResponsePair:
  | {
      new (request: string, response: string): unknown;
    }
  | undefined;

type LiveChannel = "all" | "crashes" | "logs";

interface BroadcastPayload {
  type: "crash" | "log";
  channel: "crashes" | "logs";
  data: Record<string, unknown>;
}

function normalizeChannel(raw: string | null): LiveChannel {
  if (raw === "crashes" || raw === "logs") return raw;
  return "all";
}

export class DevPulseLiveRoom {
  private readonly ctx: DurableObjectStateLike;
  private readonly fallbackSockets = new Map<WorkerWebSocket, LiveChannel>();

  constructor(ctx: DurableObjectStateLike) {
    this.ctx = ctx;
    if (
      typeof this.ctx.setWebSocketAutoResponse === "function" &&
      typeof WebSocketRequestResponsePair === "function"
    ) {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/ws") {
      const upgrade = request.headers.get("upgrade");
      if (!upgrade || upgrade.toLowerCase() !== "websocket") {
        return new Response("Expected Upgrade: websocket", { status: 426 });
      }

      const channel = normalizeChannel(url.searchParams.get("channel"));
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];

      if (typeof this.ctx.acceptWebSocket === "function") {
        this.ctx.acceptWebSocket(server, [channel]);
        server.serializeAttachment?.({ channel });
      } else {
        server.accept?.();
        this.fallbackSockets.set(server, channel);
      }

      try {
        server.send(JSON.stringify({ type: "connected", channel, ts: new Date().toISOString() }));
      } catch {
        // ignore closed before greeting
      }

      return new Response(null, {
        status: 101,
        webSocket: client,
      } as ResponseInit & { webSocket: WorkerWebSocket });
    }

    if (request.method === "POST" && url.pathname === "/broadcast") {
      let payload: BroadcastPayload;
      try {
        payload = (await request.json()) as BroadcastPayload;
      } catch {
        return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400 });
      }

      const serialized = JSON.stringify({
        type: payload.type,
        channel: payload.channel,
        data: payload.data,
        ts: new Date().toISOString(),
      });

      let delivered = 0;
      if (typeof this.ctx.getWebSockets === "function") {
        const targets = [
          ...(this.ctx.getWebSockets("all") || []),
          ...(this.ctx.getWebSockets(payload.channel) || []),
        ];
        const seen = new Set<WorkerWebSocket>();
        for (const ws of targets) {
          if (seen.has(ws)) continue;
          seen.add(ws);
          try {
            ws.send(serialized);
            delivered++;
          } catch {
            try {
              ws.close(1011, "Send failed");
            } catch {}
          }
        }
      } else {
        for (const [ws, ch] of this.fallbackSockets.entries()) {
          if (ch !== "all" && ch !== payload.channel) continue;
          try {
            ws.send(serialized);
            delivered++;
          } catch {
            this.fallbackSockets.delete(ws);
          }
        }
      }

      return new Response(JSON.stringify({ ok: true, delivered }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("Not Found", { status: 404 });
  }

  async webSocketMessage(ws: WorkerWebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message === "string" && (message === "ping" || message.includes('"ping"'))) {
      try {
        ws.send(JSON.stringify({ type: "pong", ts: new Date().toISOString() }));
      } catch {}
    }
  }

  async webSocketClose(ws: WorkerWebSocket): Promise<void> {
    this.fallbackSockets.delete(ws);
  }

  async webSocketError(ws: WorkerWebSocket): Promise<void> {
    this.fallbackSockets.delete(ws);
    try {
      ws.close(1011, "WebSocket error");
    } catch {}
  }
}

interface StoredWindowState {
  bucket: number;
  count: number;
  resetAtEpoch: number;
}

function hashLimiterStorageSuffix(rawKey?: string): string {
  const s = (rawKey || "").trim();
  if (!s) return "";
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `:${(h >>> 0).toString(36)}`;
}

export class DevPulseRateLimiter {
  private readonly ctx: DurableObjectStateLike;
  private readonly hotWindows = new Map<string, StoredWindowState>();

  constructor(ctx: DurableObjectStateLike) {
    this.ctx = ctx;
    if (
      typeof this.ctx.setWebSocketAutoResponse === "function" &&
      typeof WebSocketRequestResponsePair === "function"
    ) {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/check") {
      return new Response("Not Found", { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      key?: string;
      limit?: number;
      windowSeconds?: number;
    };
    const limit = Math.max(1, Number(body.limit || 500));
    const windowSeconds = Math.max(1, Number(body.windowSeconds || 60));
    const storageKey = `win${hashLimiterStorageSuffix(body.key)}`;

    const nowSec = Math.floor(Date.now() / 1000);
    const windowBucket = Math.floor(nowSec / windowSeconds);
    const resetAtEpoch = (windowBucket + 1) * windowSeconds;

    let current = this.hotWindows.get(storageKey);
    if (!current || current.bucket !== windowBucket) {
      current = await this.ctx.storage.get<StoredWindowState>(storageKey);
    }

    const isSameWindow = Boolean(current && current.bucket === windowBucket);
    const count = isSameWindow && current ? current.count + 1 : 1;
    const nextState: StoredWindowState = {
      bucket: windowBucket,
      count,
      resetAtEpoch,
    };
    this.hotWindows.set(storageKey, nextState);

    await this.ctx.storage.put<StoredWindowState>(storageKey, nextState);
    if (!isSameWindow) {
      await this.ctx.storage.setAlarm((resetAtEpoch + 5) * 1000);
    }

    const remaining = Math.max(0, limit - count);
    return new Response(
      JSON.stringify({
        allowed: count <= limit,
        limit,
        remaining,
        resetAtEpoch,
        retryAfterSeconds: Math.max(1, resetAtEpoch - nowSec),
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  }

  async alarm(): Promise<void> {
    const nowSec = Math.floor(Date.now() / 1000);
    for (const [storageKey, win] of this.hotWindows.entries()) {
      if (win.resetAtEpoch <= nowSec) {
        this.hotWindows.delete(storageKey);
        await this.ctx.storage.delete(storageKey);
      }
    }
    const legacy = await this.ctx.storage.get<StoredWindowState>("win");
    if (!legacy || legacy.resetAtEpoch <= nowSec) {
      await this.ctx.storage.delete("win");
    }
  }
}
