import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { alertIncidents, alertRules, projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { hasFieldPermission, resolveProjectAccess } from "@/lib/security/rbac";
import { recordAuditEvent } from "@/lib/security/audit";
import {
  computeMuteUntilIso,
  isValidAlertInteractiveAction,
  verifyAlertActionToken,
  verifySlackRequestSignature,
  type AlertInteractiveAction,
} from "@/lib/alerts/interactive";

export const dynamic = "force-dynamic";

async function applyInteractiveIncidentAction(params: {
  incidentId: string;
  projectId: string;
  action: AlertInteractiveAction;
  actorUsername: string;
  actorUserId?: string | null;
  sourceChannel: string;
  headers: Headers;
}) {
  const [incident] = await db
    .select()
    .from(alertIncidents)
    .where(and(eq(alertIncidents.id, params.incidentId), eq(alertIncidents.projectId, params.projectId)))
    .limit(1);

  if (!incident) {
    return NextResponse.json({ error: "Alert incident not found" }, { status: 404 });
  }

  const [proj] = await db
    .select({
      userId: projects.userId,
      organizationId: projects.organizationId,
      workspaceId: projects.workspaceId,
    })
    .from(projects)
    .where(eq(projects.id, params.projectId))
    .limit(1);

  const nowIso = new Date().toISOString();
  let muteUntilIso: string | null = null;

  if (params.action === "ack") {
    await db
      .update(alertIncidents)
      .set({
        status: "acknowledged",
        lifecycleState: "acknowledged",
        acknowledgedBy: params.actorUsername,
        acknowledgedAt: nowIso,
      })
      .where(and(eq(alertIncidents.id, params.incidentId), eq(alertIncidents.projectId, params.projectId)));
  } else if (params.action === "resolve") {
    await db
      .update(alertIncidents)
      .set({
        status: "resolved",
        lifecycleState: "resolved",
        acknowledgedBy: incident.acknowledgedBy || params.actorUsername,
        acknowledgedAt: incident.acknowledgedAt || nowIso,
        resolvedAt: nowIso,
      })
      .where(and(eq(alertIncidents.id, params.incidentId), eq(alertIncidents.projectId, params.projectId)));
  } else {
    muteUntilIso = computeMuteUntilIso(params.action);
    await db
      .update(alertIncidents)
      .set({
        status: "acknowledged",
        lifecycleState: "mitigated",
        acknowledgedBy: params.actorUsername,
        acknowledgedAt: incident.acknowledgedAt || nowIso,
        mitigatedAt: nowIso,
        escalateAt: null,
      })
      .where(and(eq(alertIncidents.id, params.incidentId), eq(alertIncidents.projectId, params.projectId)));

    if (incident.ruleId) {
      await db
        .update(alertRules)
        .set({ lastTriggeredAt: muteUntilIso, updatedAt: nowIso })
        .where(and(eq(alertRules.id, incident.ruleId), eq(alertRules.projectId, params.projectId)));
    }
  }

  await recordAuditEvent({
    userId: params.actorUserId || proj?.userId || "interactive_webhook",
    actorUsername: params.actorUsername,
    organizationId: proj?.organizationId || null,
    workspaceId: proj?.workspaceId || null,
    projectId: params.projectId,
    action: `alert.interactive_${params.action}`,
    resourceType: "alert_incident",
    resourceId: params.incidentId,
    headers: params.headers,
    metadata: {
      sourceChannel: params.sourceChannel,
      muteUntil: muteUntilIso,
    },
  });

  return NextResponse.json({
    ok: true,
    incidentId: params.incidentId,
    projectId: params.projectId,
    action: params.action,
    ...(muteUntilIso ? { mutedUntil: muteUntilIso } : {}),
  });
}

/**
 * Signed one-click Ack / Mute / Resolve endpoint linked from Slack Block Kit & PagerDuty notifications.
 */
export async function GET(req: NextRequest) {
  const incidentId = req.nextUrl.searchParams.get("incidentId")?.trim() || "";
  const projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
  const action = req.nextUrl.searchParams.get("action")?.trim() || "";
  const token = req.nextUrl.searchParams.get("token")?.trim() || "";

  if (!incidentId || !projectId || !isValidAlertInteractiveAction(action) || !token) {
    return NextResponse.json(
      { error: "Missing incidentId, projectId, valid action, or token" },
      { status: 400 }
    );
  }

  const verified = await verifyAlertActionToken({ token, incidentId, projectId, action });
  if (!verified.valid) {
    return NextResponse.json({ error: verified.reason || "Invalid action token" }, { status: 401 });
  }

  return applyInteractiveIncidentAction({
    incidentId,
    projectId,
    action,
    actorUsername: "interactive-link",
    sourceChannel: "signed_link",
    headers: req.headers,
  });
}

/**
 * Accepts Slack Block Kit interactive payloads (HMAC signed with SLACK_SIGNING_SECRET),
 * signed JSON payloads, or authenticated session users with `alerts:ack` permission.
 */
export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const contentType = req.headers.get("content-type") || "";
    const slackSig = req.headers.get("x-slack-signature");
    const slackTs = req.headers.get("x-slack-request-timestamp");

    if (contentType.includes("application/x-www-form-urlencoded") || slackSig) {
      const okSlack = await verifySlackRequestSignature({
        rawBody,
        timestampHeader: slackTs,
        signatureHeader: slackSig,
      });
      if (!okSlack) {
        return NextResponse.json({ error: "Invalid Slack request signature" }, { status: 401 });
      }
      const params = new URLSearchParams(rawBody);
      const slackPayloadRaw = params.get("payload");
      if (!slackPayloadRaw) {
        return NextResponse.json({ error: "Missing Slack payload field" }, { status: 400 });
      }
      const slackPayload = JSON.parse(slackPayloadRaw) as {
        user?: { username?: string; id?: string };
        actions?: Array<{ action_id?: string; value?: string }>;
      };
      const firstAction = slackPayload.actions?.[0];
      const parsedValue = firstAction?.value ? (JSON.parse(firstAction.value) as Record<string, string>) : {};
      const incidentId = String(parsedValue.incidentId || "");
      const projectId = String(parsedValue.projectId || "");
      const action = String(parsedValue.action || firstAction?.action_id || "");
      if (!incidentId || !projectId || !isValidAlertInteractiveAction(action)) {
        return NextResponse.json({ error: "Invalid Slack interactive action payload" }, { status: 400 });
      }
      return applyInteractiveIncidentAction({
        incidentId,
        projectId,
        action,
        actorUsername: slackPayload.user?.username || slackPayload.user?.id || "slack_operator",
        sourceChannel: "slack_interactivity",
        headers: req.headers,
      });
    }

    const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    const incidentId = String(body.incidentId || "");
    const projectId = String(body.projectId || "");
    const action = String(body.action || "");
    const token = body.token ? String(body.token) : "";

    if (!incidentId || !projectId || !isValidAlertInteractiveAction(action)) {
      return NextResponse.json(
        { error: "Missing incidentId, projectId, or valid action (ack | mute_1h | mute_24h | resolve)" },
        { status: 400 }
      );
    }

    if (token) {
      const verified = await verifyAlertActionToken({ token, incidentId, projectId, action });
      if (!verified.valid) {
        return NextResponse.json({ error: verified.reason || "Invalid action token" }, { status: 401 });
      }
      return applyInteractiveIncidentAction({
        incidentId,
        projectId,
        action,
        actorUsername: "signed-webhook",
        sourceChannel: "signed_json",
        headers: req.headers,
      });
    }

    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const access = await resolveProjectAccess(projectId, user);
    if (!access || !hasFieldPermission(access.permissions, "alerts:ack")) {
      return NextResponse.json(
        { error: "Forbidden: alerts:ack permission required" },
        { status: 403 }
      );
    }

    return applyInteractiveIncidentAction({
      incidentId,
      projectId,
      action,
      actorUsername: user.githubUsername,
      actorUserId: user.id,
      sourceChannel: "dashboard",
      headers: req.headers,
    });
  } catch (err) {
    console.error("POST /api/v1/alerts/interactive error:", err);
    return NextResponse.json({ error: "Failed to process interactive alert action" }, { status: 500 });
  }
}
