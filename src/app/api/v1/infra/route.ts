import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { isClickHouseScaleReadEnabled } from "@/db/enterprise-adapter";
import { getCurrentUser } from "@/lib/auth";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { resolveProjectAccess } from "@/lib/security/rbac";
import {
  aggregateHostMetricsToNodes,
  buildDemoInfraNodes,
  type NormalizedHostMetricSample,
} from "@/lib/telemetry/otlp-metrics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    const isDemo = req.nextUrl.searchParams.get("demo") === "1";

    if (isDemo && (!projectId || isPublicDemoProject(projectId))) {
      const nodes = buildDemoInfraNodes();
      return NextResponse.json({
        storageEngine: "demo",
        nodes,
        summary: {
          hostCount: nodes.length,
          totalContainers: nodes.reduce((a, n) => a + n.containerCount, 0),
          warningHosts: nodes.filter((n) => n.status !== "healthy").length,
        },
      });
    }

    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    if (!isPublicDemoProject(projectId)) {
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const res = await client
      .execute({
        sql: `SELECT name, visitor_id, path, environment, properties_json, occurred_at
          FROM unified_events
          WHERE project_id = ? AND kind = 'custom' AND name LIKE 'hostmetric:%'
          ORDER BY occurred_at DESC
          LIMIT 300`,
        args: [projectId],
      })
      .catch(() => ({ rows: [] as Array<Record<string, unknown>> }));

    const samples: NormalizedHostMetricSample[] = [];
    for (const row of res.rows) {
      try {
        const props = row.properties_json ? JSON.parse(String(row.properties_json)) : {};
        const value = Number(props.value);
        if (!Number.isFinite(value)) continue;
        samples.push({
          hostName: String(props.hostName || row.visitor_id || "unknown-host"),
          containerName: props.containerName ? String(props.containerName) : null,
          osType: String(props.osType || row.environment || "linux"),
          metricName: String(props.metricName || String(row.name).replace(/^hostmetric:/, "")),
          value,
          unit: String(props.unit || ""),
          timestampIso: String(row.occurred_at || new Date().toISOString()),
        });
      } catch {
        // skip malformed sample
      }
    }

    const nodes = samples.length > 0 ? aggregateHostMetricsToNodes(samples) : isDemo ? buildDemoInfraNodes() : [];

    return NextResponse.json({
      storageEngine: isClickHouseScaleReadEnabled() ? "clickhouse_scale" : "oltp",
      nodes,
      summary: {
        hostCount: nodes.length,
        totalContainers: nodes.reduce((a, n) => a + n.containerCount, 0),
        warningHosts: nodes.filter((n) => n.status !== "healthy").length,
      },
    });
  } catch (err) {
    console.error("GET /api/v1/infra error:", err);
    return NextResponse.json({ error: "Failed to load OTel hostmetrics" }, { status: 500 });
  }
}
