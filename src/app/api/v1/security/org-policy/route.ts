import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { orgPolicies } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { requireOrgFleetAdmin } from "@/lib/fleet/access";
import { apiError } from "@/lib/security/api-error";
import { recordAuditEvent } from "@/lib/security/audit";
import {
  applyOrgPolicyToOrgProjects,
  normalizeOrgPolicyInput,
  resolveOrgPolicyForOrganization,
} from "@/lib/security/org-policy";

export const dynamic = "force-dynamic";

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

    const policy = await resolveOrgPolicyForOrganization(gate.org.id);

    if (req.nextUrl.searchParams.get("download") === "1") {
      return new NextResponse(JSON.stringify(policy, null, 2) + "\n", {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="org-policy.json"',
        },
      });
    }

    return NextResponse.json({ policy });
  } catch (err: unknown) {
    return apiError(err, "Failed to load organization policy", 500);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const organizationId =
      typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const gate = await requireOrgFleetAdmin(user, organizationId);
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }

    const normalized = normalizeOrgPolicyInput(gate.org.id, body as Record<string, unknown>);
    if (!normalized.ok) {
      return NextResponse.json({ error: normalized.error }, { status: 400 });
    }

    const { policy } = normalized;
    const nowIso = policy.updatedAt;

    await db
      .insert(orgPolicies)
      .values({
        organizationId: gate.org.id,
        enforcePiiScrubbing: policy.enforcePiiScrubbing,
        approvedPreset: policy.approvedPreset,
        approvedModulesJson: JSON.stringify(policy.approvedModules),
        mcpAllowedToolsJson: policy.mcpAllowedTools
          ? JSON.stringify(policy.mcpAllowedTools)
          : null,
        autoSyncGithubOrg: policy.autoSyncGithubOrg,
        githubOrgLogin: policy.githubOrgLogin,
        updatedByUserId: user.id,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: orgPolicies.organizationId,
        set: {
          enforcePiiScrubbing: policy.enforcePiiScrubbing,
          approvedPreset: policy.approvedPreset,
          approvedModulesJson: JSON.stringify(policy.approvedModules),
          mcpAllowedToolsJson: policy.mcpAllowedTools
            ? JSON.stringify(policy.mcpAllowedTools)
            : null,
          autoSyncGithubOrg: policy.autoSyncGithubOrg,
          githubOrgLogin: policy.githubOrgLogin,
          updatedByUserId: user.id,
          updatedAt: nowIso,
        },
      });

    const appliedProjects =
      body?.applyToOrgProjects !== false
        ? await applyOrgPolicyToOrgProjects(gate.org.id, policy)
        : 0;

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: gate.org.id,
      action: "org.policy_updated",
      resourceType: "org_policy",
      resourceId: gate.org.id,
      headers: req.headers,
      metadata: {
        enforcePiiScrubbing: policy.enforcePiiScrubbing,
        approvedPreset: policy.approvedPreset,
        approvedModules: policy.approvedModules,
        mcpAllowedTools: policy.mcpAllowedTools,
        autoSyncGithubOrg: policy.autoSyncGithubOrg,
        githubOrgLogin: policy.githubOrgLogin,
        appliedProjects,
      },
    });

    return NextResponse.json({
      success: true,
      appliedProjects,
      policy,
    });
  } catch (err: unknown) {
    return apiError(err, "Failed to save organization policy", 500);
  }
}
