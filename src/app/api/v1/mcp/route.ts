import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { mcpToolCalls, projects } from "@/db/schema";
import { verifyScopedTelemetryApiKey, verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { recordAuditEvent } from "@/lib/security/audit";
import {
  DEVPULSE_MCP_TOOLS,
  normalizeMcpToolName,
  parseMcpToolAllowlist,
  sanitizeMcpAllowedToolsInput,
} from "@/lib/integrations/mcp-policy";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { aggregateMcpMetrics } from "@/lib/integrations/mcp-analytics";
import { extractTraceIdFromHeadersOrBody } from "@/lib/traces/traceparent";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";

export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return corsPreflightResponse("GET, POST, OPTIONS");
}

function getBearer(req: NextRequest): string {
  return req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() || "";
}

export async function GET(req: NextRequest) {
  try {
    const apiKey = getBearer(req);
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
    let authorizedProjectId = projectId;
    if (apiKey) {
      const scoped = await verifyScopedTelemetryApiKey(apiKey, "read");
      if (!scoped.ok) {
        return NextResponse.json({ error: scoped.reason, code: scoped.code }, { status: scoped.status });
      }
      authorizedProjectId = scoped.project.id;
    } else {
      if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
      if (!isPublicDemoProject(projectId)) {
        const user = await getCurrentUser();
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const access = await resolveProjectAccess(projectId, user);
        if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }
    if (!authorizedProjectId) return NextResponse.json({ error: "Project not found" }, { status: 404 });

    const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString().replace("T", " ").slice(0, 19);
    await ensurePhase4Schema();
    const [calls, project] = await Promise.all([
      db.select({
        toolName: mcpToolCalls.toolName,
        outcome: mcpToolCalls.outcome,
        durationMs: mcpToolCalls.durationMs,
        traceId: mcpToolCalls.traceId,
        inputTokens: mcpToolCalls.inputTokens,
        outputTokens: mcpToolCalls.outputTokens,
        costMicroUsd: mcpToolCalls.costMicroUsd,
        attributedRevenueUsd: mcpToolCalls.attributedRevenueUsd,
        model: mcpToolCalls.model,
        createdAt: mcpToolCalls.createdAt,
      })
        .from(mcpToolCalls)
        .where(and(eq(mcpToolCalls.projectId, authorizedProjectId), gte(mcpToolCalls.createdAt, cutoff)))
        .orderBy(desc(mcpToolCalls.createdAt))
        .limit(5000),
      db.select({ policy: projects.mcpAllowedToolsJson }).from(projects).where(eq(projects.id, authorizedProjectId)).limit(1),
    ]);
    const agg = aggregateMcpMetrics(calls);
    const allowlist = parseMcpToolAllowlist(project[0]?.policy ?? null, { allowCustom: true });
    const knownTools = Array.from(new Set([...DEVPULSE_MCP_TOOLS, ...agg.tools.map((t) => t.toolName)]));
    return NextResponse.json({
      windowDays: 30,
      totalCalls: agg.totalCalls,
      deniedCount: agg.deniedCount,
      errorCount: agg.errorCount,
      errorRatePercent: agg.errorRatePercent,
      p50DurationMs: agg.p50DurationMs,
      p95DurationMs: agg.p95DurationMs,
      totalTokens: agg.totalTokens,
      estimatedCostUsd: agg.estimatedCostUsd,
      attributedRevenueUsd: agg.attributedRevenueUsd,
      linkedTraceIds: agg.linkedTraceIds,
      truncated: calls.length === 5000,
      policy: { mode: allowlist === null ? "all_allowed" : "allowlist", allowedTools: allowlist ?? knownTools },
      tools: agg.tools,
      daily: agg.daily,
    });
  } catch (error) {
    console.error("MCP analytics error:", error);
    return NextResponse.json({ error: "Failed to load MCP tool analytics" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return corsJsonResponse({ error: "Invalid JSON body" }, 400);
    }
    const body = parsed as Record<string, unknown>;
    const action = String(body.action || "");
    if (action === "configure") {
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const projectId = String(body.projectId || "");
      if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access?.canManageSecurity) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      const allowedTools = sanitizeMcpAllowedToolsInput(body.allowedTools, { allowCustom: true });
      if (allowedTools === "invalid") {
        return NextResponse.json(
          { error: "allowedTools must be null or a list of valid MCP tool names (1-120 chars: A-Z, a-z, 0-9, . _ : / -)" },
          { status: 400 }
        );
      }
      await db.update(projects).set({ mcpAllowedToolsJson: allowedTools === null ? null : JSON.stringify(allowedTools) }).where(eq(projects.id, projectId));
      await recordAuditEvent({ userId: user.id, actorUsername: user.githubUsername, organizationId: access.project.organizationId, workspaceId: access.project.workspaceId, projectId, action: "mcp.policy_updated", resourceType: "mcp_policy", resourceId: projectId, headers: req.headers, metadata: { allowedTools } });
      return NextResponse.json({ success: true, allowedTools });
    }
    const apiKey = getBearer(req);
    if (!apiKey) return corsJsonResponse({ error: "Missing bearer API key" }, 401);
    const verified = await verifyTelemetryApiKey(apiKey);
    if (!verified) return corsJsonResponse({ error: "Invalid API key" }, 401);

    const toolName = normalizeMcpToolName(body.toolName);
    if (!toolName) {
      return corsJsonResponse(
        { error: "Invalid toolName: provide 1-120 characters matching [A-Za-z0-9._:/-]" },
        400
      );
    }
    const [project] = await db.select({ userId: projects.userId, organizationId: projects.organizationId, workspaceId: projects.workspaceId, policy: projects.mcpAllowedToolsJson })
      .from(projects).where(eq(projects.id, verified.id)).limit(1);
    if (!project) return corsJsonResponse({ error: "Project not found" }, 404);
    const allowlist = parseMcpToolAllowlist(project.policy, { allowCustom: true });

    if (action === "authorize") {
      const allowed = allowlist === null || allowlist.includes(toolName);
      if (!allowed) {
        const id = `mcp_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`;
        await db.insert(mcpToolCalls).values({ id, projectId: verified.id, toolName, outcome: "denied", durationMs: 0 });
        await recordAuditEvent({
          userId: project.userId,
          actorUsername: "devpulse-mcp-client",
          organizationId: project.organizationId,
          workspaceId: project.workspaceId,
          projectId: verified.id,
          action: "mcp.tool_denied",
          resourceType: "mcp_tool",
          resourceId: toolName,
          status: "denied",
          headers: req.headers,
          metadata: { toolName, policyMode: "allowlist" },
        });
      }
      return corsJsonResponse({ allowed, reason: allowed ? null : "Tool is not in this project's MCP allowlist." });
    }

    if (action === "complete") {
      await ensurePhase4Schema();
      const outcome =
        body.outcome === "denied"
          ? "denied"
          : body.outcome === "error"
            ? "error"
            : "allowed";
      const durationMs = Math.max(0, Math.min(120_000, Math.floor(Number(body.durationMs) || 0)));
      const traceId = extractTraceIdFromHeadersOrBody(req.headers, body);
      const inputTokens = Math.max(0, Math.floor(Number(body.inputTokens) || 0));
      const outputTokens = Math.max(0, Math.floor(Number(body.outputTokens) || 0));
      const costMicroUsd = Math.max(0, Math.floor(Number(body.costMicroUsd) || 0));
      const attributedRevenueUsd = Math.max(0, Math.floor(Number(body.attributedRevenueUsd) || 0));
      const model = typeof body.model === "string" ? body.model.slice(0, 64) : null;
      const id = `mcp_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`;
      await db.insert(mcpToolCalls).values({
        id,
        projectId: verified.id,
        toolName,
        outcome,
        durationMs,
        traceId,
        model,
        inputTokens,
        outputTokens,
        costMicroUsd,
        attributedRevenueUsd,
      });
      await recordAuditEvent({
        userId: project.userId,
        actorUsername: "devpulse-mcp-client",
        organizationId: project.organizationId,
        workspaceId: project.workspaceId,
        projectId: verified.id,
        action: "mcp.tool_called",
        resourceType: "mcp_tool",
        resourceId: toolName,
        headers: req.headers,
        metadata: { toolName, outcome, durationMs },
      });
      return corsJsonResponse({ success: true });
    }
    return corsJsonResponse({ error: "Unsupported action" }, 400);
  } catch (error) {
    console.error("MCP tool telemetry error:", error);
    return corsJsonResponse({ error: "MCP tool policy check failed" }, 500);
  }
}
