import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { fleetEnrollmentTokens, projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { requireOrgFleetAdmin } from "@/lib/fleet/access";
import {
  buildLinuxMdmArtifacts,
  buildMacosMdmArtifacts,
  buildManagedJsonString,
  buildWindowsIntuneScript,
} from "@/lib/fleet/mdm-payloads";
import { apiError } from "@/lib/security/api-error";
import { hashApiKey } from "@/lib/security/api-keys";
import { recordAuditEvent } from "@/lib/security/audit";
import { resolveOrgPolicyForOrganization } from "@/lib/security/org-policy";

export const dynamic = "force-dynamic";

function generateEnrollmentToken(): { rawToken: string; tokenPrefix: string } {
  const secret = crypto.randomBytes(20).toString("hex");
  const rawToken = `dp_enroll_${secret}`;
  return {
    rawToken,
    tokenPrefix: `${rawToken.slice(0, 16)}...`,
  };
}

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const organizationId = req.nextUrl.searchParams.get("organizationId")?.trim() || "";
    const gate = await requireOrgFleetAdmin(user, organizationId);
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }

    const rows = await db
      .select({
        id: fleetEnrollmentTokens.id,
        organizationId: fleetEnrollmentTokens.organizationId,
        projectId: fleetEnrollmentTokens.projectId,
        label: fleetEnrollmentTokens.label,
        tokenPrefix: fleetEnrollmentTokens.tokenPrefix,
        status: fleetEnrollmentTokens.status,
        maxDevices: fleetEnrollmentTokens.maxDevices,
        expiresAt: fleetEnrollmentTokens.expiresAt,
        lastUsedAt: fleetEnrollmentTokens.lastUsedAt,
        createdAt: fleetEnrollmentTokens.createdAt,
      })
      .from(fleetEnrollmentTokens)
      .where(eq(fleetEnrollmentTokens.organizationId, gate.org.id))
      .orderBy(desc(fleetEnrollmentTokens.createdAt));

    return NextResponse.json({
      organizationId: gate.org.id,
      organizationName: gate.org.name,
      tokens: rows,
    });
  } catch (err: unknown) {
    return apiError(err, "Failed to list fleet enrollment tokens", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await ensurePhase4Schema();
    const body = await req.json().catch(() => ({}));
    const organizationId =
      typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
    const label =
      typeof body?.label === "string" && body.label.trim()
        ? body.label.trim().slice(0, 80)
        : "MDM Fleet Rollout";
    const maxDevices = Math.min(
      50000,
      Math.max(1, Math.round(Number(body?.maxDevices || 1000)))
    );
    const expiresInDays = Number(body?.expiresInDays || 0);

    const gate = await requireOrgFleetAdmin(user, organizationId);
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }

    if (!projectId) {
      return NextResponse.json({ error: "Missing target projectId" }, { status: 400 });
    }

    const [proj] = await db
      .select({
        id: projects.id,
        slug: projects.slug,
        organizationId: projects.organizationId,
        userId: projects.userId,
      })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);

    if (!proj || (proj.organizationId !== gate.org.id && proj.userId !== user.id)) {
      return NextResponse.json(
        { error: "Target project must belong to you or this organization." },
        { status: 403 }
      );
    }

    const { rawToken, tokenPrefix } = generateEnrollmentToken();
    const tokenHash = await hashApiKey(rawToken);
    const id = `flenr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const expiresAt =
      Number.isFinite(expiresInDays) && expiresInDays > 0
        ? new Date(Date.now() + expiresInDays * 86_400_000).toISOString()
        : null;

    await db.insert(fleetEnrollmentTokens).values({
      id,
      organizationId: gate.org.id,
      projectId: proj.id,
      createdByUserId: user.id,
      label,
      tokenPrefix,
      tokenHash,
      status: "active",
      maxDevices,
      expiresAt,
    });

    const policy = await resolveOrgPolicyForOrganization(gate.org.id);
    const endpoint =
      (typeof body?.endpoint === "string" && body.endpoint.trim()) || PUBLIC_APP_URL;

    const mdmOpts = {
      orgEnrollmentToken: rawToken,
      endpoint,
      organizationId: gate.org.id,
      organizationName: gate.org.name,
      projectId: proj.id,
      projectSlug: proj.slug,
      policy,
    };

    const macos = buildMacosMdmArtifacts(mdmOpts);
    const windowsIntunePs1 = buildWindowsIntuneScript(mdmOpts);
    const linux = buildLinuxMdmArtifacts(mdmOpts);
    const managedJson = buildManagedJsonString(mdmOpts);

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: gate.org.id,
      projectId: proj.id,
      action: "fleet.token_created",
      resourceType: "fleet_enrollment_token",
      resourceId: id,
      headers: req.headers,
      metadata: { label, maxDevices, tokenPrefix },
    });

    return NextResponse.json({
      success: true,
      token: {
        id,
        label,
        tokenPrefix,
        rawToken,
        maxDevices,
        expiresAt,
      },
      mdmPayloads: {
        managedJson,
        macosMobileConfig: macos.mobileconfigXml,
        macosInstallSh: macos.installScriptSh,
        windowsIntunePs1,
        linuxCurlSh: linux.curlScriptSh,
        linuxAnsibleYaml: linux.ansibleYaml,
      },
    });
  } catch (err: unknown) {
    return apiError(err, "Failed to mint fleet enrollment token", 500);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const tokenId = req.nextUrl.searchParams.get("id")?.trim() || "";
    const organizationId = req.nextUrl.searchParams.get("organizationId")?.trim() || "";
    if (!tokenId || !organizationId) {
      return NextResponse.json(
        { error: "Missing id or organizationId" },
        { status: 400 }
      );
    }

    const gate = await requireOrgFleetAdmin(user, organizationId);
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }

    await db
      .update(fleetEnrollmentTokens)
      .set({ status: "revoked" })
      .where(
        and(
          eq(fleetEnrollmentTokens.id, tokenId),
          eq(fleetEnrollmentTokens.organizationId, gate.org.id)
        )
      );

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: gate.org.id,
      action: "fleet.token_revoked",
      resourceType: "fleet_enrollment_token",
      resourceId: tokenId,
      headers: req.headers,
    });

    return NextResponse.json({ success: true, id: tokenId, status: "revoked" });
  } catch (err: unknown) {
    return apiError(err, "Failed to revoke enrollment token", 500);
  }
}
