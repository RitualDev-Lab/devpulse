import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { crashIssues, errorEvents, projects, workspaces } from "@/db/schema";
import { eq, and, desc, gte, inArray, lt, or, sql } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth";
import { extractCountryCode } from "@/lib/crashes/impact";
import { hashApiKey, verifyScopedTelemetryApiKey, verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { hasFieldPermission, resolveProjectAccess } from "@/lib/security/rbac";
import { scrubTelemetryText } from "@/lib/security/ingest-scrub";
import { isOrgPiiLocked } from "@/lib/security/org-policy";
import { getDbForOrganization } from "@/lib/db/tenant-router";
import { recordAuditEvent } from "@/lib/security/audit";
import { isValidProjectR2ObjectKey } from "@/lib/security/ssrf";
import { enforceMonthlyEventQuota } from "@/lib/billing/meter";
import { apiError } from "@/lib/security/api-error";
import { getCloudflareEnv, writeAnalyticsEnginePoint } from "@/lib/cloudflare/env";
import { processCrashEvent } from "@/lib/ingest/processors";
import { ensurePhase3Schema } from "@/db/ensure-phase3-schema";
import { shouldSampleEvent } from "@/lib/ingest/sampling";
import {
  extractIdempotencyKey,
  sendQueueMessageWithClaimCheck,
  tryClaimIngestIdempotency,
} from "@/lib/ingest/claim-check";
import type { CrashEventQueueMessage } from "@/lib/ingest/types";
import {
  corsJsonResponse,
  corsPreflightResponse,
  withCorsHeaders,
} from "@/lib/security/cors";
import {
  getMaxEventBytes,
  readBoundedRequestText,
  reserveAtomicEventQuotaSlot,
  validateEventIngestPayload,
} from "@/lib/validation/event-ingest";

function eventJson(body: unknown, status: number, extraHeaders: Record<string, string> = {}) {
  return corsJsonResponse(body, status, extraHeaders);
}

// Enable CORS for telemetry beacons from any client
export async function OPTIONS() {
  return corsPreflightResponse("GET, POST, PATCH, OPTIONS");
}

/**
 * GET /api/v1/event?project=<id|slug>&status=...&limit=30&since=<iso>
 * Authenticated crash stream endpoint for `devpulse crashes [--tail] [--json]` CLI and dashboards.
 */
export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const bearerKey = authHeader?.replace(/^Bearer\s+/i, "").trim();
    const projectParam = req.nextUrl.searchParams.get("project")?.trim();
    const statusParam = (req.nextUrl.searchParams.get("status") || "all").toLowerCase();
    const sinceParam = req.nextUrl.searchParams.get("since")?.trim();
    const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 25)));

    let targetProject: { id: string; name: string; slug: string; organizationId?: string | null } | null = null;
    let canUnmaskPii = false;

    if (bearerKey) {
      const scoped = await verifyScopedTelemetryApiKey(bearerKey, "read");
      if (!scoped.ok) {
        return NextResponse.json(
          { error: scoped.reason, code: scoped.code },
          { status: scoped.status }
        );
      }
      if (projectParam && scoped.project.id !== projectParam && scoped.project.slug !== projectParam) {
        return NextResponse.json(
          { error: "Forbidden: API key does not match requested project" },
          { status: 403 }
        );
      }
      targetProject = { id: scoped.project.id, name: scoped.project.name, slug: scoped.project.slug };
    } else {
      const user = await getCurrentUser();
      if (!user) {
        return NextResponse.json(
          { error: "Unauthorized: pass Authorization: Bearer <apiKey> or sign in" },
          { status: 401 }
        );
      }
      if (!projectParam) {
        return NextResponse.json({ error: "Missing project parameter" }, { status: 400 });
      }
      const [found] = await db
        .select({
          id: projects.id,
          name: projects.name,
          slug: projects.slug,
          organizationId: projects.organizationId,
        })
        .from(projects)
        .where(or(eq(projects.id, projectParam), eq(projects.slug, projectParam)))
        .limit(1);
      if (!found) {
        return NextResponse.json({ error: "Project not found" }, { status: 404 });
      }
      const access = await resolveProjectAccess(found.id, user);
      if (!access || !access.canRead) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      targetProject = found;
      canUnmaskPii = hasFieldPermission(access.permissions, "pii:unmask");
      if (canUnmaskPii && (await isOrgPiiLocked(found.organizationId))) {
        canUnmaskPii = false;
      }
    }

    const { db: tenantDb, rawClient } = await getDbForOrganization(targetProject.organizationId);
    // The issues select reads Phase 3 columns; ensure them first. ensurePhase3Schema logs failures.
    await ensurePhase3Schema(rawClient).catch(() => {});
    const conditions = [eq(errorEvents.projectId, targetProject.id)];
    if (["unresolved", "resolved", "ignored", "pending_release"].includes(statusParam)) {
      conditions.push(eq(errorEvents.status, statusParam as "unresolved" | "resolved" | "ignored" | "pending_release"));
    }
    if (sinceParam) {
      conditions.push(gte(errorEvents.createdAt, sinceParam));
    }

    const [events, issues] = await Promise.all([
      tenantDb
        .select({
          id: errorEvents.id,
          errorName: errorEvents.errorName,
          message: errorEvents.message,
          runtime: errorEvents.runtime,
          platform: errorEvents.platform,
          errorCategory: errorEvents.errorCategory,
          version: errorEvents.version,
          environment: errorEvents.environment,
          status: errorEvents.status,
          assignedTo: errorEvents.assignedTo,
          fingerprint: errorEvents.fingerprint,
          impactScore: errorEvents.impactScore,
          isRegression: errorEvents.isRegression,
          createdAt: errorEvents.createdAt,
        })
        .from(errorEvents)
        .where(and(...conditions))
        .orderBy(desc(errorEvents.createdAt))
        .limit(limit),
      tenantDb
        .select()
        .from(crashIssues)
        .where(eq(crashIssues.projectId, targetProject.id))
        .orderBy(desc(crashIssues.lastSeenAt))
        .limit(25)
        .catch((err: unknown) => {
          console.error("[event] failed to load crash issues", err);
          return [];
        }),
    ]);

    const visibleEvents = canUnmaskPii
      ? events
      : events.map((ev) => ({
          ...ev,
          message: scrubTelemetryText(ev.message),
        }));

    return NextResponse.json({
      project: targetProject,
      count: visibleEvents.length,
      piiMasked: !canUnmaskPii,
      events: visibleEvents,
      issues,
    });
  } catch (err: any) {
    console.error("GET /api/v1/event error:", err);
    return apiError(err, "Failed to fetch crash events", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const maxBytes = getMaxEventBytes();
    const contentLengthHeader = req.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
        return eventJson(
          { error: `Payload exceeds maximum allowed size (${maxBytes} bytes). Upload oversized logs via /api/v1/storage/presign.` },
          413
        );
      }
    }

    const authHeader = req.headers.get("authorization");
    const headerApiKey = authHeader?.replace(/^Bearer\s+/i, "").trim() || "";

    const clientIp = getClientIp(req.headers);

    // Enforce sharded API-key rate limit BEFORE reading/parsing JSON when Authorization header is provided
    let headerRl: Awaited<ReturnType<typeof checkRateLimit>> | null = null;
    if (headerApiKey) {
      const keyHashPrefix = (await hashApiKey(headerApiKey)).slice(0, 16);
      headerRl = await checkRateLimit({
        key: `event:${keyHashPrefix}`,
        limit: 500,
        windowSeconds: 60,
        shards: 8,
        shardSeed: clientIp,
      });
      if (!headerRl.allowed) {
        return eventJson(
          {
            error: "Telemetry rate limit exceeded (max 500 beacons/min per API key).",
            code: "RATE_LIMIT_EXCEEDED",
            retryAfterSeconds: headerRl.retryAfterSeconds,
          },
          429,
          {
            ...buildRateLimitHeaders(headerRl, { includeRetryAfter: true }),
            "X-RateLimit-Limit": String(headerRl.limit),
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": String(headerRl.resetAtEpoch),
          }
        );
      }
    }

    const bounded = await readBoundedRequestText(req, maxBytes);
    if (!bounded.ok) {
      return eventJson({ error: bounded.error }, bounded.status);
    }
    const rawText = bounded.text;

    let body: any = {};
    try {
      body = rawText ? JSON.parse(rawText) : {};
    } catch {
      return eventJson({ error: "Invalid JSON body" }, 400);
    }

    const validatedSchema = validateEventIngestPayload(body);
    if (!validatedSchema.ok) {
      return eventJson({ error: validatedSchema.error }, 400);
    }

    // Extract API key either from Authorization header or body fallback
    const apiKey = headerApiKey || body.apiKey || body.key || body.api_key;
    if (!apiKey) {
      return eventJson({ error: "Missing telemetry apiKey" }, 401);
    }

    const rawKeyStr = String(apiKey);
    let rl = headerRl;
    if (!rl) {
      const keyHashPrefix = (await hashApiKey(rawKeyStr)).slice(0, 16);
      rl = await checkRateLimit({
        key: `event:${keyHashPrefix}`,
        limit: 500,
        windowSeconds: 60,
        shards: 8,
        shardSeed: clientIp,
      });

      if (!rl.allowed) {
        return eventJson(
          {
            error: "Telemetry rate limit exceeded (max 500 beacons/min per API key).",
            code: "RATE_LIMIT_EXCEEDED",
            retryAfterSeconds: rl.retryAfterSeconds,
          },
          429,
          {
            ...buildRateLimitHeaders(rl, { includeRetryAfter: true }),
            "X-RateLimit-Limit": String(rl.limit),
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": String(rl.resetAtEpoch),
          }
        );
      }
    }

    // Verify project via SHA-256 key hash lookup (rejects rotated/revoked keys)
    const project = await verifyTelemetryApiKey(rawKeyStr);

    if (!project) {
      return eventJson(
        { error: "Invalid, rotated, or revoked telemetry apiKey" },
        403
      );
    }

    // Apply per-project head sampling (bypassed explicitly for test crash verification)
    const forceSample = Boolean(body.forceSample || body.isTest);
    const samplingSeed = String(body.traceId || body.errorName || body.message || "").slice(0, 120);
    if (!shouldSampleEvent(project.ingestSampleRateBp, samplingSeed, forceSample)) {
      return eventJson(
        {
          success: true,
          sampledOut: true,
          ingestSampleRateBp: project.ingestSampleRateBp,
          project: project.name,
        },
        202
      );
    }

    const eventId = `err_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const idempotencyKey =
      extractIdempotencyKey(
        req.headers,
        typeof body.eventId === "string"
          ? body.eventId
          : typeof body.event_id === "string"
            ? body.event_id
            : typeof body.idempotencyKey === "string"
              ? body.idempotencyKey
              : null
      ) || undefined;

    if (idempotencyKey) {
      const claimed = await tryClaimIngestIdempotency({
        idempotencyKey,
        projectId: project.id,
        kind: "crash_event",
        eventId,
      });
      if (!claimed.fresh) {
        return eventJson(
          {
            success: true,
            deduplicated: true,
            eventId,
            project: project.name,
          },
          202
        );
      }
    }

    // Enforce tiered monthly event envelope (50k Free, 1M Pro, 5M Team, 25M Business)
    const quota = await enforceMonthlyEventQuota({
      projectId: project.id,
      userId: project.userId,
      workspaceId: project.workspaceId,
      units: 1,
    });
    if (!quota.allowed) {
      return eventJson(
        {
          error: quota.error || "Monthly event quota exceeded.",
          code: quota.code || "PLAN_EVENT_ENVELOPE_EXCEEDED",
          limit: quota.limit,
          used: quota.used,
        },
        429
      );
    }

    const rawAttachment = body.attachmentKey || body.attachmentUrl || body.attachment_url;
    let attachmentUrl: string | null = null;
    if (rawAttachment) {
      if (!isValidProjectR2ObjectKey(rawAttachment, project.id, project.userId)) {
        return eventJson(
          { error: "Invalid attachmentKey: must be a project-scoped R2 object key." },
          400
        );
      }
      attachmentUrl = rawAttachment.trim();
    }

    const countryCode = extractCountryCode(req.headers, body);
    const runtime = String(body.runtime || "node").slice(0, 50);
    const environment = String(body.environment || "production").slice(0, 50);
    const receivedAt = new Date().toISOString();

    const cfEnv = getCloudflareEnv();
    writeAnalyticsEnginePoint(
      {
        projectId: project.id,
        kind: "crash",
        dimension1: runtime,
        dimension2: environment,
        dimension3: countryCode || "XX",
        count: 1,
        metric1: rawText.length,
        metric2: validatedSchema.value.affectedUsersCount,
      },
      cfEnv
    );

    const queueMsg: CrashEventQueueMessage = {
      kind: "crash_event",
      eventId,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      project,
      body: body as Record<string, unknown>,
      validated: validatedSchema.value,
      countryCode,
      attachmentUrl,
      receivedAt,
    };

    const rateHeaders = {
      ...buildRateLimitHeaders(rl),
      "X-RateLimit-Limit": String(rl.limit),
      "X-RateLimit-Remaining": String(rl.remaining),
      "X-RateLimit-Reset": String(rl.resetAtEpoch),
    };

    const forceSync = req.nextUrl.searchParams.get("sync") === "1";
    if (cfEnv?.DEVPULSE_INGEST_QUEUE && !forceSync) {
      const enqueueRes = await sendQueueMessageWithClaimCheck({
        queue: cfEnv.DEVPULSE_INGEST_QUEUE,
        message: queueMsg,
        cfEnv,
      });
      return eventJson(
        {
          success: true,
          queued: true,
          claimChecked: enqueueRes.claimChecked,
          eventId,
          project: project.name,
        },
        202,
        rateHeaders
      );
    }

    const processed = await processCrashEvent(queueMsg, cfEnv);

    return eventJson(
      {
        success: true,
        eventId: processed.eventId,
        fingerprint: processed.fingerprint,
        occurrenceCount: processed.occurrenceCount,
        alertDispatched: processed.alertDispatched,
        githubAutoIssue: processed.githubAutoIssue,
        project: processed.projectName,
        storage: processed.storage,
      },
      201,
      rateHeaders
    );
  } catch (err: any) {
    console.error("Error ingesting telemetry event:", err);
    return withCorsHeaders(apiError(err, "Internal Server Error", 500));
  }
}

/**
 * Update error event status (unresolved | resolved | ignored) scoped to project owner
 */
export async function PATCH(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return eventJson({ error: "Unauthorized" }, 401);
    }

    const body = await req.json();
    const { eventId, eventIds, projectId, status, assignedTo } = body as {
      eventId?: string;
      eventIds?: string[];
      projectId?: string;
      status?: "unresolved" | "resolved" | "ignored" | "pending_release";
      assignedTo?: string | null;
    };

    const targetIds = Array.from(
      new Set([
        ...(eventId ? [String(eventId)] : []),
        ...(Array.isArray(eventIds) ? eventIds.map(String) : []),
      ].filter(Boolean))
    ).slice(0, 100);

    const hasValidStatus = status !== undefined && ["unresolved", "resolved", "ignored", "pending_release"].includes(status);
    const hasAssignedTo = assignedTo !== undefined;

    if (targetIds.length === 0 || !projectId || (!hasValidStatus && !hasAssignedTo)) {
      return eventJson({ error: "Invalid eventId(s), projectId, status, or assignedTo" }, 400);
    }

    // Enforce RBAC: Viewer is read-only; Maintainer/Owner can triage errors
    const access = await resolveProjectAccess(String(projectId), user);
    if (!access || !access.canWrite) {
      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        projectId: String(projectId),
        action: "crash.status_changed",
        resourceType: "error_event",
        resourceId: targetIds[0],
        status: "denied",
        headers: req.headers,
        metadata: { targetStatus: status ?? null, count: targetIds.length, role: access?.role || "none" },
      });
      return eventJson(
        { error: "Forbidden: Viewer role cannot modify crash statuses." },
        403
      );
    }

    const cleanAssignee =
      hasAssignedTo ? (assignedTo ? String(assignedTo).trim().slice(0, 80) || null : null) : undefined;

    await db
      .update(errorEvents)
      .set({
        ...(hasValidStatus ? { status } : {}),
        ...(hasAssignedTo ? { assignedTo: cleanAssignee } : {}),
      })
      .where(and(inArray(errorEvents.id, targetIds), eq(errorEvents.projectId, projectId)));

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: access.project.organizationId,
      projectId: access.project.id,
      action: targetIds.length > 1 ? "crash.bulk_triage" : "crash.status_changed",
      resourceType: "error_event",
      resourceId: targetIds[0],
      headers: req.headers,
      metadata: {
        updatedCount: targetIds.length,
        ...(hasValidStatus ? { status } : {}),
        ...(hasAssignedTo ? { assignedTo: cleanAssignee ?? null } : {}),
      },
    });

    return eventJson({
      success: true,
      eventId: targetIds[0],
      eventIds: targetIds,
      updatedCount: targetIds.length,
      ...(hasValidStatus ? { status } : {}),
      ...(hasAssignedTo ? { assignedTo: cleanAssignee ?? null } : {}),
    }, 200);
  } catch (err: any) {
    console.error("PATCH /api/v1/event error:", err);
    return withCorsHeaders(apiError(err, "Failed to update event status", 500));
  }
}
