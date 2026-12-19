import { NextRequest, NextResponse } from "next/server";
import { client, dbBackend, storageMode, rlsEnforced } from "@/db";
import { checkEnterpriseStorageHealth } from "@/db/enterprise-adapter";
import { devpulseMetrics, extractOrCreateRequestId, parseTraceparent, formatTraceparent } from "@/lib/telemetry/otel";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const requestId = extractOrCreateRequestId(req.headers);
  const { traceId } = parseTraceparent(req.headers.get("traceparent"));
  const traceparent = formatTraceparent(traceId, requestId.replace(/[^0-9a-f]/g, "").padEnd(16, "0").slice(0, 16));

  let databaseHealthy = false;
  let dbError: string | undefined;
  try {
    await client.execute("SELECT 1");
    databaseHealthy = true;
  } catch (err) {
    dbError = err instanceof Error ? err.message : String(err);
  }

  const enterpriseHealth = await checkEnterpriseStorageHealth();
  const clickhouseRequired = storageMode === "scale" && enterpriseHealth.clickhouseConfigured;
  const clickhouseOk = !clickhouseRequired || enterpriseHealth.clickhouseHealthy === true;

  const encryptionConfigured = Boolean(
    process.env.SECRET_ENCRYPTION_KEY?.trim() || process.env.ENCRYPTION_MASTER_KEY?.trim()
  );
  const allReady = databaseHealthy && clickhouseOk;
  const status = allReady ? 200 : 503;

  devpulseMetrics.inc("devpulse_http_requests_total", {
    route: "/api/readyz",
    status: String(status),
  });

  return NextResponse.json(
    {
      status: allReady ? "ready" : "not_ready",
      service: "devpulse",
      requestId,
      storageMode,
      databaseBackend: dbBackend,
      postgresRlsEnforced: rlsEnforced,
      dependencies: {
        database: databaseHealthy,
        clickhouse: enterpriseHealth.clickhouseHealthy,
        encryptionKeyConfigured: encryptionConfigured,
      },
      ...(dbError ? { error: dbError } : {}),
      timestamp: new Date().toISOString(),
    },
    {
      status,
      headers: {
        "X-Request-Id": requestId,
        traceparent,
        "Cache-Control": "no-store",
      },
    }
  );
}
