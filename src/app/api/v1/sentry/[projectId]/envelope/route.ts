import { NextRequest } from "next/server";
import { db } from "@/db";
import { errorEvents, workspaces } from "@/db/schema";
import { and, eq, lt, sql } from "drizzle-orm";
import { verifyTelemetryApiKey, hashApiKey } from "@/lib/security/api-keys";
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";
import { getCloudflareEnv } from "@/lib/cloudflare/env";
import { extractIdempotencyKey, tryClaimIngestIdempotency } from "@/lib/ingest/claim-check";
import { getMaxEventBytes, readBoundedRequestText, reserveAtomicEventQuotaSlot } from "@/lib/validation/event-ingest";
import { extractSentryKeyFromHeaders, parseSentryEnvelope } from "@/lib/telemetry/sentry-envelope";
import { computeSemanticGroupKey } from "@/lib/crashes/impact";

export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return corsPreflightResponse("POST, OPTIONS");
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await context.params;
  const maxBytes = getMaxEventBytes();
  const sentryKey = extractSentryKeyFromHeaders(req.headers, req.nextUrl.searchParams.get("sentry_key"));

  if (!sentryKey) {
    return corsJsonResponse({ error: "Missing sentry_key or Authorization header" }, 401);
  }

  const keyHashPrefix = (await hashApiKey(sentryKey)).slice(0, 16);
  const rl = await checkRateLimit({
    key: `sentry_env:${keyHashPrefix}`,
    limit: 500,
    windowSeconds: 60,
    shards: 8,
    shardSeed: getClientIp(req.headers),
  });
  const rlHeaders = buildRateLimitHeaders(rl);
  if (!rl.allowed) {
    return corsJsonResponse({ error: "Rate limit exceeded" }, 429, rlHeaders);
  }

  const bounded = await readBoundedRequestText(req, maxBytes);
  if (!bounded.ok) {
    return corsJsonResponse({ error: bounded.error }, bounded.status, rlHeaders);
  }

  const project = await verifyTelemetryApiKey(sentryKey);
  if (!project || (projectId && project.id !== projectId && project.slug !== projectId)) {
    return corsJsonResponse({ error: "Invalid telemetry key for target project" }, 403);
  }

  const parsed = parseSentryEnvelope(bounded.text);
  if (!parsed.ok) {
    return corsJsonResponse({ error: parsed.error }, 400);
  }

  const envelopeEventId = parsed.events[0]?.eventId || `sen_${Date.now()}`;
  const idempotencyKey = extractIdempotencyKey(req.headers, envelopeEventId);
  if (idempotencyKey) {
    const claimed = await tryClaimIngestIdempotency({
      idempotencyKey,
      projectId: project.id,
      kind: "sentry_envelope",
      eventId: envelopeEventId,
    });
    if (!claimed.fresh) {
      return corsJsonResponse({ id: envelopeEventId, deduplicated: true, ingested: 0 }, 200);
    }
  }
  void getCloudflareEnv();

  if (project.workspaceId) {
    const wsId = project.workspaceId;
    const slot = await reserveAtomicEventQuotaSlot(async () => {
      const [row] = await db
        .update(workspaces)
        .set({ monthlyEventsUsed: sql`${workspaces.monthlyEventsUsed} + 1` })
        .where(and(eq(workspaces.id, wsId), lt(workspaces.monthlyEventsUsed, workspaces.monthlyEventLimit)))
        .returning({ id: workspaces.id });
      return Boolean(row);
    });
    if (!slot.allowed) {
      return corsJsonResponse({ error: "Workspace monthly event limit exceeded" }, 429);
    }
  }

  let ingested = 0;
  for (const ev of parsed.events.slice(0, 20)) {
    if (ev.itemType === "event") {
      await db.insert(errorEvents).values({
        id: `sen_${ev.eventId.slice(0, 20)}`,
        projectId: project.id,
        errorName: ev.errorName,
        message: ev.message,
        stackTrace: ev.stackTrace.slice(0, 2000),
        runtime: ev.runtime,
        version: ev.version,
        environment: ev.environment,
        status: "unresolved",
        routePath: ev.routePath,
        aiGroupKey: computeSemanticGroupKey(ev.errorName, ev.message, ev.stackTrace),
        createdAt: ev.timestampIso,
      });
      ingested++;
    }
  }

  return corsJsonResponse({ id: parsed.events[0]?.eventId || "accepted", ingested }, 200);
}
