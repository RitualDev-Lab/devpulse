import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { alertIncidents, webhookDeliveries } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { recordAuditEvent } from "@/lib/security/audit";
import {
  buildAndSaveIncidentPostmortem,
  computeIncidentSlaDeadlines,
  evaluateIncidentSlaStatus,
  transitionIncidentLifecycle,
  type IncidentLifecycleState,
} from "@/lib/incidents/engine";
import { replayWebhookDelivery } from "@/lib/alerts/webhook";
import {
  resolveTenantContext,
  tenantErrorResponse,
  withTenant,
} from "@/lib/security/tenant";

export const dynamic = "force-dynamic";

const VALID_LIFECYCLE_STATES = new Set<IncidentLifecycleState>([
  "open",
  "acknowledged",
  "mitigated",
  "resolved",
]);

export async function GET(req: NextRequest) {
  try {
    const resolved = await resolveTenantContext(req, { allowDemo: true });
    if (!resolved.ok) return resolved.response;

    return await withTenant(resolved.tenant, async ({ db: tenantDb, projectWhere, assertOwned }) => {
      const [rawIncidents, deliveries] = await Promise.all([
        tenantDb
          .select()
          .from(alertIncidents)
          .where(projectWhere(alertIncidents.projectId))
          .orderBy(desc(alertIncidents.createdAt))
          .limit(40),
        tenantDb
          .select({
            id: webhookDeliveries.id,
            projectId: webhookDeliveries.projectId,
            incidentId: webhookDeliveries.incidentId,
            channel: webhookDeliveries.channel,
            targetMasked: webhookDeliveries.targetMasked,
            httpStatus: webhookDeliveries.httpStatus,
            ok: webhookDeliveries.ok,
            errorMessage: webhookDeliveries.errorMessage,
            replayedFromId: webhookDeliveries.replayedFromId,
            createdAt: webhookDeliveries.createdAt,
          })
          .from(webhookDeliveries)
          .where(projectWhere(webhookDeliveries.projectId))
          .orderBy(desc(webhookDeliveries.createdAt))
          .limit(30),
      ]);

      for (const inc of rawIncidents) assertOwned(inc);
      for (const del of deliveries) assertOwned(del);

      const nowMs = Date.now();
      const incidents = rawIncidents.map((inc) => ({
        ...inc,
        sla: evaluateIncidentSlaStatus(inc, nowMs),
      }));

      return NextResponse.json({ incidents, deliveries });
    });
  } catch (err) {
    const tErr = tenantErrorResponse(err);
    if (tErr) return tErr;
    console.error("GET /api/v1/incidents error:", err);
    return NextResponse.json({ error: "Failed to load incidents" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const projectId = String(body.projectId || "");
    const action = String(body.action || "");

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

    if (action === "create_incident") {
      const title = String(body.title || "").trim().slice(0, 140);
      const triggerValue = String(body.triggerValue || "Manual incident declared").trim().slice(0, 240);
      const severity = body.severity === "warning" ? "warning" : "critical";
      const ownerUsername =
        body.ownerUsername !== undefined ? String(body.ownerUsername).trim().slice(0, 80) || null : user.githubUsername;

      if (!title) {
        return NextResponse.json({ error: "Missing incident title" }, { status: 400 });
      }

      const nowMs = Date.now();
      const { slaAckDeadlineAt, slaResolveDeadlineAt } = computeIncidentSlaDeadlines({
        severity,
        createdAtMs: nowMs,
      });
      const incidentId = `inc_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

      await db.insert(alertIncidents).values({
        id: incidentId,
        projectId,
        source: "manual",
        title,
        severity,
        triggerValue,
        status: "triggered",
        lifecycleState: "open",
        ownerUsername,
        slaAckDeadlineAt,
        slaResolveDeadlineAt,
        slaBreached: false,
        currentStep: 1,
      });

      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        organizationId: access.project.organizationId,
        workspaceId: access.project.workspaceId,
        projectId,
        action: "incident.created",
        resourceType: "alert_incident",
        resourceId: incidentId,
        headers: req.headers,
        metadata: { title, severity, ownerUsername },
      });

      return NextResponse.json({ success: true, incidentId }, { status: 201 });
    }

    if (action === "transition") {
      const incidentId = String(body.incidentId || "");
      const nextState = String(body.nextState || "") as IncidentLifecycleState;
      const ownerUsername =
        body.ownerUsername !== undefined ? String(body.ownerUsername).trim().slice(0, 80) || null : undefined;

      if (!incidentId || !VALID_LIFECYCLE_STATES.has(nextState)) {
        return NextResponse.json(
          { error: "Invalid incidentId or nextState (open|acknowledged|mitigated|resolved)" },
          { status: 400 }
        );
      }

      await transitionIncidentLifecycle({
        projectId,
        incidentId,
        nextState,
        actorUsername: user.githubUsername,
        userId: user.id,
        organizationId: access.project.organizationId,
        workspaceId: access.project.workspaceId,
        ownerUsername,
        headers: req.headers,
      });

      return NextResponse.json({ success: true, incidentId, nextState });
    }

    if (action === "assign_owner") {
      const incidentId = String(body.incidentId || "");
      const ownerUsername = String(body.ownerUsername || "").trim().slice(0, 80) || null;
      if (!incidentId) {
        return NextResponse.json({ error: "Missing incidentId" }, { status: 400 });
      }

      await db
        .update(alertIncidents)
        .set({ ownerUsername })
        .where(and(eq(alertIncidents.id, incidentId), eq(alertIncidents.projectId, projectId)));

      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        organizationId: access.project.organizationId,
        workspaceId: access.project.workspaceId,
        projectId,
        action: "incident.owner_assigned",
        resourceType: "alert_incident",
        resourceId: incidentId,
        headers: req.headers,
        metadata: { ownerUsername },
      });

      return NextResponse.json({ success: true, incidentId, ownerUsername });
    }

    if (action === "generate_postmortem") {
      const incidentId = String(body.incidentId || "");
      if (!incidentId) {
        return NextResponse.json({ error: "Missing incidentId" }, { status: 400 });
      }

      const markdown = await buildAndSaveIncidentPostmortem(projectId, incidentId);
      if (!markdown) {
        return NextResponse.json({ error: "Incident not found" }, { status: 404 });
      }

      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        organizationId: access.project.organizationId,
        workspaceId: access.project.workspaceId,
        projectId,
        action: "incident.postmortem_generated",
        resourceType: "alert_incident",
        resourceId: incidentId,
        headers: req.headers,
      });

      return NextResponse.json({ success: true, incidentId, markdown });
    }

    if (action === "replay_webhook") {
      const deliveryId = String(body.deliveryId || "");
      if (!deliveryId) {
        return NextResponse.json({ error: "Missing deliveryId" }, { status: 400 });
      }

      const result = await replayWebhookDelivery({ projectId, deliveryId });

      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        organizationId: access.project.organizationId,
        workspaceId: access.project.workspaceId,
        projectId,
        action: "webhook.replayed",
        resourceType: "webhook_delivery",
        resourceId: deliveryId,
        headers: req.headers,
        metadata: { ok: result.ok, channel: result.channel },
      });

      return NextResponse.json(result, { status: result.ok ? 200 : 502 });
    }

    return NextResponse.json({ error: "Unknown incident action" }, { status: 400 });
  } catch (err) {
    console.error("POST /api/v1/incidents error:", err);
    return NextResponse.json({ error: "Failed to process incident action" }, { status: 500 });
  }
}
