import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { insertUnifiedEvents } from "@/lib/events/store";
import type { UnifiedEvent } from "@/lib/events/contract";
import { verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { buildRateLimitHeaders, checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { readBoundedRequestText } from "@/lib/validation/event-ingest";
import { parseOtlpHostMetricsPayload } from "@/lib/telemetry/otlp-metrics";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const rawKey =
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
      req.headers.get("x-devpulse-key")?.trim() ||
      "";
    if (!rawKey) {
      return NextResponse.json({ error: "Missing DevPulse telemetry API key" }, { status: 401 });
    }

    const rl = await checkRateLimit({
      key: `otlp_metrics:${getClientIp(req.headers)}`,
      limit: 600,
      windowSeconds: 60,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "OTLP metrics rate limit exceeded" },
        { status: 429, headers: buildRateLimitHeaders(rl) }
      );
    }

    const bounded = await readBoundedRequestText(req, 1024 * 1024);
    if (!bounded.ok) {
      return NextResponse.json({ error: bounded.error }, { status: bounded.status });
    }

    const project = await verifyTelemetryApiKey(rawKey);
    if (!project) {
      return NextResponse.json({ error: "Invalid or revoked telemetry API key" }, { status: 403 });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(bounded.text);
    } catch {
      return NextResponse.json({ error: "Invalid OTLP metrics JSON payload" }, { status: 400 });
    }

    const samples = parseOtlpHostMetricsPayload(payload);
    if (samples.length === 0) {
      return NextResponse.json({ accepted: 0, message: "No system.* or container.* metrics found" }, { status: 202 });
    }

    await ensurePhase4Schema().catch(() => {});

    const unifiedBatch: UnifiedEvent[] = samples.slice(0, 100).map((s) => ({
      id: `hm_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
      kind: "custom",
      name: `hostmetric:${s.metricName}`,
      occurredAt: s.timestampIso,
      visitorId: s.hostName,
      path: s.containerName || s.hostName,
      release: null,
      environment: s.osType,
      amountMinor: null,
      currency: null,
      properties: {
        hostName: s.hostName,
        ...(s.containerName ? { containerName: s.containerName } : {}),
        osType: s.osType,
        metricName: s.metricName,
        value: s.value,
        unit: s.unit,
      },
    }));

    await insertUnifiedEvents(client, project.id, unifiedBatch);
    return NextResponse.json({ accepted: unifiedBatch.length }, { status: 202 });
  } catch (err) {
    console.error("POST /api/v1/ingest/otlp/metrics error:", err);
    return NextResponse.json({ error: "Failed to ingest OTLP hostmetrics" }, { status: 500 });
  }
}
