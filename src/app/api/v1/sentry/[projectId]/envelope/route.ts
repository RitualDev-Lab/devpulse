import { NextRequest } from "next/server";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { errorEvents } from "@/db/schema";
import { apiError } from "@/lib/security/api-error";
import { verifyTelemetryApiKey, hashApiKey } from "@/lib/security/api-keys";
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { corsJsonResponse, corsPreflightResponse, withCorsHeaders } from "@/lib/security/cors";
import { getCloudflareEnv } from "@/lib/cloudflare/env";
import { extractIdempotencyKey, tryClaimIngestIdempotency } from "@/lib/ingest/claim-check";
import { getMaxEventBytes, readBoundedRequestText } from "@/lib/validation/event-ingest";
import { enforceMonthlyEventQuota } from "@/lib/billing/meter";
import { extractSentryKeyFromHeaders, parseSentryEnvelope } from "@/lib/telemetry/sentry-envelope";
import { computeSemanticGroupKey } from "@/lib/crashes/impact";
import { scrubTelemetryText } from "@/lib/security/ingest-scrub";
import { resolveOrgPiiEnforcement } from "@/lib/security/org-policy";

export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return corsPreflightResponse("POST, OPTIONS");
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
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

    await ensurePhase4Schema().catch(() => {});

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

    const quota = await enforceMonthlyEventQuota({
      projectId: project.id,
      userId: project.userId,
      workspaceId: project.workspaceId,
      units: Math.max(1, parsed.events.length),
    });
    if (!quota.allowed) {
      return corsJsonResponse(
        {
          error: quota.error || "Monthly event envelope exceeded",
          code: quota.code || "PLAN_EVENT_ENVELOPE_EXCEEDED",
        },
        429
      );
    }

    const enforcePiiScrub = await resolveOrgPiiEnforcement(project.organizationId);
    let ingested = 0;
    for (const ev of parsed.events.slice(0, 20)) {
      if (ev.itemType === "event") {
        const errorName = enforcePiiScrub ? scrubTelemetryText(ev.errorName) : ev.errorName;
        const message = enforcePiiScrub ? scrubTelemetryText(ev.message) : ev.message;
        const stackTrace = (enforcePiiScrub ? scrubTelemetryText(ev.stackTrace) : ev.stackTrace).slice(0, 2000);
        const routePath = ev.routePath
          ? enforcePiiScrub
            ? scrubTelemetryText(ev.routePath)
            : ev.routePath
          : null;
        await db
          .insert(errorEvents)
          .values({
            id: `sen_${ev.eventId.slice(0, 20)}`,
            projectId: project.id,
            errorName,
            message,
            stackTrace,
            runtime: ev.runtime,
            version: ev.version,
            environment: ev.environment,
            status: "unresolved",
            routePath,
            aiGroupKey: computeSemanticGroupKey(errorName, message, stackTrace),
            createdAt: ev.timestampIso,
          })
          .onConflictDoNothing();
        ingested++;
      }
    }

    return corsJsonResponse({ id: parsed.events[0]?.eventId || "accepted", ingested }, 200);
  } catch (err: unknown) {
    console.error("POST /api/v1/sentry/[projectId]/envelope error:", err);
    return withCorsHeaders(apiError(err, "Failed to ingest Sentry envelope", 500));
  }
}
