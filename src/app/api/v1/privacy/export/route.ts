import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  auditLogs,
  deployments,
  errorEvents,
  pageviews,
  projectReleases,
  structuredLogs,
} from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth";
import { hasFieldPermission, resolveProjectAccess } from "@/lib/security/rbac";
import { getDbForOrganization } from "@/lib/db/tenant-router";
import { scrubTelemetryText } from "@/lib/security/ingest-scrub";
import { recordAuditEvent } from "@/lib/security/audit";
import {
  buildWriteOnlyKeyForbiddenResponse,
  extractRequestApiKey,
} from "@/lib/security/key-scopes";

export const dynamic = "force-dynamic";

/**
 * DPDP Act 2023 & GDPR Article 32 Data Portability Endpoint
 * Exports structured project telemetry and configuration metadata as JSON.
 */
export async function GET(req: NextRequest) {
  if (extractRequestApiKey(req)) {
    return buildWriteOnlyKeyForbiddenResponse("privacy_export");
  }
  const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
  if (!projectId) {
    return NextResponse.json({ error: "projectId query parameter is required" }, { status: 400 });
  }

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const access = await resolveProjectAccess(projectId, user);
  if (!access || !hasFieldPermission(access.permissions, "audit:export")) {
    return NextResponse.json(
      { error: "Forbidden: owner or admin permission (audit:export) required" },
      { status: 403 }
    );
  }
  const canUnmaskPii = hasFieldPermission(access.permissions, "pii:unmask");
  const { db: tenantDb } = await getDbForOrganization(access.project.organizationId);

  const [crashes, events, deploys, releases, logs, audits] = await Promise.all([
    tenantDb.select().from(errorEvents).where(eq(errorEvents.projectId, projectId)).orderBy(desc(errorEvents.createdAt)).limit(500),
    tenantDb.select().from(pageviews).where(eq(pageviews.projectId, projectId)).orderBy(desc(pageviews.createdAt)).limit(500),
    tenantDb.select().from(deployments).where(eq(deployments.projectId, projectId)).orderBy(desc(deployments.createdAt)).limit(200),
    tenantDb.select().from(projectReleases).where(eq(projectReleases.projectId, projectId)).orderBy(desc(projectReleases.releasedAt)).limit(200),
    tenantDb.select().from(structuredLogs).where(eq(structuredLogs.projectId, projectId)).orderBy(desc(structuredLogs.timestampMs)).limit(500),
    db.select().from(auditLogs).where(eq(auditLogs.projectId, projectId)).orderBy(desc(auditLogs.createdAt)).limit(200),
  ]);
  const maskedCrashes = canUnmaskPii
    ? crashes
    : crashes.map((c) => ({ ...c, message: scrubTelemetryText(c.message), stackTrace: c.stackTrace ? scrubTelemetryText(c.stackTrace) : c.stackTrace }));
  const maskedLogs = canUnmaskPii
    ? logs
    : logs.map((l) => ({ ...l, message: scrubTelemetryText(l.message) }));

  await recordAuditEvent({
    userId: user.id,
    actorUsername: user.githubUsername,
    organizationId: access.project.organizationId,
    projectId,
    action: "privacy.data_exported",
    resourceType: "project",
    resourceId: projectId,
    headers: req.headers,
  });

  return new NextResponse(
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        complianceFramework: ["DPDP-2023", "GDPR-Art-20"],
        project: {
          id: access.project.id,
          name: access.project.name,
          slug: access.project.slug,
          githubRepo: access.project.githubRepo,
        },
        crashes: maskedCrashes,
        pageviews: events,
        deployments: deploys,
        releases,
        logs: maskedLogs,
        auditLogs: audits,
      },
      null,
      2
    ),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="devpulse-export-${access.project.slug}.json"`,
        "Cache-Control": "no-store",
      },
    }
  );
}

/**
 * Self-Serve Right-to-Erasure Telemetry Purge (Owner only).
 * Deletes mutable project telemetry (crashes, pageviews, logs) while retaining immutable audit_logs.
 */
export async function DELETE(req: NextRequest) {
  if (extractRequestApiKey(req)) {
    return buildWriteOnlyKeyForbiddenResponse("privacy_export");
  }
  const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
  const confirm = req.nextUrl.searchParams.get("confirm")?.trim();

  if (!projectId || confirm !== "ERASE_TELEMETRY") {
    return NextResponse.json(
      { error: "projectId and confirm=ERASE_TELEMETRY are required" },
      { status: 400 }
    );
  }

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const access = await resolveProjectAccess(projectId, user);
  if (!access || access.role !== "owner") {
    return NextResponse.json({ error: "Forbidden: owner role required for erasure" }, { status: 403 });
  }

  const { db: tenantDb } = await getDbForOrganization(access.project.organizationId);
  await Promise.all([
    tenantDb.delete(errorEvents).where(eq(errorEvents.projectId, projectId)),
    tenantDb.delete(pageviews).where(eq(pageviews.projectId, projectId)),
    tenantDb.delete(structuredLogs).where(eq(structuredLogs.projectId, projectId)),
  ]);

  await recordAuditEvent({
    userId: user.id,
    actorUsername: user.githubUsername,
    organizationId: access.project.organizationId,
    projectId,
    action: "privacy.telemetry_erased",
    resourceType: "project",
    resourceId: projectId,
    headers: req.headers,
  });

  return NextResponse.json({ erased: true, projectId, auditPreserved: true });
}
