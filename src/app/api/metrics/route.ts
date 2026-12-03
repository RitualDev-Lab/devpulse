import { NextRequest, NextResponse } from "next/server";
import { devpulseMetrics, extractOrCreateRequestId } from "@/lib/telemetry/otel";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const requestId = extractOrCreateRequestId(req.headers);
  devpulseMetrics.inc("devpulse_metrics_scrapes_total");
  const body = devpulseMetrics.toPrometheus();

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "X-Request-Id": requestId,
      "Cache-Control": "no-store",
    },
  });
}
