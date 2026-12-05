import { NextRequest, NextResponse } from "next/server";
import { and, eq, like } from "drizzle-orm";
import { db } from "@/db";
import { errorEvents, projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { hasFieldPermission, resolveProjectAccess } from "@/lib/security/rbac";
import { recordAuditEvent } from "@/lib/security/audit";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import {
  createExternalTrackerIssue,
  mapTrackerStateToCrashStatus,
  verifyJiraWebhookToken,
  verifyLinearWebhookSignature,
  type ExternalIssueProvider,
} from "@/lib/integrations/issue-tracker";

export const dynamic = "force-dynamic";

/**
 * Bi-directional Linear / Jira crash issue synchronization:
 *  - Authenticated dashboard action: `provider` ("linear"|"jira"), `projectId`, `errorId`, `apiToken`, `teamIdOrKey`
 *  - Inbound signed webhook: Linear (`Linear-Signature` HMAC) or Jira (`X-DevPulse-Webhook-Token`) auto-updates crash status.
 */
export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const linearSig = req.headers.get("linear-signature");
    const jiraToken = req.headers.get("x-devpulse-webhook-token");

    if (linearSig || jiraToken) {
      const provider: ExternalIssueProvider = linearSig ? "linear" : "jira";
      const authentic =
        provider === "linear"
          ? await verifyLinearWebhookSignature({ rawBody, signatureHeader: linearSig })
          : verifyJiraWebhookToken(jiraToken);

      if (!authentic) {
        return NextResponse.json({ error: "Invalid issue tracker webhook signature" }, { status: 401 });
      }

      const payload = rawBody ? (JSON.parse(rawBody) as Record<string, any>) : {};
      const externalKey =
        provider === "linear"
          ? String(payload.data?.identifier || payload.data?.id || "")
          : String(payload.issue?.key || payload.issue?.id || "");
      const stateName =
        provider === "linear"
          ? String(payload.data?.state?.name || payload.data?.state?.type || "")
          : String(payload.issue?.fields?.status?.name || "");

      const targetStatus = mapTrackerStateToCrashStatus(provider, stateName);
      if (!externalKey || !targetStatus) {
        return NextResponse.json({ received: true, updated: 0 });
      }

      const matched = await db
        .select({ id: errorEvents.id, projectId: errorEvents.projectId })
        .from(errorEvents)
        .where(like(errorEvents.githubIssueUrl, `%${externalKey}%`))
        .limit(10);

      let updated = 0;
      for (const row of matched) {
        await db
          .update(errorEvents)
          .set({ status: targetStatus })
          .where(and(eq(errorEvents.id, row.id), eq(errorEvents.projectId, row.projectId)));
        updated++;
      }

      return NextResponse.json({ received: true, provider, externalKey, targetStatus, updated });
    }

    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = rawBody ? (JSON.parse(rawBody) as Record<string, any>) : {};
    const provider = String(body.provider || "").trim().toLowerCase() as ExternalIssueProvider;
    const projectId = String(body.projectId || "").trim();
    const errorId = String(body.errorId || "").trim();
    const apiToken = String(body.apiToken || "").trim();
    const teamIdOrKey = String(body.teamIdOrKey || "").trim();
    const instanceUrl = body.instanceUrl ? String(body.instanceUrl).trim() : null;
    const emailForJiraBasic = body.emailForJiraBasic ? String(body.emailForJiraBasic).trim() : null;

    if (!["linear", "jira"].includes(provider) || !projectId || !errorId) {
      return NextResponse.json(
        { error: "provider ('linear' | 'jira'), projectId, and errorId are required" },
        { status: 400 }
      );
    }

    const access = await resolveProjectAccess(projectId, user);
    if (!access || !hasFieldPermission(access.permissions, "issues:write")) {
      return NextResponse.json(
        { error: "Forbidden: issues:write permission required" },
        { status: 403 }
      );
    }

    const [errRow] = await db
      .select()
      .from(errorEvents)
      .where(and(eq(errorEvents.id, errorId), eq(errorEvents.projectId, projectId)))
      .limit(1);

    if (!errRow) {
      return NextResponse.json({ error: "Crash event not found" }, { status: 404 });
    }

    if (!apiToken || !teamIdOrKey) {
      return NextResponse.json(
        { error: `${provider} apiToken and teamIdOrKey are required` },
        { status: 400 }
      );
    }

    const created = await createExternalTrackerIssue({
      provider,
      apiToken,
      teamIdOrKey,
      instanceUrl,
      emailForJiraBasic,
      title: `[DevPulse] ${errRow.aiGroupTitle || `${errRow.errorName}: ${errRow.message.slice(0, 72)}`}`,
      description: [
        `DevPulse Crash ID: ${errRow.id}`,
        `Error: ${errRow.errorName} — ${errRow.message}`,
        `Runtime / Platform: ${errRow.runtime} / ${errRow.platform}`,
        `Inspect: ${PUBLIC_APP_URL}/dashboard/crashes?project=${access.project.slug}&eventId=${errRow.id}`,
      ].join("\n"),
    });

    await db
      .update(errorEvents)
      .set({ githubIssueUrl: created.url })
      .where(and(eq(errorEvents.id, errRow.id), eq(errorEvents.projectId, projectId)));

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: access.project.organizationId,
      workspaceId: access.project.workspaceId,
      projectId,
      action: `crash.${provider}_issue_created`,
      resourceType: "error_event",
      resourceId: errRow.id,
      headers: req.headers,
      metadata: { externalKey: created.externalKey, url: created.url },
    });

    void projects;
    return NextResponse.json({ success: true, issue: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/v1/crashes/issues error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to sync external issue" },
      { status: 500 }
    );
  }
}
