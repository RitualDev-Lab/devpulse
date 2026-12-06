import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/lib/security/audit";
import { resolveProjectAccess } from "@/lib/security/rbac";
import {
  buildWriteOnlyKeyForbiddenResponse,
  extractRequestApiKey,
} from "@/lib/security/key-scopes";
import {
  compileNlToSafeSql,
  DEFAULT_EXPLORE_MAX_LIMIT,
  DEFAULT_EXPLORE_TIMEOUT_MS,
  validateReadOnlySelectSql,
  isAnomalyNlPrompt,
  extractAnomalyBaselineDays,
} from "@/lib/analytics/nl-explorer";
import { executeReadOnlyTenantSql, getDbForOrganization } from "@/lib/db/tenant-router";
import { loadProjectAnomalies } from "@/lib/intelligence/anomalies";
import { ExploreRequestSchema } from "@/lib/openapi/schemas";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // Strictly forbid write-only telemetry/CLI Bearer keys from querying NL-to-SQL
  if (extractRequestApiKey(req)) {
    return buildWriteOnlyKeyForbiddenResponse("explore");
  }

  const rawBody: unknown = await req.json().catch(() => null);
  const parsed = ExploreRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      {
        error:
          issue?.path[0] === "sql"
            ? "Raw custom SQL execution is disabled. Provide a natural-language 'prompt' instead."
            : issue?.message || "Invalid NL explorer request payload",
      },
      { status: 400 }
    );
  }

  const projectId = (parsed.data.projectId || "demo").trim();
  const prompt = parsed.data.prompt.trim();

  if (parsed.data.sql) {
    return NextResponse.json(
      {
        error:
          "Raw custom SQL execution is disabled. Provide a natural-language 'prompt' instead.",
      },
      { status: 400 }
    );
  }

  const anomalyPrompt = isAnomalyNlPrompt(prompt);
  const anomalyBaselineDays = extractAnomalyBaselineDays(prompt);
  const compiled = compileNlToSafeSql(prompt, projectId);
  const targetSql = compiled.sql;
  const check = validateReadOnlySelectSql(targetSql, {
    expectedProjectId: projectId.replace(/[^a-zA-Z0-9_-]/g, ""),
    maxLimit: DEFAULT_EXPLORE_MAX_LIMIT,
  });
  const paramCheck = validateReadOnlySelectSql(compiled.parameterizedSql, {
    maxLimit: DEFAULT_EXPLORE_MAX_LIMIT,
  });

  if (!anomalyPrompt && (!check.valid || !paramCheck.valid)) {
    return NextResponse.json(
      {
        error: check.reason || paramCheck.reason || "Query rejected by AST SQL guardrail",
        sql: targetSql,
      },
      { status: 400 }
    );
  }

  if (parsed.data.isDemo || projectId === "demo") {
    if (anomalyPrompt) {
      return NextResponse.json({
        source: "demo_snapshot",
        intentLabel: "Cross-signal anomaly watch",
        description: `Demo anomaly indicators compared with ${anomalyBaselineDays} completed UTC baseline days. Indicators, not forecasts.`,
        anomalyReport: {
          projectId: "demo",
          baselineDays: anomalyBaselineDays,
          currentDate: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
          generatedAt: new Date().toISOString(),
          anomalies: [],
          sources: { errors: false, traffic: false, downloads: false, revenue: false },
          caveats: ["Demo preview; no live project signals were queried.", "Indicators are not forecasts."],
        },
      });
    }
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
  if (!access?.canRead) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (anomalyPrompt) {
    try {
      const tenant = await getDbForOrganization(access.project.organizationId);
      if (!tenant.rawClient) return NextResponse.json({ error: "Project database is unavailable" }, { status: 503 });
      const anomalyReport = await loadProjectAnomalies(tenant.rawClient, projectId, anomalyBaselineDays);
      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        organizationId: access.project.organizationId,
        workspaceId: access.project.workspaceId,
        projectId,
        action: "nl_explorer.anomaly_query",
        resourceType: "analytics_query",
        resourceId: "cross_signal_anomalies",
        headers: req.headers,
        metadata: { promptLength: prompt.length, anomalyCount: anomalyReport.anomalies.length, baselineDays: anomalyBaselineDays },
      });
      return NextResponse.json({
        source: "live_intelligence",
        intentLabel: "Cross-signal anomaly watch",
        description: `Compares the latest completed UTC day across errors, traffic, downloads, and currency-separated revenue with a ${anomalyBaselineDays}-day baseline. Indicators, not forecasts.`,
        anomalyReport,
      });
    } catch {
      return NextResponse.json({ error: "Cross-signal anomaly analysis is temporarily unavailable." }, { status: 503 });
    }
  }

  try {
    const res = await executeReadOnlyTenantSql({
      organizationId: access.project.organizationId,
      projectId,
      parameterizedSql: compiled.parameterizedSql,
      args: compiled.args,
      maxLimit: DEFAULT_EXPLORE_MAX_LIMIT,
      timeoutMs: DEFAULT_EXPLORE_TIMEOUT_MS,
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
      metadata: {
        promptLength: prompt.length,
        rowCount: res.rows.length,
        isolationMode: res.isolationMode,
      },
    });
    return NextResponse.json({
      source: "live_db",
      intentLabel: compiled.intentLabel,
      description: compiled.description,
      sql: targetSql,
      columns: res.columns,
      rows: res.rows.slice(0, DEFAULT_EXPLORE_MAX_LIMIT),
    });
  } catch (err) {
    return NextResponse.json(
      { error: `Query execution failed: ${(err as Error).message}` },
      { status: 400 }
    );
  }
}
