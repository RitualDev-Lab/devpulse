import { NextRequest, NextResponse } from "next/server";
import { desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { errorEvents } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { analyzeCrashWithGemini } from "@/lib/ai/crash-analyzer";
import { recordAuditEvent } from "@/lib/security/audit";
import { resolveUserStorageContext } from "@/lib/storage/quota";
import { getR2ObjectText } from "@/lib/storage/r2";
import { isValidProjectR2ObjectKey } from "@/lib/security/ssrf";
import {
  resolveTenantContext,
  tenantErrorResponse,
  withTenant,
} from "@/lib/security/tenant";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/crashes/analyze
 * Runs Gemini AI Crash Grouping, Root Cause Explanation, and Code Fix generation
 * for a specific crash event or batch of recent unanalyzed crashes.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json();
    const projectId = String(body.projectId || "");
    const errorId = body.errorId ? String(body.errorId) : null;
    const geminiApiKey = body.geminiApiKey ? String(body.geminiApiKey).trim() : null;

    const resolved = await resolveTenantContext(req, {
      explicitProjectId: projectId,
      requireWrite: true,
      allowDemo: false,
    });
    if (!resolved.ok) return resolved.response;

    return await withTenant(resolved.tenant, async ({ tenant: access, db: tenantDb, projectWhere, assertOwned }) => {
      const targets = errorId
        ? await tenantDb
            .select()
            .from(errorEvents)
            .where(projectWhere(errorEvents.projectId, eq(errorEvents.id, errorId)))
            .limit(1)
        : await tenantDb
            .select()
            .from(errorEvents)
            .where(projectWhere(errorEvents.projectId, isNull(errorEvents.aiRootCause)))
            .orderBy(desc(errorEvents.createdAt))
            .limit(8);

      for (const t of targets) assertOwned(t);

    if (targets.length === 0) {
      return NextResponse.json({ success: true, analyzed: 0, results: [] });
    }

    // Fetch resolved crashes for regression detection across semantic AI group keys
    const resolvedRows = await db
      .select({
        aiGroupKey: errorEvents.aiGroupKey,
        errorName: errorEvents.errorName,
      })
      .from(errorEvents)
      .where(projectWhere(errorEvents.projectId, eq(errorEvents.status, "resolved")))
      .limit(200);

    const resolvedGroupKeys = new Set(
      resolvedRows.map((r) => r.aiGroupKey).filter(Boolean) as string[]
    );
    const resolvedNames = new Set(resolvedRows.map((r) => r.errorName.split(":")[0].trim()));

    const results: Array<{ errorId: string; analysis: any; isRegression: boolean; r2Hydrated: boolean }> = [];
    const hasR2Targets = targets.some((t) => Boolean(t.r2ObjectKey));
    const storageCtx = hasR2Targets
      ? await resolveUserStorageContext(access.project.userId).catch(() => null)
      : null;

    for (const err of targets) {
      let fullStackTrace = err.stackTrace || "";
      let r2Hydrated = false;
      if (
        err.r2ObjectKey &&
        storageCtx?.credentials &&
        isValidProjectR2ObjectKey(err.r2ObjectKey, projectId, access.project.userId)
      ) {
        const r2Text = await getR2ObjectText(storageCtx.credentials, err.r2ObjectKey).catch(
          () => null
        );
        if (r2Text) {
          fullStackTrace = r2Text.slice(0, 12_000);
          r2Hydrated = true;
        }
      }

      const analysis = await analyzeCrashWithGemini(
        {
          errorName: err.errorName,
          message: err.message,
          stackTrace: fullStackTrace,
          runtime: err.runtime,
          version: err.version,
          routePath: err.routePath,
        },
        geminiApiKey
      );

      const isRegression =
        err.isRegression ||
        resolvedGroupKeys.has(analysis.aiGroupKey) ||
        resolvedNames.has(err.errorName.split(":")[0].trim());

      await db
        .update(errorEvents)
        .set({
          aiGroupKey: analysis.aiGroupKey,
          aiGroupTitle: analysis.aiGroupTitle,
          aiRootCause: analysis.aiRootCause,
          aiFixSuggestion: analysis.aiFixSuggestion,
          aiCodeSnippet: analysis.aiCodeSnippet,
          isRegression,
        })
        .where(projectWhere(errorEvents.projectId, eq(errorEvents.id, err.id)));

      results.push({ errorId: err.id, analysis, isRegression, r2Hydrated });
    }

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: access.project.organizationId,
      workspaceId: access.project.workspaceId,
      projectId,
      action: "crash.ai_analyzed",
      resourceType: "error_event",
      resourceId: errorId || `batch:${results.length}`,
      headers: req.headers,
      metadata: {
        analyzedCount: results.length,
        provider: results[0]?.analysis?.provider || "deterministic",
      },
    });

    return NextResponse.json({
      success: true,
      analyzed: results.length,
      results,
    });
    });
  } catch (err) {
    const tErr = tenantErrorResponse(err);
    if (tErr) return tErr;
    console.error("POST /api/v1/crashes/analyze error:", err);
    return NextResponse.json({ error: "AI crash analysis failed" }, { status: 500 });
  }
}
