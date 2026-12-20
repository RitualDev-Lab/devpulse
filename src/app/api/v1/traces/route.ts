import { NextRequest, NextResponse } from "next/server";
import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { errorEvents, otelSpans, otelTraces } from "@/db/schema";
import { parseOtlpTracePayload } from "@/lib/traces/otlp-parser";
import { isClickHouseScaleReadEnabled } from "@/db/enterprise-adapter";
import { readScaleTraces, readScaleTraceSpans } from "@/lib/analytics/clickhouse-reads";
import {
  resolveTenantContext,
  tenantErrorResponse,
  withTenant,
} from "@/lib/security/tenant";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const traceId = req.nextUrl.searchParams.get("traceId");
    const resolved = await resolveTenantContext(req, { allowApiKey: true, allowDemo: true });
    if (!resolved.ok) return resolved.response;

    return await withTenant(resolved.tenant, async ({ tenant, db: tenantDb, projectWhere, assertOwned }) => {
      const chOrgId = tenant.organizationId || "default";
      if (traceId) {
        if (isClickHouseScaleReadEnabled()) {
          const chSpans = await readScaleTraceSpans({
            organizationId: chOrgId,
            projectId: tenant.projectId,
            traceId,
          }).catch(() => null);
          if (chSpans && chSpans.length > 0) {
            return NextResponse.json({
              source: "clickhouse",
              trace: {
                id: `ch_${traceId}`,
                traceId,
                serviceName: chSpans[0].serviceName,
                rootSpanName: chSpans[0].spanName,
                status: chSpans.some((s) => s.statusCode === "ERROR") ? "error" : "ok",
                spanCount: chSpans.length,
                durationMs: Math.max(...chSpans.map((s) => s.durationMs)),
                startedAt: new Date(chSpans[0].startTimeMs).toISOString(),
              },
              spans: chSpans,
              linkedErrors: [],
            });
          }
        }
        const [[trace], spans, linkedErrors] = await Promise.all([
          tenantDb
            .select()
            .from(otelTraces)
            .where(projectWhere(otelTraces.projectId, eq(otelTraces.traceId, traceId)))
            .limit(1),
          tenantDb
            .select()
            .from(otelSpans)
            .where(projectWhere(otelSpans.projectId, eq(otelSpans.traceId, traceId)))
            .orderBy(asc(otelSpans.startTimeMs))
            .limit(200),
          tenantDb
            .select({
              id: errorEvents.id,
              projectId: errorEvents.projectId,
              errorName: errorEvents.errorName,
              message: errorEvents.message,
              runtime: errorEvents.runtime,
              version: errorEvents.version,
              routePath: errorEvents.routePath,
              createdAt: errorEvents.createdAt,
            })
            .from(errorEvents)
            .where(projectWhere(errorEvents.projectId, eq(errorEvents.traceId, traceId)))
            .limit(10),
        ]);

        assertOwned(trace, { allowNull: true });
        for (const s of spans) assertOwned(s);
        for (const e of linkedErrors) assertOwned(e);

        return NextResponse.json({
          trace: trace || null,
          spans,
          linkedErrors,
        });
      }

      if (isClickHouseScaleReadEnabled()) {
        const chTraces = await readScaleTraces({
          organizationId: chOrgId,
          projectId: tenant.projectId,
          limit: 40,
        }).catch(() => null);
        if (chTraces && chTraces.length > 0) {
          return NextResponse.json({ source: "clickhouse", traces: chTraces });
        }
      }

      const traces = await tenantDb
        .select()
        .from(otelTraces)
        .where(projectWhere(otelTraces.projectId))
        .orderBy(desc(otelTraces.startedAt))
        .limit(40);

      for (const t of traces) assertOwned(t);
      void tenant;
      return NextResponse.json({ traces });
    });
  } catch (err) {
    const tErr = tenantErrorResponse(err);
    if (tErr) return tErr;
    console.error("GET /api/v1/traces error:", err);
    return NextResponse.json({ error: "Failed to load distributed traces" }, { status: 500 });
  }
}

/**
 * POST /api/v1/traces
 * Sends an interactive sample distributed trace (API Gateway -> Auth -> Postgres -> Stripe)
 * so developers can verify flame graph rendering immediately.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const projectId = String(body.projectId || "");
    const resolved = await resolveTenantContext(req, {
      explicitProjectId: projectId,
      requireWrite: true,
      allowDemo: false,
    });
    if (!resolved.ok) return resolved.response;
    const access = resolved.tenant;

    const traceId = crypto.randomUUID().replace(/-/g, "");
    const t0 = Date.now() - 420;
    const rootId = "spn_root_0001";
    const authId = "spn_auth_0002";
    const dbId = "spn_pg_0003";
    const stripeId = "spn_pay_0004";

    const parsed = parseOtlpTracePayload({
      traceId,
      spans: [
        {
          spanId: rootId,
          serviceName: `${access.project.slug}-web`,
          spanName: "POST /api/checkout",
          kind: "SERVER",
          startTimeMs: t0,
          endTimeMs: t0 + 384,
          status: "ERROR",
          attributes: {
            "http.request.method": "POST",
            "http.route": "/api/checkout",
            "http.response.status_code": 502,
          },
        },
        {
          spanId: authId,
          parentSpanId: rootId,
          serviceName: "auth-edge",
          spanName: "verifySessionJwt",
          kind: "CLIENT",
          startTimeMs: t0 + 12,
          endTimeMs: t0 + 48,
          status: "OK",
          attributes: { "auth.provider": "saml_sso" },
        },
        {
          spanId: dbId,
          parentSpanId: rootId,
          serviceName: "turso-db",
          spanName: "SELECT * FROM workspaces WHERE id = ?",
          kind: "CLIENT",
          startTimeMs: t0 + 52,
          endTimeMs: t0 + 128,
          status: "OK",
          attributes: { "db.system": "sqlite", "db.statement": "SELECT * FROM workspaces WHERE id = ?" },
        },
        {
          spanId: stripeId,
          parentSpanId: rootId,
          serviceName: "billing-worker",
          spanName: "stripe.paymentIntents.create",
          kind: "CLIENT",
          startTimeMs: t0 + 135,
          endTimeMs: t0 + 376,
          status: "ERROR",
          statusMessage: "Upstream gateway timeout after 241ms",
          attributes: { "rpc.service": "StripeAPI", "error.type": "GatewayTimeout" },
        },
      ],
    });

    const tr = parsed[0];
    await db.insert(otelTraces).values({
      id: `trc_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      projectId,
      traceId: tr.traceId,
      serviceName: tr.serviceName,
      rootSpanName: tr.rootSpanName,
      status: tr.status,
      spanCount: tr.spanCount,
      durationMs: tr.durationMs,
      startedAt: tr.startedAt,
      httpMethod: tr.httpMethod,
      httpRoute: tr.httpRoute,
      httpStatusCode: tr.httpStatusCode,
    });

    await db.insert(otelSpans).values(
      tr.spans.map((sp) => ({
        id: `spn_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        projectId,
        traceId: sp.traceId,
        spanId: sp.spanId,
        parentSpanId: sp.parentSpanId,
        serviceName: sp.serviceName,
        spanName: sp.spanName,
        kind: sp.kind,
        statusCode: sp.statusCode,
        statusMessage: sp.statusMessage,
        startTimeMs: sp.startTimeMs,
        endTimeMs: sp.endTimeMs,
        durationMs: sp.durationMs,
        attributesJson: JSON.stringify(sp.attributes),
        eventsJson: null,
      }))
    );

    return NextResponse.json({ success: true, traceId: tr.traceId }, { status: 201 });
  } catch (err) {
    console.error("POST /api/v1/traces error:", err);
    return NextResponse.json({ error: "Failed to record sample trace" }, { status: 500 });
  }
}
