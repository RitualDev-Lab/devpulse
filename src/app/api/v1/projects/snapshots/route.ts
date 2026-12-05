import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import {
  enqueueProjectSnapshotRefresh,
  readProjectSnapshots,
  refreshProjectSnapshots,
} from "@/lib/dashboard/snapshots";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { verifyScopedTelemetryApiKey } from "@/lib/security/api-keys";
import { apiError } from "@/lib/security/api-error";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/projects/snapshots?projectId=...
 * Returns Turso-backed widget snapshots; if stale (>5m) or `?refresh=1`, refreshes from
 * upstream providers cleanly in the background request and updates `project_snapshots`.
 */
export async function GET(req: NextRequest) {
  try {
    let projectId = req.nextUrl.searchParams.get("projectId");
    const forceRefresh = req.nextUrl.searchParams.get("refresh") === "1";

    let projectRow: typeof projects.$inferSelect | undefined;
    let userIdForOAuth: string | null = null;

    const bearerKey = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() || "";
    if (bearerKey) {
      const scoped = await verifyScopedTelemetryApiKey(bearerKey, "read");
      if (!scoped.ok) {
        return NextResponse.json({ error: scoped.reason, code: scoped.code }, { status: scoped.status });
      }
      const [row] = await db.select().from(projects).where(eq(projects.id, scoped.project.id)).limit(1);
      projectRow = row;
      projectId = scoped.project.id;
    } else if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    } else if (isPublicDemoProject(projectId)) {
      const [demoRow] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, "prj_ritual_core"))
        .limit(1);
      projectRow = demoRow;
    } else {
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access || !access.canRead) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      projectRow = access.project;
      userIdForOAuth = user.id;
    }

    if (!projectRow) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const existing = await readProjectSnapshots(projectRow.id);
    if (!forceRefresh) {
      if (existing.isStale || existing.presentKeys.size === 0) {
        await enqueueProjectSnapshotRefresh(projectRow.id, { userIdForOAuth }).catch(() => {});
      }
      return NextResponse.json({
        githubStats: existing.githubStats,
        npmStats: existing.npmStats,
        pypiStats: existing.pypiStats,
        rustStats: existing.rustStats,
        goStats: existing.goStats,
        dockerStats: existing.dockerStats,
        vscodeStats: existing.vscodeStats,
        mcpStats: existing.mcpStats,
        revenueStats: existing.revenueStats,
        packageSecurity: existing.packageSecurity,
        extraPackages: existing.extraPackages,
        snapshotUpdatedAt: existing.snapshotUpdatedAt,
        refreshed: false,
        refreshQueued: existing.isStale || existing.presentKeys.size === 0,
      });
    }

    const fresh = await refreshProjectSnapshots(projectRow, { userIdForOAuth });
    return NextResponse.json({
      githubStats: fresh.githubStats,
      npmStats: fresh.npmStats,
      pypiStats: fresh.pypiStats,
      rustStats: fresh.rustStats,
      goStats: fresh.goStats,
      dockerStats: fresh.dockerStats,
      vscodeStats: fresh.vscodeStats,
      mcpStats: fresh.mcpStats,
      revenueStats: fresh.revenueStats,
      packageSecurity: fresh.packageSecurity,
      extraPackages: fresh.extraPackages,
      snapshotUpdatedAt: fresh.snapshotUpdatedAt,
      refreshed: true,
    });
  } catch (err: any) {
    console.error("GET /api/v1/projects/snapshots error:", err);
    return apiError(err, "Failed to refresh snapshots", 500);
  }
}
