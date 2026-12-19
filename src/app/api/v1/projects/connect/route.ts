import { NextResponse } from "next/server";
import crypto from "crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { ensureProjectsColumns } from "@/db/ensure-projects-columns";
import { dashboardWidgets, projectConnectors, projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { getEffectiveEntitlements } from "@/lib/billing/plans";
import { detectZeroCodeTarget } from "@/lib/connect/zero-code-connect";
import { buildEcosystemWidgets } from "@/lib/dashboard/ecosystem-widgets";
import { normalizeStackPreset } from "@/lib/dashboard/presets";
import { refreshProjectSnapshots } from "@/lib/dashboard/snapshots";
import { buildDefaultLayout } from "@/lib/layout/grid-engine";
import {
  buildLayoutFromManifestWidgets,
  gridItemsToManifestWidgets,
  sanitizeManifestWidgetsInput,
} from "@/lib/layout/manifest-layout";
import {
  buildDevPulseJsonFromProject,
} from "@/lib/manifest/devpulse-json";
import { serializeEnabledModulesJson } from "@/lib/dashboard/project-modules";
import { isValidModuleId, type ModuleId } from "@/lib/modules/registry";
import { apiError } from "@/lib/security/api-error";
import { enrichAndPersistDependencyGraph } from "@/lib/security/dependency-graph";
import { ensurePrimaryKeyHashRecorded } from "@/lib/security/api-keys";
import { recordAuditEvent } from "@/lib/security/audit";
import { encryptSecret } from "@/lib/security/crypto";
import { getUserGitHubAccessToken, verifyGitHubRepoOwnership } from "@/lib/security/github-ownership";
import { sanitizeProjectRow } from "@/lib/security/sanitize-project";

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized. Please sign in to connect a repository or package." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const action = body?.action === "connect" ? "connect" : "detect";
    const input = typeof body?.input === "string" ? body.input.trim() : "";
    const preferredProvider =
      typeof body?.preferredProvider === "string" ? body.preferredProvider.trim() : null;
    const explicitPat =
      typeof body?.githubToken === "string" && body.githubToken.trim()
        ? body.githubToken.trim()
        : null;

    if (!input) {
      return NextResponse.json(
        { error: "Provide a repository URL, 'owner/repo', or package name." },
        { status: 400 }
      );
    }

    const token = explicitPat || (await getUserGitHubAccessToken(user.id)) || undefined;
    const plan = await detectZeroCodeTarget(input, { token, preferredProvider });

    if (action === "detect") {
      return NextResponse.json({
        success: true,
        ...plan,
      });
    }

    await ensureProjectsColumns();

    // Enforce repo ownership when importing a GitHub repository directly
    if (plan.inputType === "repo" && plan.gitSource?.provider === "github") {
      const ownership = await verifyGitHubRepoOwnership(user, plan.gitSource.repoSlug, explicitPat);
      if (!ownership.allowed) {
        return NextResponse.json(
          {
            error: ownership.reason || "You can only connect GitHub repositories you own or maintain.",
            code: ownership.needsOrgReauth ? "ORG_REAUTH_REQUIRED" : "REPO_NOT_OWNED",
          },
          { status: 403 }
        );
      }
    }

    // Return existing project if repo already imported by this user
    if (plan.gitSource?.provider === "github" && plan.inputType === "repo") {
      const existing = await db
        .select()
        .from(projects)
        .where(
          and(
            eq(projects.userId, user.id),
            eq(projects.githubRepo, plan.gitSource.repoSlug)
          )
        )
        .limit(1);
      if (existing[0]) {
        return NextResponse.json({
          success: true,
          alreadyExists: true,
          project: sanitizeProjectRow(existing[0], { includeTelemetryKey: true }),
          ...plan,
        });
      }
    }

    const entitlements = getEffectiveEntitlements({ storageTier: user.storageTier });
    if (entitlements.maxProjects !== null) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(projects)
        .where(eq(projects.userId, user.id));

      if (Number(count) >= entitlements.maxProjects) {
        return NextResponse.json(
          {
            error: `Project limit reached (${entitlements.maxProjects} on ${entitlements.plan.name}). Upgrade in Billing to connect more workspaces.`,
            code: "PROJECT_LIMIT_REACHED",
            limit: entitlements.maxProjects,
            plan: entitlements.plan.id,
          },
          { status: 402 }
        );
      }
    }

    const chosenName =
      typeof body?.name === "string" && body.name.trim() ? body.name.trim() : plan.name;
    const chosenPreset = normalizeStackPreset(
      typeof body?.preset === "string" ? body.preset : plan.suggestedPreset
    );

    const baseSlug = chosenName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "project";

    let slug = baseSlug;
    let counter = 1;
    while (true) {
      const slugCheck = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.slug, slug))
        .limit(1);
      if (slugCheck.length === 0) break;
      slug = `${baseSlug}-${counter++}`;
    }

    const chosenModules: ModuleId[] = Array.isArray(body?.modules)
      ? Array.from(
          new Set(
            (body.modules as unknown[]).filter(
              (m): m is ModuleId => typeof m === "string" && isValidModuleId(m)
            )
          )
        )
      : plan.suggestedModules;
    const requestedWidgets = sanitizeManifestWidgetsInput(body?.widgets);

    const projectId = `prj_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const telemetryApiKey = `dp_live_${crypto.randomBytes(12).toString("hex")}`;
    const publicWriteKey = `dp_pub_${crypto.randomBytes(12).toString("hex")}`;
    const encryptedPat = explicitPat ? await encryptSecret(explicitPat).catch(() => null) : null;

    await db.insert(projects).values({
      id: projectId,
      userId: user.id,
      name: chosenName,
      slug,
      description: plan.description,
      githubRepo:
        plan.gitSource?.provider === "github" ? plan.gitSource.repoSlug : null,
      githubTokenEncrypted: encryptedPat,
      npmPackage: plan.registrySources.npmPackage || null,
      pypiPackage: plan.registrySources.pypiPackage || null,
      rustCrate: plan.registrySources.rustCrate || null,
      goModule: plan.registrySources.goModule || null,
      dockerImage: plan.registrySources.dockerImage || null,
      vscodeExtension: plan.registrySources.vscodeExtension || null,
      mcpServerName: plan.registrySources.mcpServerName || null,
      stackPreset: chosenPreset,
      enabledModulesJson: serializeEnabledModulesJson(chosenModules),
      telemetryApiKey,
      publicWriteKey,
      isPublic: true,
      theme: "dark",
    });

    await ensurePrimaryKeyHashRecorded({
      projectId,
      rawKey: telemetryApiKey,
      userId: user.id,
      name: "Primary SDK Key",
    });

    const initialDefs = buildEcosystemWidgets(
      {
        githubRepo: plan.gitSource?.repoSlug || null,
        npmPackage: plan.registrySources.npmPackage,
        pypiPackage: plan.registrySources.pypiPackage,
        rustCrate: plan.registrySources.rustCrate,
        goModule: plan.registrySources.goModule,
        dockerImage: plan.registrySources.dockerImage,
        vscodeExtension: plan.registrySources.vscodeExtension,
        mcpServerName: plan.registrySources.mcpServerName,
      },
      chosenPreset
    );
    const layoutItems =
      requestedWidgets.length > 0
        ? buildLayoutFromManifestWidgets(requestedWidgets, initialDefs)
        : buildDefaultLayout(initialDefs);
    if (layoutItems.length > 0) {
      await db.insert(dashboardWidgets).values(
        layoutItems.map((w) => ({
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

    const connectorRows = [
      ...(plan.gitSource && plan.gitSource.provider !== "github"
        ? [
            {
              id: `con_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
              projectId,
              category: "git" as const,
              provider: plan.gitSource.provider,
              label: `${plan.gitSource.provider}: ${plan.gitSource.repoSlug}`,
              targetUrl: plan.gitSource.baseUrl || null,
              identifier: plan.gitSource.repoSlug,
              lastSyncedAt: new Date().toISOString(),
            },
          ]
        : []),
      ...plan.registrySources.connectors.slice(0, 12).map((conn) => ({
        id: `con_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        projectId,
        category: "package" as const,
        provider: conn.provider,
        label: conn.label,
        targetUrl: conn.url,
        identifier: conn.identifier,
        lastSyncedAt: new Date().toISOString(),
      })),
    ];

    if (connectorRows.length > 0) {
      await db.insert(projectConnectors).values(connectorRows).catch(() => {});
    }

    const [created] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);

    // Hydrate Git + Registry snapshots and persist transitive lockfile dependency graph immediately
    let dependencyGraphReport = null;
    if (created) {
      await Promise.all([
        refreshProjectSnapshots(created, {
          userIdForOAuth: user.id,
        }).catch(() => null),
        plan.dependencyGraph && plan.dependencyGraph.dependencies.length > 0
          ? enrichAndPersistDependencyGraph({
              projectId: created.id,
              dependencies: plan.dependencyGraph.dependencies,
              edges: plan.dependencyGraph.edges,
            }).then((r) => {
              dependencyGraphReport = r;
            }).catch(() => null)
          : Promise.resolve(),
      ]);
    }

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      projectId,
      action: "project.zero_code_connected",
      resourceType: "project",
      resourceId: projectId,
      headers: request.headers,
      metadata: {
        inputType: plan.inputType,
        preset: chosenPreset,
        stacks: plan.detectedStacks.map((s) => s.ecosystem),
      },
    });

    const finalManifest = created
      ? buildDevPulseJsonFromProject({
          ...created,
          enabledModules: chosenModules,
          layoutWidgets:
            requestedWidgets.length > 0
              ? requestedWidgets
              : gridItemsToManifestWidgets(layoutItems),
        })
      : plan.manifest;

    return NextResponse.json({
      success: true,
      project: created ? sanitizeProjectRow(created, { includeTelemetryKey: true }) : null,
      ...plan,
      ...(dependencyGraphReport ? { persistedDependencyGraph: dependencyGraphReport } : {}),
      suggestedModules: chosenModules,
      manifest: finalManifest,
    });
  } catch (error: unknown) {
    return apiError(error, "Failed to detect or connect zero-code target.", 400);
  }
}
