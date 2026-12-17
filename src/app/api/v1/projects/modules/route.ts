import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { dashboardWidgets, projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import {
  normalizeEnabledModulesSelection,
  parseEnabledModulesJson,
  resolveProjectModuleIds,
} from "@/lib/dashboard/project-modules";
import { normalizeStackPreset } from "@/lib/dashboard/presets";
import { buildDefaultLayout } from "@/lib/layout/grid-engine";
import { buildDefaultManifestWidgets, buildLayoutFromManifestWidgets } from "@/lib/layout/manifest-layout";
import { buildDevPulseJsonFromProject } from "@/lib/manifest/devpulse-json";
import { apiError } from "@/lib/security/api-error";
import { recordAuditEvent } from "@/lib/security/audit";
import { rejectDemoMutation } from "@/lib/security/demo-project";
import { resolveProjectAccess } from "@/lib/security/rbac";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    const access = await resolveProjectAccess(projectId, user);
    if (!access) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const proj = access.project;
    const explicitModules = parseEnabledModulesJson(proj.enabledModulesJson);
    const activeModules = resolveProjectModuleIds({
      id: proj.id,
      name: proj.name,
      slug: proj.slug,
      githubRepo: proj.githubRepo,
      npmPackage: proj.npmPackage,
      pypiPackage: proj.pypiPackage,
      rustCrate: proj.rustCrate,
      goModule: proj.goModule,
      dockerImage: proj.dockerImage,
      vscodeExtension: proj.vscodeExtension,
      mcpServerName: proj.mcpServerName,
      stackPreset: proj.stackPreset,
      hasRevenue: Boolean(proj.stripeApiKey || proj.dodoPaymentsApiKey || proj.githubSponsorsUsername),
      enabledModules: explicitModules,
    });

    return NextResponse.json({
      projectId: proj.id,
      stackPreset: proj.stackPreset,
      explicit: Boolean(explicitModules),
      enabledModules: activeModules,
    });
  } catch (err: unknown) {
    return apiError(err, "Failed to load workspace modules", 500);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    const demoDenied = rejectDemoMutation(projectId);
    if (demoDenied) return demoDenied;

    const access = await resolveProjectAccess(projectId, user);
    if (!access || !access.canWrite) {
      return NextResponse.json(
        { error: "Forbidden: Developer, Admin, or Owner permissions required." },
        { status: 403 }
      );
    }

    const resetToAuto = body?.resetToAuto === true;
    const hasModulesArray = Array.isArray(body?.enabledModules);
    if (!resetToAuto && !hasModulesArray) {
      return NextResponse.json(
        { error: "Provide an enabledModules array or set resetToAuto: true." },
        { status: 400 }
      );
    }

    const normalizedModules = resetToAuto
      ? null
      : normalizeEnabledModulesSelection(
          (body.enabledModules as unknown[]).filter((m): m is string => typeof m === "string")
        );

    const nextPreset =
      typeof body?.stackPreset === "string" && body.stackPreset.trim()
        ? normalizeStackPreset(body.stackPreset)
        : undefined;

    await db
      .update(projects)
      .set({
        enabledModulesJson: normalizedModules ? JSON.stringify(normalizedModules) : null,
        ...(nextPreset ? { stackPreset: nextPreset } : {}),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(projects.id, projectId));

    const [updated] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);

    const resolvedModules = updated
      ? resolveProjectModuleIds({
          id: updated.id,
          name: updated.name,
          slug: updated.slug,
          githubRepo: updated.githubRepo,
          npmPackage: updated.npmPackage,
          pypiPackage: updated.pypiPackage,
          rustCrate: updated.rustCrate,
          goModule: updated.goModule,
          dockerImage: updated.dockerImage,
          vscodeExtension: updated.vscodeExtension,
          mcpServerName: updated.mcpServerName,
          stackPreset: updated.stackPreset,
          hasRevenue: Boolean(
            updated.stripeApiKey || updated.dodoPaymentsApiKey || updated.githubSponsorsUsername
          ),
          enabledModules: parseEnabledModulesJson(updated.enabledModulesJson),
        })
      : normalizedModules ?? [];

    // Optionally refresh dashboard_widgets to match newly toggled modules
    if (body?.syncWidgets === true && updated) {
      const sourceFields = {
        githubRepo: updated.githubRepo,
        npmPackage: updated.npmPackage,
        pypiPackage: updated.pypiPackage,
        rustCrate: updated.rustCrate,
        goModule: updated.goModule,
        dockerImage: updated.dockerImage,
        vscodeExtension: updated.vscodeExtension,
        mcpServerName: updated.mcpServerName,
      };
      const defaultWidgets = buildDefaultManifestWidgets(resolvedModules, sourceFields);
      const gridItems =
        defaultWidgets.length > 0
          ? buildLayoutFromManifestWidgets(defaultWidgets, [])
          : buildDefaultLayout([]);

      await db.delete(dashboardWidgets).where(eq(dashboardWidgets.projectId, projectId));
      if (gridItems.length > 0) {
        await db.insert(dashboardWidgets).values(
          gridItems.map((w) => ({
            id: `w_${projectId}_${w.id}`.slice(0, 128),
            projectId,
            widgetType: w.id,
            title: w.title,
            positionX: w.x,
            positionY: w.y,
            width: w.w,
            height: w.h,
            isVisible: w.isVisible,
          }))
        );
      }
    }

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: access.project.organizationId,
      projectId,
      action: "project.modules_updated",
      resourceType: "project",
      resourceId: projectId,
      headers: req.headers,
      metadata: {
        resetToAuto,
        enabledModules: resolvedModules,
        ...(nextPreset ? { stackPreset: nextPreset } : {}),
      },
    });

    const manifest = updated
      ? buildDevPulseJsonFromProject({
          ...updated,
          enabledModules: resolvedModules,
        })
      : null;

    return NextResponse.json({
      success: true,
      projectId,
      stackPreset: updated?.stackPreset || nextPreset || access.project.stackPreset,
      explicit: !resetToAuto,
      enabledModules: resolvedModules,
      manifest,
    });
  } catch (err: unknown) {
    return apiError(err, "Failed to update workspace modules", 500);
  }
}
