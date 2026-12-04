import { NextRequest, NextResponse } from "next/server";
import { hashApiKey, verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { parseOtlpTracePayload } from "@/lib/traces/otlp-parser";
import { getCloudflareEnv, writeAnalyticsEnginePoint } from "@/lib/cloudflare/env";
import { processOtlpTraces } from "@/lib/ingest/processors";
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
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "OTLP trace rate limit exceeded", retryAfterSeconds: rl.retryAfterSeconds },
        { status: 429, headers: CORS_HEADERS }
      );
    }

    const project = await verifyTelemetryApiKey(rawKey);
    if (!project) {
      return NextResponse.json(
        { error: "Invalid or revoked telemetry API key" },
        { status: 403, headers: CORS_HEADERS }
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid OTLP JSON payload" },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const traces = parseOtlpTracePayload(body);
    if (traces.length === 0) {
      return NextResponse.json(
        { partialSuccess: { rejectedSpans: 0 } },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    const cfEnv = getCloudflareEnv();
    const totalSpans = traces.reduce((acc, t) => acc + t.spanCount, 0);
    writeAnalyticsEnginePoint(
      {
        projectId: project.id,
        kind: "otlp_trace",
        dimension1: traces[0]?.serviceName || "unknown",
        dimension2: traces[0]?.status || "unset",
        dimension3: traces[0]?.httpRoute || "",
        count: traces.length,
        metric1: totalSpans,
        metric2: traces[0]?.durationMs || 0,
      },
      cfEnv
    );

    const queueMsg: OtlpTracesQueueMessage = {
      kind: "otlp_traces",
      projectId: project.id,
      traces: traces.slice(0, 20),
      receivedAt: new Date().toISOString(),
    };

    const forceSync = req.nextUrl.searchParams.get("sync") === "1";
    if (cfEnv?.DEVPULSE_INGEST_QUEUE && !forceSync) {
      await cfEnv.DEVPULSE_INGEST_QUEUE.send(queueMsg, { contentType: "json" });
      return NextResponse.json(
        { partialSuccess: { rejectedSpans: 0 }, queued: true, queuedTraces: queueMsg.traces.length },
        { status: 202, headers: CORS_HEADERS }
      );
    }

    const res = await processOtlpTraces(queueMsg);
    return NextResponse.json(
      {
        partialSuccess: {},
        ingestedTraces: res.tracesCount,
        ingestedSpans: res.spansStored,
      },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (err) {
    console.error("POST /api/v1/ingest/otlp/traces error:", err);
    return NextResponse.json(
      { error: "Failed to ingest OTLP traces" },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
