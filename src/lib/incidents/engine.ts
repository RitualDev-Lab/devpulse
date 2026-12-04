import { db } from "@/db";
import {
  alertIncidents,
  crashIssues,
  deployments,
  escalationPolicies,
  projects,
} from "@/db/schema";
import { and, desc, eq, ne } from "drizzle-orm";
import { recordAuditEvent } from "@/lib/security/audit";
import {
  computeIncidentSlaDeadlines,
  evaluateIncidentSlaStatus,
  generatePostmortemDraft,
  type IncidentLifecycleState,
  type IncidentSlaEvaluation,
} from "./sla";

export {
  computeIncidentSlaDeadlines,
  evaluateIncidentSlaStatus,
  generatePostmortemDraft,
  type IncidentLifecycleState,
  type IncidentSlaEvaluation,
};

export async function createOrUpdateMonitorIncident(params: {
  project: {
    id: string;
    userId: string;
    organizationId?: string | null;
    workspaceId?: string | null;
    name: string;
    slug: string;
    discordWebhookUrl?: string | null;
    slackWebhookUrl?: string | null;
    telegramBotToken?: string | null;
    telegramChatId?: string | null;
    genericWebhookUrl?: string | null;
    pagerdutyRoutingKey?: string | null;
    opsgenieApiKeyEncrypted?: string | null;
    teamsWebhookUrl?: string | null;
  };
  monitor: { id: string; name: string; url: string };
  status: "up" | "degraded" | "down";
  errorMessage: string | null;
  checkId: string;
}): Promise<{ incidentId: string | null; created: boolean }> {
  const { project, monitor, status, errorMessage } = params;
  const incidentTitle = `Endpoint Down: ${monitor.name}`;

  const [existing] = await db
    .select()
    .from(alertIncidents)
    .where(
      and(
        eq(alertIncidents.projectId, project.id),
        eq(alertIncidents.source, "uptime"),
        eq(alertIncidents.title, incidentTitle),
        ne(alertIncidents.lifecycleState, "resolved")
      )
    )
    .limit(1);

  if (status === "down") {
    if (existing) {
      return { incidentId: existing.id, created: false };
    }

    const [defaultPolicy] = await db
      .select()
      .from(escalationPolicies)
      .where(eq(escalationPolicies.projectId, project.id))
      .limit(1);

    const ackMins = defaultPolicy ? Math.max(1, defaultPolicy.ackTimeoutMinutes) : 15;
    const nowMs = Date.now();
    const { slaAckDeadlineAt, slaResolveDeadlineAt } = computeIncidentSlaDeadlines({
      severity: "critical",
      ackTimeoutMinutes: ackMins,
      createdAtMs: nowMs,
    });

    const incId = `inc_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    await db.insert(alertIncidents).values({
      id: incId,
      projectId: project.id,
      policyId: defaultPolicy?.id || null,
      source: "uptime",
      title: incidentTitle,
      severity: "critical",
      triggerValue: `${monitor.url} (${errorMessage || "HTTP failure"})`,
      status: "triggered",
      lifecycleState: "open",
      ownerUsername: defaultPolicy?.step1Target || null,
      slaAckDeadlineAt,
      slaResolveDeadlineAt,
      slaBreached: false,
      currentStep: 1,
      escalateAt: defaultPolicy ? new Date(nowMs + ackMins * 60_000).toISOString() : null,
    });

    return { incidentId: incId, created: true };
  }

  if (status === "up" && existing && existing.lifecycleState !== "resolved") {
    const nowIso = new Date().toISOString();
    await db
      .update(alertIncidents)
      .set({
        lifecycleState: "mitigated",
        mitigatedAt: existing.mitigatedAt || nowIso,
      })
      .where(eq(alertIncidents.id, existing.id))
      .catch(() => {});
  }

  return { incidentId: existing?.id ?? null, created: false };
}

export async function transitionIncidentLifecycle(params: {
  projectId: string;
  incidentId: string;
  nextState: IncidentLifecycleState;
  actorUsername: string;
  userId: string;
  organizationId?: string | null;
  workspaceId?: string | null;
  ownerUsername?: string | null;
  headers?: Headers;
}) {
  const nowIso = new Date().toISOString();
  const mappedStatus =
    params.nextState === "resolved"
      ? "resolved"
      : params.nextState === "acknowledged" || params.nextState === "mitigated"
      ? "acknowledged"
      : "triggered";

  await db
    .update(alertIncidents)
    .set({
      lifecycleState: params.nextState,
      status: mappedStatus,
      ...(params.ownerUsername !== undefined ? { ownerUsername: params.ownerUsername } : {}),
      ...(params.nextState === "acknowledged"
        ? { acknowledgedBy: params.actorUsername, acknowledgedAt: nowIso }
        : {}),
      ...(params.nextState === "mitigated" ? { mitigatedAt: nowIso } : {}),
      ...(params.nextState === "resolved" ? { resolvedAt: nowIso } : {}),
    })
    .where(and(eq(alertIncidents.id, params.incidentId), eq(alertIncidents.projectId, params.projectId)));

  await recordAuditEvent({
    userId: params.userId,
    actorUsername: params.actorUsername,
    organizationId: params.organizationId,
    workspaceId: params.workspaceId,
    projectId: params.projectId,
    action: `incident.${params.nextState}`,
    resourceType: "alert_incident",
    resourceId: params.incidentId,
    headers: params.headers,
    metadata: { nextState: params.nextState, ownerUsername: params.ownerUsername ?? null },
  });
}

export async function buildAndSaveIncidentPostmortem(projectId: string, incidentId: string) {
  const [[incident], [proj], recentDeploys, topIssues] = await Promise.all([
    db
      .select()
      .from(alertIncidents)
      .where(and(eq(alertIncidents.id, incidentId), eq(alertIncidents.projectId, projectId)))
      .limit(1),
    db.select({ name: projects.name }).from(projects).where(eq(projects.id, projectId)).limit(1),
    db
      .select({
        version: deployments.version,
        commitSha: deployments.commitSha,
        deployedAt: deployments.deployedAt,
        provider: deployments.provider,
      })
      .from(deployments)
      .where(eq(deployments.projectId, projectId))
      .orderBy(desc(deployments.deployedAt))
      .limit(3),
    db
      .select({
        errorName: crashIssues.errorName,
        occurrenceCount: crashIssues.occurrenceCount,
        fingerprint: crashIssues.fingerprint,
      })
      .from(crashIssues)
      .where(eq(crashIssues.projectId, projectId))
      .orderBy(desc(crashIssues.lastSeenAt))
      .limit(3),
  ]);

  if (!incident) return null;

  const markdown = generatePostmortemDraft({
    projectName: proj?.name || "DevPulse Project",
    incident,
    recentDeploys,
    topIssues,
  });

  await db
    .update(alertIncidents)
    .set({ postmortemMarkdown: markdown })
    .where(eq(alertIncidents.id, incident.id));

  return markdown;
}
