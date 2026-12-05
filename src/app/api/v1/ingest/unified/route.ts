import { NextRequest } from "next/server";
import { db } from "@/db";
import { errorEvents, structuredLogs } from "@/db/schema";
import { verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { recordAuditEvent } from "@/lib/security/audit";
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { scrubTelemetryValue } from "@/lib/security/ingest-scrub";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";
import { devpulseMetrics, extractOrCreateRequestId } from "@/lib/telemetry/otel";
import { readBoundedRequestText } from "@/lib/validation/event-ingest";

export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return corsPreflightResponse("POST, OPTIONS");
}

const ALLOWED_SOURCES = new Set(["agentshield", "dbshield", "poly"]);

export interface UnifiedSecurityEventInput {
  source: "agentshield" | "dbshield" | "poly";
  eventType: string;
  severity?: "critical" | "high" | "medium" | "low" | "info";
  action: string;
  projectId?: string;
  actor?: string;
  target?: string;
  framework?: string;
  metadata?: Record<string, unknown>;
  timestamp?: string;
}

export async function POST(req: NextRequest) {
  const requestId = extractOrCreateRequestId(req.headers);
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return corsJsonResponse(
      { error: "Missing Authorization Bearer telemetry key" },
      401,
      { "X-Request-Id": requestId }
    );
  }

  const clientIp = getClientIp(req.headers);
  const rl = await checkRateLimit({
    key: `unified:${clientIp}`,
    limit: 300,
    windowSeconds: 60,
    shards: 8,
    shardSeed: clientIp,
  });
  const rlHeaders = buildRateLimitHeaders(rl);
  if (!rl.allowed) {
    return corsJsonResponse(
      { error: "Rate limit exceeded" },
      429,
      { "X-Request-Id": requestId, ...rlHeaders }
    );
  }

  const bounded = await readBoundedRequestText(req, 1024 * 1024, {
    maxCompressedBytes: 512 * 1024,
  });
  if (!bounded.ok) {
    return corsJsonResponse(
      { error: bounded.error },
      bounded.status,
      { "X-Request-Id": requestId, ...rlHeaders }
    );
  }

  const project = await verifyTelemetryApiKey(token);
  if (!project) {
    return corsJsonResponse(
      { error: "Invalid telemetry key" },
      403,
      { "X-Request-Id": requestId, ...rlHeaders }
    );
  }

  let body: { events?: UnifiedSecurityEventInput[] } | UnifiedSecurityEventInput | null = null;
  try {
    body = bounded.text ? JSON.parse(bounded.text) : null;
  } catch {
    return corsJsonResponse(
      { error: "Invalid JSON payload" },
      400,
      { "X-Request-Id": requestId, ...rlHeaders }
    );
  }
  const rawEvents = Array.isArray((body as { events?: UnifiedSecurityEventInput[] })?.events)
    ? (body as { events: UnifiedSecurityEventInput[] }).events
    : body && "source" in body
      ? [body]
      : [];

  if (rawEvents.length === 0 || rawEvents.length > 100) {
    return corsJsonResponse(
      { error: "Provide between 1 and 100 unified security events" },
      400,
      { "X-Request-Id": requestId }
    );
  }

  let accepted = 0;
  for (const rawEvt of rawEvents) {
    if (!rawEvt || !ALLOWED_SOURCES.has(rawEvt.source) || !rawEvt.eventType || !rawEvt.action) {
      continue;
    }
    const evt = scrubTelemetryValue(rawEvt) as UnifiedSecurityEventInput;
    const sev = evt.severity || "info";
    const nowMs = Date.now();
    const tsIso = evt.timestamp || new Date(nowMs).toISOString();

    await db.insert(structuredLogs).values({
      id: `ulog_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
      projectId: project.id,
      level: sev === "critical" ? "fatal" : sev === "high" ? "error" : sev === "medium" ? "warn" : "info",
      serviceName: evt.source,
      message: `[${evt.source}] ${evt.eventType} (${evt.action})${evt.target ? ` -> ${evt.target}` : ""}`,
      labelsJson: JSON.stringify({
        source: evt.source,
        eventType: evt.eventType,
        action: evt.action,
        framework: evt.framework || null,
        metadata: evt.metadata || {},
      }).slice(0, 4000),
      timestampMs: nowMs,
      timestampIso: tsIso,
    });

    if (sev === "critical" || sev === "high") {
      await db.insert(errorEvents).values({
        id: `uevt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        projectId: project.id,
        errorName: `${evt.source}:${evt.eventType}`,
        message: `Policy ${evt.action} by ${evt.actor || "system"} on ${evt.target || "resource"}`,
        runtime: evt.source,
        platform: "security-plane",
        errorCategory: "security",
      });
    }

    await recordAuditEvent({
      userId: project.userId,
      actorUsername: evt.actor || evt.source,
      organizationId: project.organizationId,
      workspaceId: project.workspaceId,
      projectId: project.id,
      action: `${evt.source}.${evt.eventType}`,
      resourceType: evt.framework || "security_policy",
      resourceId: evt.target || null,
      status: evt.action.toUpperCase() === "BLOCKED" ? "denied" : "success",
      headers: req.headers,
      metadata: { severity: sev, ...evt.metadata },
    });

    devpulseMetrics.inc("devpulse_unified_security_events_total", {
      source: evt.source,
      severity: sev,
    });
    accepted++;
  }

  return corsJsonResponse(
    { accepted, projectId: project.id, requestId },
    202,
    { "X-Request-Id": requestId, ...rlHeaders }
  );
}
