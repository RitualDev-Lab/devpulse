import { NextRequest, NextResponse } from "next/server";
import { hashApiKey, verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { parseLokiOrStructuredLogs } from "@/lib/logs/loki-parser";
import { extractTraceIdFromHeadersOrBody } from "@/lib/traces/traceparent";
import { getCloudflareEnv, writeAnalyticsEngineBatch } from "@/lib/cloudflare/env";
import { processLokiLogsBatch } from "@/lib/ingest/processors";
import {
  extractIdempotencyKey,
  sendQueueMessageWithClaimCheck,
} from "@/lib/ingest/claim-check";
import { readBoundedRequestBytes, readBoundedRequestText } from "@/lib/validation/event-ingest";
import { enforceMonthlyEventQuota } from "@/lib/billing/meter";
import { decodeLokiPushProtobuf, LokiBinaryLimitError } from "@/lib/logs/loki-protobuf";
import type { LokiLogsQueueMessage } from "@/lib/ingest/types";

export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Scope-OrgID",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * POST /api/v1/loki/api/v1/push
 * Grafana Loki-compatible Push API endpoint for Promtail, Vector, Winston, Pino & SDK logs.
 * Enqueues onto Cloudflare Queues (`DEVPULSE_INGEST_QUEUE`) when bound, or batch-inserts directly.
 */
export async function POST(req: NextRequest) {
  try {
    const rawKey =
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
      req.headers.get("x-devpulse-key") ||
      "";

    if (!rawKey.trim()) {
      return NextResponse.json(
        { error: "Missing telemetry API key" },
        { status: 401, headers: CORS_HEADERS }
      );
    }

    const prefix = (await hashApiKey(rawKey)).slice(0, 16);
    const rl = await checkRateLimit({
      key: `loki:${prefix}`,
      limit: 1200,
      windowSeconds: 60,
      shards: 8,
      shardSeed: getClientIp(req.headers),
    });
    const rlHeaders = buildRateLimitHeaders(rl);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Log rate limit exceeded" },
        { status: 429, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }

    const contentType = (req.headers.get("content-type") || "").toLowerCase();
    const contentEncoding = (req.headers.get("content-encoding") || "").toLowerCase();
    const isProtobuf =
      contentType.includes("application/x-protobuf") ||
      contentType.includes("application/protobuf") ||
      contentEncoding.includes("snappy");

    let body: unknown;
    let project: Awaited<ReturnType<typeof verifyTelemetryApiKey>>;

    if (isProtobuf) {
      const boundedBytes = await readBoundedRequestBytes(req, 512 * 1024);
      if (!boundedBytes.ok) {
        return NextResponse.json(
          { error: boundedBytes.error },
          { status: boundedBytes.status, headers: { ...CORS_HEADERS, ...rlHeaders } }
        );
      }

      project = await verifyTelemetryApiKey(rawKey);
      if (!project) {
        return NextResponse.json(
          { error: "Invalid telemetry API key" },
          { status: 403, headers: { ...CORS_HEADERS, ...rlHeaders } }
        );
      }

      try {
        body = decodeLokiPushProtobuf(boundedBytes.bytes, {
          snappy: contentEncoding.includes("snappy") || contentType.includes("x-protobuf") ? undefined : false,
          maxDecompressedBytes: 2 * 1024 * 1024,
        });
      } catch (err) {
        const status = err instanceof LokiBinaryLimitError ? 413 : 400;
        return NextResponse.json(
          { error: err instanceof Error ? err.message : "Invalid Loki Snappy/Protobuf payload" },
          { status, headers: { ...CORS_HEADERS, ...rlHeaders } }
        );
      }
    } else {
      const bounded = await readBoundedRequestText(req, 2 * 1024 * 1024, {
        maxCompressedBytes: 512 * 1024,
      });
      if (!bounded.ok) {
        return NextResponse.json(
          { error: bounded.error },
          { status: bounded.status, headers: { ...CORS_HEADERS, ...rlHeaders } }
        );
      }

      project = await verifyTelemetryApiKey(rawKey);
      if (!project) {
        return NextResponse.json(
          { error: "Invalid telemetry API key" },
          { status: 403, headers: { ...CORS_HEADERS, ...rlHeaders } }
        );
      }

      try {
        body = bounded.text ? JSON.parse(bounded.text) : {};
      } catch {
        return NextResponse.json(
          { error: "Invalid Loki JSON payload" },
          { status: 400, headers: { ...CORS_HEADERS, ...rlHeaders } }
        );
      }
    }

    const headerTraceId = extractTraceIdFromHeadersOrBody(req.headers, null);
    const entries = parseLokiOrStructuredLogs(body)
      .slice(0, 200)
      .map((entry) => ({
        ...entry,
        traceId: entry.traceId || headerTraceId || null,
      }));
    if (entries.length === 0) {
      return new NextResponse(null, { status: 204, headers: { ...CORS_HEADERS, ...rlHeaders } });
    }

    const quota = await enforceMonthlyEventQuota({
      projectId: project.id,
      userId: project.userId,
      workspaceId: project.workspaceId,
      units: entries.length,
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
      entries.map((e) => ({
        projectId: project!.id,
        kind: "loki_log" as const,
        dimension1: e.serviceName || "app",
        dimension2: e.level || "info",
        dimension3: e.traceId || "",
        count: 1,
        metric1: e.level === "error" || e.level === "fatal" ? 1 : 0,
      })),
      cfEnv
    );

    const idempotencyKey = extractIdempotencyKey(req.headers, headerTraceId || null) || undefined;
    const queueMsg: LokiLogsQueueMessage = {
      kind: "loki_logs",
      projectId: project.id,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      entries,
      receivedAt: new Date().toISOString(),
    };

    const forceSync = req.nextUrl.searchParams.get("sync") === "1";
    if (cfEnv?.DEVPULSE_INGEST_QUEUE && !forceSync) {
      await sendQueueMessageWithClaimCheck({
        queue: cfEnv.DEVPULSE_INGEST_QUEUE,
        message: queueMsg,
        cfEnv,
      });
      return new NextResponse(null, { status: 204, headers: { ...CORS_HEADERS, ...rlHeaders } });
    }

    await processLokiLogsBatch([queueMsg], cfEnv);
    return new NextResponse(null, { status: 204, headers: { ...CORS_HEADERS, ...rlHeaders } });
  } catch (err) {
    console.error("POST /api/v1/loki/api/v1/push error:", err);
    return NextResponse.json(
      { error: "Failed to ingest Loki logs" },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
