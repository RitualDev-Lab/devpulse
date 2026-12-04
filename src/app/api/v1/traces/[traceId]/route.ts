import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import {
  deployments,
  errorEvents,
  mcpToolCalls,
  otelSpans,
  otelTraces,
  pageviews,
  structuredLogs,
} from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { parseTraceparent } from "@/lib/traces/traceparent";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ traceId: string }> }
) {
  try {
    const { traceId: rawTrace } = await ctx.params;
    const tpParsed = parseTraceparent(rawTrace);
    const traceId = tpParsed ? tpParsed.traceId : decodeURIComponent(rawTrace).trim();

    const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    if (!isPublicDemoProject(projectId)) {
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await ensurePhase4Schema();
    const [rumEvents, traces, spans, logs, crashes, mcpCalls, recentDeploys] = await Promise.all([
      db
        .select()
        .from(pageviews)
        .where(and(eq(pageviews.projectId, projectId), eq(pageviews.traceId, traceId)))
        .orderBy(desc(pageviews.createdAt))
        .limit(20)
        .catch(() => []),
      db
        .select()
        .from(otelTraces)
        .where(and(eq(otelTraces.projectId, projectId), eq(otelTraces.traceId, traceId)))
        .limit(5)
        .catch(() => []),
      db
        .select()
        .from(otelSpans)
        .where(and(eq(otelSpans.projectId, projectId), eq(otelSpans.traceId, traceId)))
        .limit(100)
        .catch(() => []),
      db
        .select()
        .from(structuredLogs)
        .where(and(eq(structuredLogs.projectId, projectId), eq(structuredLogs.traceId, traceId)))
        .orderBy(desc(structuredLogs.timestampMs))
        .limit(50)
        .catch(() => []),
      db
        .select({
          id: errorEvents.id,
          errorName: errorEvents.errorName,
          message: errorEvents.message,
          status: errorEvents.status,
          commitSha: errorEvents.commitSha,
          githubPrNumber: errorEvents.githubPrNumber,
          githubPrUrl: errorEvents.githubPrUrl,
          createdAt: errorEvents.createdAt,
        })
        .from(errorEvents)
        .where(and(eq(errorEvents.projectId, projectId), eq(errorEvents.traceId, traceId)))
        .limit(20)
        .catch(() => []),
      db
        .select()
        .from(mcpToolCalls)
        .where(and(eq(mcpToolCalls.projectId, projectId), eq(mcpToolCalls.traceId, traceId)))
        .limit(25)
        .catch(() => []),
      db
        .select()
        .from(deployments)
        .where(eq(deployments.projectId, projectId))
        .orderBy(desc(deployments.deployedAt))
        .limit(5)
        .catch(() => []),
    ]);

    const commitShas = new Set(crashes.map((c) => c.commitSha).filter(Boolean));
    const linkedDeployments = recentDeploys.filter((d) => commitShas.has(d.commitSha));

    return NextResponse.json({
      traceId,
      projectId,
      correlation: {
        rumEvents,
        traces,
        spans,
        logs,
        crashes,
        pullRequests: crashes
          .filter((c) => c.githubPrUrl)
          .map((c) => ({
            prNumber: c.githubPrNumber,
            prUrl: c.githubPrUrl,
            errorId: c.id,
            commitSha: c.commitSha,
          })),
        mcpCalls,
        deployments: linkedDeployments,
      },
    });
  } catch (err) {
    console.error("GET /api/v1/traces/[traceId] error:", err);
    return NextResponse.json({ error: "Failed to correlate W3C trace" }, { status: 500 });
  }
}
