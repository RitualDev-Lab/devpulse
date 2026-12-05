import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { ingestIdempotency } from "@/db/schema";
import type { DevPulseCloudflareEnv, QueueLike } from "@/lib/cloudflare/env";
import { getHostedR2Credentials, getR2ObjectText, putR2Object } from "@/lib/storage/r2";
import type {
  DevPulseIngestQueueMessage,
  R2ClaimCheckQueueMessage,
} from "./types";

/** 60 KB threshold keeps Queue messages below Cloudflare Queues' 64 KB billing cliff and 128 KB limit. */
export const QUEUE_CLAIM_CHECK_THRESHOLD_BYTES = 60 * 1024;

export function getQueueClaimThresholdBytes(): number {
  const configured = Number(process.env.DEVPULSE_QUEUE_CLAIM_THRESHOLD_BYTES);
  if (Number.isFinite(configured) && configured >= 1024 && configured <= 120 * 1024) {
    return Math.floor(configured);
  }
  return QUEUE_CLAIM_CHECK_THRESHOLD_BYTES;
}

export function extractIdempotencyKey(
  headers: Headers,
  fallbackId?: string | null
): string | null {
  const candidate =
    headers.get("idempotency-key")?.trim() ||
    headers.get("x-devpulse-idempotency-key")?.trim() ||
    headers.get("x-event-id")?.trim() ||
    (fallbackId ? fallbackId.trim() : "");
  if (!candidate) return null;
  const clean = candidate.replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 128);
  return clean || null;
}

/**
 * Claims an `event_id` / `Idempotency-Key` slot atomically via `ON CONFLICT DO NOTHING`.
 * Returns `fresh: false` on replay/retry so tenant quotas and downstream inserts never double-fire.
 */
export async function tryClaimIngestIdempotency(params: {
  idempotencyKey?: string | null;
  projectId: string;
  kind: string;
  eventId?: string | null;
}): Promise<{ fresh: boolean; key: string | null }> {
  const rawKey = params.idempotencyKey?.trim();
  if (!rawKey) return { fresh: true, key: null };

  const scopedKey = `${params.projectId}:${params.kind}:${rawKey}`.slice(0, 200);
  try {
    await ensurePhase4Schema().catch(() => {});
    const inserted = await db
      .insert(ingestIdempotency)
      .values({
        idempotencyKey: scopedKey,
        projectId: params.projectId,
        kind: params.kind,
        eventId: params.eventId || null,
      })
      .onConflictDoNothing()
      .returning({ idempotencyKey: ingestIdempotency.idempotencyKey });

    return { fresh: inserted.length > 0, key: scopedKey };
  } catch {
    // Fail open if idempotency table migration is still converging so live telemetry isn't dropped
    return { fresh: true, key: scopedKey };
  }
}

export function measureQueueMessageBytes(message: DevPulseIngestQueueMessage): {
  serialized: string;
  bytes: number;
} {
  const serialized = JSON.stringify(message);
  const bytes = new TextEncoder().encode(serialized).byteLength;
  return { serialized, bytes };
}

function getMessageProjectId(msg: DevPulseIngestQueueMessage): string {
  if ("projectId" in msg && typeof msg.projectId === "string") return msg.projectId;
  if (msg.kind === "crash_event") return msg.project.id;
  return "unknown";
}

function getClaimStorageContext(cfEnv?: DevPulseCloudflareEnv | null) {
  if (cfEnv?.DEVPULSE_R2) {
    return {
      endpoint: "https://r2.cloudflarestorage.com",
      bucketName: String(cfEnv.R2_BUCKET_NAME || "devpulse-storage"),
      accessKeyId: "",
      secretAccessKey: "",
      useNativeBinding: true,
      nativeBucket: cfEnv.DEVPULSE_R2,
    };
  }
  return getHostedR2Credentials();
}

/**
 * Enqueues a Queue message, offloading >60 KB payloads to R2 before enqueueing a <1 KB claim-check pointer.
 */
export async function sendQueueMessageWithClaimCheck(params: {
  queue: QueueLike<DevPulseIngestQueueMessage>;
  message: DevPulseIngestQueueMessage;
  cfEnv?: DevPulseCloudflareEnv | null;
  thresholdBytes?: number;
}): Promise<{ queued: true; claimChecked: boolean; bytes: number; r2Key?: string }> {
  const threshold = params.thresholdBytes ?? getQueueClaimThresholdBytes();
  const { serialized, bytes } = measureQueueMessageBytes(params.message);

  if (
    bytes > threshold &&
    (params.message.kind === "crash_event" ||
      params.message.kind === "otlp_traces" ||
      params.message.kind === "loki_logs")
  ) {
    const creds = getClaimStorageContext(params.cfEnv);
    if (creds) {
      const projectId = getMessageProjectId(params.message);
      const claimId =
        ("idempotencyKey" in params.message && params.message.idempotencyKey) ||
        crypto.randomUUID().replace(/-/g, "").slice(0, 20);
      const day = new Date().toISOString().slice(0, 10);
      const r2Key = `ingest-claim/${day}/${projectId}/${params.message.kind}_${claimId}.json`;
      const putRes = await putR2Object(creds, r2Key, serialized, "application/json; charset=utf-8");
      if (putRes.ok) {
        const pointer: R2ClaimCheckQueueMessage = {
          kind: "r2_claim_check",
          claimId,
          idempotencyKey:
            "idempotencyKey" in params.message ? params.message.idempotencyKey : undefined,
          originalKind: params.message.kind,
          projectId,
          r2Key,
          payloadBytes: bytes,
          receivedAt: params.message.receivedAt,
        };
        await params.queue.send(pointer, { contentType: "json" });
        return { queued: true, claimChecked: true, bytes, r2Key };
      }
    }
  }

  await params.queue.send(params.message, { contentType: "json" });
  return { queued: true, claimChecked: false, bytes };
}

/**
 * Unwraps an `r2_claim_check` pointer back into the original Queue message from R2.
 */
export async function resolveQueueMessageClaimCheck(
  message: DevPulseIngestQueueMessage,
  cfEnv?: DevPulseCloudflareEnv | null
): Promise<{ message: DevPulseIngestQueueMessage; cleanupKey: string | null }> {
  if (message.kind !== "r2_claim_check") {
    return { message, cleanupKey: null };
  }
  const creds = getClaimStorageContext(cfEnv);
  if (!creds) {
    throw new Error(`Cannot resolve R2 claim-check object ${message.r2Key}: R2 unavailable`);
  }
  const rawJson = await getR2ObjectText(creds, message.r2Key);
  if (!rawJson) {
    throw new Error(`R2 claim-check payload missing for key ${message.r2Key}`);
  }
  const unwrapped = JSON.parse(rawJson) as DevPulseIngestQueueMessage;
  return { message: unwrapped, cleanupKey: message.r2Key };
}

export async function cleanupClaimCheckObject(
  r2Key: string | null,
  cfEnv?: DevPulseCloudflareEnv | null
): Promise<void> {
  if (!r2Key) return;
  try {
    if (cfEnv?.DEVPULSE_R2) {
      await cfEnv.DEVPULSE_R2.delete(r2Key);
      return;
    }
    const creds = getHostedR2Credentials();
    if (creds?.nativeBucket) {
      await creds.nativeBucket.delete(r2Key);
    }
  } catch {
    // Ephemeral claim cleanup is best-effort
  }
}
