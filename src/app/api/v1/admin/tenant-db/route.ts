import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { organizationMembers, organizations } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { recordAuditEvent } from "@/lib/security/audit";
import { canSessionAccessOrgScope } from "@/lib/security/session-scope";
import {
  getTenantDatabaseDescriptor,
  provisionTenantDatabase,
  type TenantIsolationMode,
} from "@/lib/db/tenant-router";
import { getRuntimeAdapterStatus } from "@/lib/runtime/adapters";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const organizationId = req.nextUrl.searchParams.get("organizationId")?.trim();
    if (!organizationId) {
      return NextResponse.json({ error: "Missing organizationId" }, { status: 400 });
    }
    if (!canSessionAccessOrgScope(user, organizationId)) {
      return NextResponse.json({ error: "Forbidden: SSO session org mismatch" }, { status: 403 });
    }

    const [member] = await db
      .select()
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, organizationId),
          eq(organizationMembers.userId, user.id),
          eq(organizationMembers.status, "active")
        )
      )
      .limit(1);

    if (!member || (member.role !== "owner" && member.role !== "admin")) {
      return NextResponse.json({ error: "Forbidden: Org Admin/Owner required" }, { status: 403 });
    }

    await ensurePhase4Schema();
    const descriptor = await getTenantDatabaseDescriptor(organizationId);
    const runtime = getRuntimeAdapterStatus();

    return NextResponse.json({
      tenantDatabase: descriptor,
      runtime,
    });
  } catch (err) {
    console.error("GET /api/v1/admin/tenant-db error:", err);
    return NextResponse.json({ error: "Failed to inspect tenant DB config" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = (await req.json()) as {
      organizationId?: string;
      isolationMode?: TenantIsolationMode;
      tursoDatabaseUrl?: string;
      tursoAuthToken?: string;
      tursoRegion?: string;
    };

    const organizationId = String(body.organizationId || "").trim();
    if (!organizationId) {
      return NextResponse.json({ error: "Missing organizationId" }, { status: 400 });
    }
    if (!canSessionAccessOrgScope(user, organizationId)) {
      return NextResponse.json({ error: "Forbidden: SSO session org mismatch" }, { status: 403 });
    }

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) return NextResponse.json({ error: "Organization not found" }, { status: 404 });

    const [member] = await db
      .select()
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, organizationId),
          eq(organizationMembers.userId, user.id),
          eq(organizationMembers.status, "active")
        )
      )
      .limit(1);
    if (!member || (member.role !== "owner" && member.role !== "admin")) {
      return NextResponse.json({ error: "Forbidden: Org Admin/Owner required" }, { status: 403 });
    }

    await ensurePhase4Schema();
    const mode: TenantIsolationMode =
      body.isolationMode === "dedicated_turso" || body.isolationMode === "postgres_rls"
        ? body.isolationMode
        : "shared";

    const result = await provisionTenantDatabase({
      organizationId,
      orgSlug: org.slug,
      isolationMode: mode,
      tursoDatabaseUrl: body.tursoDatabaseUrl,
      tursoAuthToken: body.tursoAuthToken,
      tursoRegion: body.tursoRegion,
    });

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId,
      action: "tenant_db.provisioned",
      resourceType: "tenant_database",
      resourceId: organizationId,
      headers: req.headers,
      metadata: { isolationMode: mode, region: result.tursoRegion },
    });

    return NextResponse.json({ success: true, tenantDatabase: result });
  } catch (err) {
    console.error("POST /api/v1/admin/tenant-db error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Tenant database provisioning failed" },
      { status: 400 }
    );
  }
}
