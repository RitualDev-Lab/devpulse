import { NextRequest, NextResponse } from "next/server";
import { hashApiKey, verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { parseOtlpTracePayload } from "@/lib/traces/otlp-parser";
import { extractTraceIdFromHeadersOrBody } from "@/lib/traces/traceparent";
import { getCloudflareEnv, writeAnalyticsEngineBatch } from "@/lib/cloudflare/env";
import { processOtlpTraces } from "@/lib/ingest/processors";
import {
  extractIdempotencyKey,
  sendQueueMessageWithClaimCheck,
} from "@/lib/ingest/claim-check";
import { readBoundedRequestText } from "@/lib/validation/event-ingest";
import { enforceMonthlyEventQuota } from "@/lib/billing/meter";
import type { OtlpTracesQueueMessage } from "@/lib/ingest/types";

export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, x-devpulse-key",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * POST /api/v1/ingest/otlp/traces
 * OpenTelemetry OTLP/HTTP JSON trace collector endpoint.
 * Enqueues onto Cloudflare Queues (`DEVPULSE_INGEST_QUEUE`) when bound for <20ms ingestion,
 * or persists directly to Turso in Node/local environments.
 */
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const rawKey =
      authHeader?.replace(/^Bearer\s+/i, "") ||
      req.headers.get("x-devpulse-key") ||
      "";

    if (!rawKey.trim()) {
      return NextResponse.json(
        { error: "Missing DevPulse telemetry API key (Authorization: Bearer <key>)" },
        { status: 401, headers: CORS_HEADERS }
      );
    }

    const keyHashPrefix = (await hashApiKey(rawKey)).slice(0, 16);
    const rl = await checkRateLimit({
      key: `otlp:${keyHashPrefix}`,
      limit: 600,
      windowSeconds: 60,
      shards: 8,
      shardSeed: getClientIp(req.headers),
    });
    const rlHeaders = buildRateLimitHeaders(rl);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "OTLP trace rate limit exceeded", retryAfterSeconds: rl.retryAfterSeconds },
        { status: 429, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }

    const bounded = await readBoundedRequestText(req, 2 * 1024 * 1024, {
      maxCompressedBytes: 512 * 1024,
    });
    if (!bounded.ok) {
      return NextResponse.json(
        { error: bounded.error },
        { status: bounded.status, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }

    const project = await verifyTelemetryApiKey(rawKey);
    if (!project) {
      return NextResponse.json(
        { error: "Invalid or revoked telemetry API key" },
        { status: 403, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }

    let body: unknown;
    try {
      body = bounded.text ? JSON.parse(bounded.text) : {};
    } catch {
      return NextResponse.json(
        { error: "Invalid OTLP JSON payload" },
        { status: 400, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }

    const rawTraces = parseOtlpTracePayload(body);
    const headerTraceId = extractTraceIdFromHeadersOrBody(req.headers, null);
    const traces = headerTraceId
      ? rawTraces.map((tr) => ({
          ...tr,
          traceId: tr.traceId || headerTraceId,
          spans: tr.spans.map((sp) => ({ ...sp, traceId: sp.traceId || headerTraceId })),
        }))
      : rawTraces;
    if (traces.length === 0) {
      return NextResponse.json(
        { partialSuccess: { rejectedSpans: 0 } },
        { status: 200, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }

    const quota = await enforceMonthlyEventQuota({
      projectId: project.id,
      userId: project.userId,
      workspaceId: project.workspaceId,
      units: Math.max(1, traces.length),
    });
    if (!quota.allowed) {
      return NextResponse.json(
        {
          error: quota.error || "Monthly event envelope exceeded",
          code: quota.code || "PLAN_EVENT_ENVELOPE_EXCEEDED",
        },
        { status: 429, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }

    const cfEnv = getCloudflareEnv();
    writeAnalyticsEngineBatch(
      traces.map((tr) => ({
        projectId: project.id,
        kind: "otlp_trace" as const,
        dimension1: tr.serviceName || "unknown",
        dimension2: tr.status || "unset",
        dimension3: tr.httpRoute || "",
        count: 1,
        metric1: tr.spanCount,
        metric2: tr.durationMs || 0,
      })),
      cfEnv
    );

    const idempotencyKey =
      extractIdempotencyKey(req.headers, traces[0]?.traceId || null) || undefined;
    const queueMsg: OtlpTracesQueueMessage = {
      kind: "otlp_traces",
      projectId: project.id,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      traces: traces.slice(0, 20),
      receivedAt: new Date().toISOString(),
    };

    const forceSync = req.nextUrl.searchParams.get("sync") === "1";
    if (cfEnv?.DEVPULSE_INGEST_QUEUE && !forceSync) {
      const enqueueRes = await sendQueueMessageWithClaimCheck({
        queue: cfEnv.DEVPULSE_INGEST_QUEUE,
        message: queueMsg,
        cfEnv,
      });
      return NextResponse.json(
        {
          partialSuccess: { rejectedSpans: 0 },
          queued: true,
          claimChecked: enqueueRes.claimChecked,
          queuedTraces: queueMsg.traces.length,
        },
        { status: 202, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }

    const res = await processOtlpTraces(queueMsg);
    return NextResponse.json(
      {
        partialSuccess: {},
        ingestedTraces: res.tracesCount,
        ingestedSpans: res.spansStored,
      },
      { status: 200, headers: { ...CORS_HEADERS, ...rlHeaders } }
    );
  } catch (err) {
    console.error("POST /api/v1/ingest/otlp/traces error:", err);
    return NextResponse.json(
      { error: "Failed to ingest OTLP traces" },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
