import { NextRequest, NextResponse } from "next/server";
import { hashApiKey, verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { buildRateLimitHeaders, checkRateLimit } from "@/lib/security/rate-limit";
import { parseLokiOrStructuredLogs } from "@/lib/logs/loki-parser";
import { getCloudflareEnv, writeAnalyticsEnginePoint } from "@/lib/cloudflare/env";
import { processLokiLogsBatch } from "@/lib/ingest/processors";
import { readBoundedRequestText } from "@/lib/validation/event-ingest";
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
    const rl = await checkRateLimit({ key: `loki:${prefix}`, limit: 1200, windowSeconds: 60 });
    const rlHeaders = buildRateLimitHeaders(rl);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Log rate limit exceeded" },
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
        { error: "Invalid telemetry API key" },
        { status: 403, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }

    let body: unknown;
    try {
      body = bounded.text ? JSON.parse(bounded.text) : {};
    } catch {
      return NextResponse.json(
        { error: "Invalid Loki JSON payload" },
        { status: 400, headers: { ...CORS_HEADERS, ...rlHeaders } }
      );
    }
    const entries = parseLokiOrStructuredLogs(body).slice(0, 200);
    if (entries.length === 0) {
      return new NextResponse(null, { status: 204, headers: { ...CORS_HEADERS, ...rlHeaders } });
    }

    const cfEnv = getCloudflareEnv();
    writeAnalyticsEnginePoint(
      {
        projectId: project.id,
        kind: "loki_log",
        dimension1: entries[0]?.serviceName || "app",
        dimension2: entries[0]?.level || "info",
        dimension3: entries[0]?.traceId || "",
        count: entries.length,
        metric1: entries.filter((e) => e.level === "error" || e.level === "fatal").length,
      },
      cfEnv
    );

    const queueMsg: LokiLogsQueueMessage = {
      kind: "loki_logs",
      projectId: project.id,
      entries,
      receivedAt: new Date().toISOString(),
    };

    const forceSync = req.nextUrl.searchParams.get("sync") === "1";
    if (cfEnv?.DEVPULSE_INGEST_QUEUE && !forceSync) {
      await cfEnv.DEVPULSE_INGEST_QUEUE.send(queueMsg, { contentType: "json" });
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
