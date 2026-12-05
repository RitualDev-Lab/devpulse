import { NextRequest } from "next/server";
import { client } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { hashApiKey, verifyScopedTelemetryApiKey } from "@/lib/security/api-keys";
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";
import { extractOrCreateRequestId } from "@/lib/telemetry/otel";
import { DEFAULT_MAX_EVENT_BYTES, readBoundedRequestText } from "@/lib/validation/event-ingest";
import { MAX_BATCH_EVENTS, validateUnifiedBatch } from "@/lib/events/contract";
import { insertUnifiedEvents } from "@/lib/events/store";
import { enforceMonthlyEventQuota } from "@/lib/billing/meter";

export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return corsPreflightResponse("POST, OPTIONS");
}

/**
 * POST /api/v1/events — unified event ingest (error, pageview, download, revenue, custom).
 * Auth: `Authorization: Bearer <ingest key>` only. Keys are never accepted in the body.
 * Body: `{ "events": [...] }` or a single event object. Each item is validated independently;
 * rejected items are reported by index and do not block the rest of the batch.
 */
export async function POST(req: NextRequest) {
  const requestId = extractOrCreateRequestId(req.headers);
  const headers = { "X-Request-Id": requestId };

  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return corsJsonResponse({ error: "Missing Authorization Bearer ingest key" }, 401, headers);
  }

  const clientIp = getClientIp(req.headers);
  const keyHash = (await hashApiKey(token)).slice(0, 16);
  const rl = await checkRateLimit({
    key: `events:${keyHash}`,
    limit: 600,
    windowSeconds: 60,
    shards: 8,
    shardSeed: clientIp,
  });
  const rlHeaders = buildRateLimitHeaders(rl, { includeRetryAfter: true });
  if (!rl.allowed) {
    return corsJsonResponse(
      { error: "Rate limit exceeded", retryAfterSeconds: rl.retryAfterSeconds },
      429,
      { ...headers, ...rlHeaders }
    );
  }

  const scoped = await verifyScopedTelemetryApiKey(token, "ingest");
  if (!scoped.ok) {
    return corsJsonResponse({ error: scoped.reason, code: scoped.code }, scoped.status, { ...headers, ...rlHeaders });
  }

  const bounded = await readBoundedRequestText(req, DEFAULT_MAX_EVENT_BYTES);
  if (!bounded.ok) {
    return corsJsonResponse({ error: bounded.error }, bounded.status, { ...headers, ...rlHeaders });
  }

  let body: unknown;
  try {
    body = bounded.text ? JSON.parse(bounded.text) : null;
  } catch {
    return corsJsonResponse({ error: "Invalid JSON payload" }, 400, { ...headers, ...rlHeaders });
  }

  const items: unknown[] | null =
    body && typeof body === "object" && Array.isArray((body as { events?: unknown }).events)
      ? (body as { events: unknown[] }).events
      : body && typeof body === "object"
        ? [body]
        : null;
  if (!items || items.length === 0 || items.length > MAX_BATCH_EVENTS) {
    return corsJsonResponse(
      { error: `Provide between 1 and ${MAX_BATCH_EVENTS} events in "events"` },
      400,
      { ...headers, ...rlHeaders }
    );
  }

  const { accepted, rejected } = validateUnifiedBatch(items);
  if (accepted.length > 0) {
    const quota = await enforceMonthlyEventQuota({
      projectId: scoped.project.id,
      userId: scoped.project.userId,
      workspaceId: scoped.project.workspaceId,
      units: accepted.length,
    });
    if (!quota.allowed) {
      return corsJsonResponse(
        {
          error: quota.error || "Monthly event envelope exceeded",
          code: quota.code || "PLAN_EVENT_ENVELOPE_EXCEEDED",
          limit: quota.limit,
          used: quota.used,
        },
        429,
        { ...headers, ...rlHeaders }
      );
    }

    await ensurePhase4Schema();
    await insertUnifiedEvents(client, scoped.project.id, accepted);
  }

  return corsJsonResponse(
    { accepted: accepted.length, rejected, received: items.length },
    rejected.length === items.length ? 422 : 202,
    { ...headers, ...rlHeaders }
  );
}
