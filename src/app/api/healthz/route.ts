import { NextRequest, NextResponse } from "next/server";
import { devpulseMetrics, extractOrCreateRequestId, parseTraceparent, formatTraceparent } from "@/lib/telemetry/otel";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const requestId = extractOrCreateRequestId(req.headers);
  const { traceId } = parseTraceparent(req.headers.get("traceparent"));
  const traceparent = formatTraceparent(traceId, requestId.replace(/[^0-9a-f]/g, "").padEnd(16, "0").slice(0, 16));
  devpulseMetrics.inc("devpulse_http_requests_total", { route: "/api/healthz", status: "200" });

  return NextResponse.json(
    {
      status: "healthy",
      service: "devpulse",
      requestId,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "X-Request-Id": requestId,
        traceparent,
        "Cache-Control": "no-store",
      },
    }
  );
}
