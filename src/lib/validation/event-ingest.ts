/**
 * Strict Event Ingestion Validator & Replay Timestamp Normalizer
 * Protects `/api/v1/event` from oversized payloads, malformed replay timestamps (RangeError),
 * unbounded fields, and late JSON parsing before key/rate-limit checks.
 */

export const DEFAULT_MAX_EVENT_BYTES = 262_144; // 256 KiB

const MIN_VALID_EPOCH_MS = Date.UTC(2000, 0, 1);
const MAX_FUTURE_SKEW_MS = 86_400_000; // +24h

export function getMaxEventBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.DEVPULSE_MAX_EVENT_BYTES || "");
  if (Number.isFinite(raw) && raw >= 4096 && raw <= 10 * 1024 * 1024) {
    return Math.floor(raw);
  }
  return DEFAULT_MAX_EVENT_BYTES;
}

export function toSafeIsoTimestamp(
  raw: unknown,
  nowMs = Date.now()
): { ok: true; iso: string } | { ok: false; reason: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, iso: new Date(nowMs).toISOString() };
  }

  let epochMs: number;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return { ok: false, reason: "Replay frame timestamp must be a finite epoch millisecond number" };
    }
    epochMs = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, iso: new Date(nowMs).toISOString() };
    epochMs = Date.parse(trimmed);
    if (!Number.isFinite(epochMs)) {
      return { ok: false, reason: "Replay frame timestamp string is not a valid ISO date" };
    }
  } else {
    return { ok: false, reason: "Replay frame timestamp has unsupported type" };
  }

  if (epochMs < MIN_VALID_EPOCH_MS || epochMs > nowMs + MAX_FUTURE_SKEW_MS) {
    return {
      ok: false,
      reason: "Replay frame timestamp is out of acceptable range (2000-01-01 to now + 24h)",
    };
  }

  return { ok: true, iso: new Date(epochMs).toISOString() };
}

export interface ValidatedReplayFrame {
  tIso: string;
  kind: string;
  label: string;
  offsetMs: number;
  detail?: string;
}

export interface ValidatedEventSchemaResult {
  rawStack: string;
  rawLogs: string;
  replayFrames: ValidatedReplayFrame[];
  affectedUsersCount: number;
}

export function validateEventIngestPayload(
  rawBody: unknown,
  nowMs = Date.now()
):
  | { ok: true; value: ValidatedEventSchemaResult }
  | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return { ok: false, error: "Event payload must be a JSON object" };
  }

  const body = rawBody as Record<string, unknown>;
  const stackInput = body.stackTrace ?? body.stack_trace ?? body.stack;
  const logsInput = body.terminalLogs ?? body.terminal_logs ?? body.logs;

  if (stackInput !== undefined && stackInput !== null && typeof stackInput !== "string") {
    return { ok: false, error: "stackTrace must be a string" };
  }
  if (logsInput !== undefined && logsInput !== null && typeof logsInput !== "string") {
    return { ok: false, error: "terminalLogs must be a string" };
  }

  const rawStack = typeof stackInput === "string" ? stackInput.slice(0, 64_000) : "";
  const rawLogs = typeof logsInput === "string" ? logsInput.slice(0, 64_000) : "";

  if (body.breadcrumbs !== undefined && body.breadcrumbs !== null && !Array.isArray(body.breadcrumbs)) {
    return { ok: false, error: "breadcrumbs must be an array" };
  }

  if (body.replayTimeline !== undefined && body.replayTimeline !== null && !Array.isArray(body.replayTimeline)) {
    return { ok: false, error: "replayTimeline must be an array" };
  }

  const replayFrames: ValidatedReplayFrame[] = [];
  if (Array.isArray(body.replayTimeline)) {
    for (const frame of body.replayTimeline.slice(-80)) {
      if (!frame || typeof frame !== "object" || Array.isArray(frame)) {
        return { ok: false, error: "Each replayTimeline entry must be an object" };
      }
      const f = frame as Record<string, unknown>;
      const tsCheck = toSafeIsoTimestamp(f.t, nowMs);
      if (!tsCheck.ok) {
        return { ok: false, error: tsCheck.reason };
      }
      const rawOffset = f.offsetMs;
      if (rawOffset !== undefined && (typeof rawOffset !== "number" || !Number.isFinite(rawOffset))) {
        return { ok: false, error: "Replay frame offsetMs must be a finite number" };
      }
      replayFrames.push({
        tIso: tsCheck.iso,
        kind: typeof f.kind === "string" ? f.kind.slice(0, 16) : "dom",
        label: String(f.label || "event").slice(0, 200),
        offsetMs: typeof rawOffset === "number" ? rawOffset : 0,
        detail: f.detail ? String(f.detail).slice(0, 240) : undefined,
      });
    }
  }

  const rawUsers = Number(body.affectedUsersCount ?? body.usersAffected ?? 1);
  if (!Number.isFinite(rawUsers) || rawUsers < 0 || rawUsers > 10_000_000) {
    return { ok: false, error: "affectedUsersCount must be a bounded positive number" };
  }

  return {
    ok: true,
    value: {
      rawStack,
      rawLogs,
      replayFrames,
      affectedUsersCount: Math.max(1, Math.floor(rawUsers)),
    },
  };
}

class PayloadSizeLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayloadSizeLimitError";
  }
}

async function readBoundedStreamBytes(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  label: string
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new PayloadSizeLimitError(
            `${label} exceeds maximum allowed size (${maxBytes} bytes). Upload oversized payloads via /api/v1/storage/presign.`
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Streams a Request body as raw bounded bytes (preventing memory OOM before protobuf/snappy decoding).
 */
export async function readBoundedRequestBytes(
  req: Pick<Request, "headers" | "body" | "arrayBuffer">,
  maxBytes: number
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; status: 400 | 413; error: string }> {
  const clHeader = req.headers.get("content-length");
  if (clHeader) {
    const declared = Number(clHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `Payload exceeds maximum allowed size (${maxBytes} bytes).`,
      };
    }
  }
  if (!req.body) {
    const ab = await req.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `Payload exceeds maximum allowed size (${maxBytes} bytes).`,
      };
    }
    return { ok: true, bytes: new Uint8Array(ab) };
  }
  try {
    const bytes = await readBoundedStreamBytes(req.body, maxBytes, "Payload");
    return { ok: true, bytes };
  } catch (err) {
    if (err instanceof PayloadSizeLimitError) {
      return { ok: false, status: 413, error: err.message };
    }
    return { ok: false, status: 400, error: "Malformed request body." };
  }
}

/**
 * Streams a Request body up to `maxBytes` (with bounded gzip/deflate decompression)
 * and cancels reading immediately when either compressed or uncompressed bytes exceed limits,
 * preventing OOM decompression bombs and unbounded chunked request buffering.
 */
export async function readBoundedRequestText(
  req: Pick<Request, "headers" | "body" | "text">,
  maxBytes: number,
  options?: { maxCompressedBytes?: number }
): Promise<{ ok: true; text: string } | { ok: false; status: 400 | 413 | 415; error: string }> {
  const maxCompressedBytes = Math.min(options?.maxCompressedBytes ?? maxBytes, maxBytes);
  const clHeader = req.headers.get("content-length");
  if (clHeader) {
    const declared = Number(clHeader);
    if (Number.isFinite(declared) && declared > maxCompressedBytes) {
      return {
        ok: false,
        status: 413,
        error: `Payload exceeds maximum allowed size (${maxCompressedBytes} bytes). Upload oversized logs via /api/v1/storage/presign.`,
      };
    }
  }

  const encoding = (req.headers.get("content-encoding") || "")
    .split(",")[0]
    .trim()
    .toLowerCase();

  if (encoding && encoding !== "identity" && encoding !== "gzip" && encoding !== "deflate") {
    return {
      ok: false,
      status: 415,
      error: `Unsupported Content-Encoding '${encoding}'. Supported encodings: identity, gzip, deflate.`,
    };
  }

  if (!req.body) {
    const text = await req.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `Payload exceeds maximum allowed size (${maxBytes} bytes).`,
      };
    }
    return { ok: true, text };
  }

  try {
    let rawStream: ReadableStream<Uint8Array> = req.body;

    // 1. Enforce wire-byte cap before feeding decompression streams
    let wireRead = 0;
    const wireLimited = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        wireRead += chunk.byteLength;
        if (wireRead > maxCompressedBytes) {
          controller.error(
            new PayloadSizeLimitError(
              `Compressed payload exceeds maximum allowed size (${maxCompressedBytes} bytes).`
            )
          );
          return;
        }
        controller.enqueue(chunk);
      },
    });
    rawStream = rawStream.pipeThrough(wireLimited);

    // 2. Decompress safely if gzip/deflate, still enforcing `maxBytes` after decompression
    if (encoding === "gzip" || encoding === "deflate") {
      if (typeof DecompressionStream !== "function") {
        return {
          ok: false,
          status: 415,
          error: "Compressed request decoding is unavailable in this runtime.",
        };
      }
      rawStream = rawStream.pipeThrough(
        new DecompressionStream(encoding) as unknown as ReadableWritablePair<Uint8Array, Uint8Array>
      );
    }

    const bytes = await readBoundedStreamBytes(
      rawStream,
      maxBytes,
      encoding ? "Decompressed payload" : "Payload"
    );
    return { ok: true, text: new TextDecoder().decode(bytes) };
  } catch (err) {
    if (err instanceof PayloadSizeLimitError) {
      return { ok: false, status: 413, error: err.message };
    }
    return {
      ok: false,
      status: 400,
      error: "Malformed compressed or chunked request body.",
    };
  }
}

/**
 * Wraps an atomic conditional workspace quota update (`UPDATE ... WHERE used < limit RETURNING id`).
 */
export async function reserveAtomicEventQuotaSlot(
  conditionalUpdate: () => Promise<boolean>
): Promise<{ allowed: boolean }> {
  const allowed = await conditionalUpdate();
  return { allowed };
}
