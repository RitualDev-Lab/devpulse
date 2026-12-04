import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { projects, workspaces } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { recordAuditEvent } from "@/lib/security/audit";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import {
  evaluateQuotaAlertStatus,
  normalizeQuotaAlertPercent,
  normalizeSampleRateBp,
} from "@/lib/ingest/sampling";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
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

    const [proj] = await db
      .select({
        id: projects.id,
        workspaceId: projects.workspaceId,
        ingestSampleRateBp: projects.ingestSampleRateBp,
        quotaAlertPercent: projects.quotaAlertPercent,
      })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);

    if (!proj) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const [ws] = proj.workspaceId
      ? await db
          .select({
            monthlyEventsUsed: workspaces.monthlyEventsUsed,
            monthlyEventLimit: workspaces.monthlyEventLimit,
          })
          .from(workspaces)
          .where(eq(workspaces.id, proj.workspaceId))
          .limit(1)
      : [];

    const quota = evaluateQuotaAlertStatus({
      used: ws?.monthlyEventsUsed ?? 0,
      limit: ws?.monthlyEventLimit ?? 50_000,
      thresholdPercent: proj.quotaAlertPercent,
    });

    return NextResponse.json({
      projectId: proj.id,
      ingestSampleRateBp: proj.ingestSampleRateBp,
      quotaAlertPercent: proj.quotaAlertPercent,
      quota,
    });
  } catch (err) {
    console.error("GET /api/v1/projects/ingest-settings error:", err);
    return NextResponse.json({ error: "Failed to load ingest settings" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const projectId = String(body.projectId || "").trim();
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    const access = await resolveProjectAccess(projectId, user);
    if (!access || !access.canWrite) {
      return NextResponse.json(
        { error: "Forbidden: Developer, Admin, or Owner permissions required." },
        { status: 403 }
      );
    }

    const ingestSampleRateBp = normalizeSampleRateBp(
      body.ingestSampleRateBp !== undefined ? Number(body.ingestSampleRateBp) : undefined
    );
    const quotaAlertPercent = normalizeQuotaAlertPercent(
      body.quotaAlertPercent !== undefined ? Number(body.quotaAlertPercent) : undefined
    );

    await db
      .update(projects)
      .set({
        ingestSampleRateBp,
        quotaAlertPercent,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(projects.id, projectId));

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: access.project.organizationId,
      workspaceId: access.project.workspaceId,
      projectId,
      action: "project.ingest_settings_updated",
      resourceType: "project",
      resourceId: projectId,
      headers: req.headers,
      metadata: { ingestSampleRateBp, quotaAlertPercent },
    });

    return NextResponse.json({
      success: true,
      projectId,
      ingestSampleRateBp,
      quotaAlertPercent,
    });
  } catch (err) {
    console.error("POST /api/v1/projects/ingest-settings error:", err);
    return NextResponse.json({ error: "Failed to update ingest settings" }, { status: 500 });
  }
}
