import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/lib/security/audit";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { compileNlToSafeSql, validateReadOnlySelectSql } from "@/lib/analytics/nl-explorer";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    projectId?: string;
    prompt?: string;
    sql?: string;
    isDemo?: boolean;
  };

  const projectId = String(body.projectId || "demo").trim();
  const prompt = String(body.prompt || "").trim();
  const customSql = String(body.sql || "").trim();

  if (customSql) {
    return NextResponse.json(
      {
        error:
          "Raw custom SQL execution is disabled. Provide a natural-language 'prompt' instead.",
      },
      { status: 400 },
    );
  }

  if (!prompt) {
    return NextResponse.json({ error: "Missing analytical 'prompt'" }, { status: 400 });
  }

  const compiled = compileNlToSafeSql(prompt, projectId);
  const targetSql = compiled.sql;
  const check = validateReadOnlySelectSql(targetSql);
  if (!check.valid) {
    return NextResponse.json(
      { error: check.reason || "Query rejected by SQL guardrail", sql: targetSql },
      { status: 400 }
    );
  }

  if (body.isDemo || projectId === "demo") {
    const demoRows = prompt.toLowerCase().includes("mcp")
      ? [
          { tool_name: "analyze_crash_stack", outcome: "success", total_calls: 1842, avg_duration_ms: 42.1 },
          { tool_name: "query_sbom_vulns", outcome: "success", total_calls: 940, avg_duration_ms: 18.4 },
          { tool_name: "check_pr_regression", outcome: "success", total_calls: 615, avg_duration_ms: 27.9 },
        ]
      : prompt.toLowerCase().includes("crash") || prompt.toLowerCase().includes("error")
      ? [
          { error_name: "TypeError", route_path: "/api/v1/checkout", hits: 42, last_seen: "2026-11-27 10:12:00" },
          { error_name: "TimeoutError", route_path: "/api/v1/webhooks/stripe", hits: 19, last_seen: "2026-11-27 09:48:00" },
          { error_name: "RangeError", route_path: "/dashboard/traces", hits: 7, last_seen: "2026-11-26 22:30:00" },
        ]
      : [
          { day: "2026-11-27", country: "US", events: 1420, unique_users: 412 },
          { day: "2026-11-27", country: "DE", events: 690, unique_users: 208 },
          { day: "2026-11-27", country: "IN", events: 540, unique_users: 195 },
        ];

    return NextResponse.json({
      source: "demo_snapshot",
      intentLabel: compiled.intentLabel,
      description: compiled.description,
      sql: targetSql,
      columns: Object.keys(demoRows[0] || {}),
      rows: demoRows,
    });
  }

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const access = await resolveProjectAccess(projectId, user);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    const res = await client.execute({
      sql: compiled.parameterizedSql,
      args: compiled.args,
    });
    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: access.project.organizationId,
      workspaceId: access.project.workspaceId,
      projectId,
      action: "nl_explorer.query",
      resourceType: "analytics_query",
      resourceId: compiled.intentLabel,
      headers: req.headers,
      metadata: { promptLength: prompt.length, rowCount: res.rows.length },
    });
    return NextResponse.json({
      source: "live_db",
      intentLabel: compiled.intentLabel,
      description: compiled.description,
      sql: targetSql,
      columns: res.columns,
      rows: res.rows.slice(0, 50),
    });
  } catch (err) {
    return NextResponse.json(
      { error: `Query execution failed: ${(err as Error).message}` },
      { status: 400 }
    );
  }
}
