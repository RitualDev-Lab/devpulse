export type IncidentLifecycleState = "open" | "acknowledged" | "mitigated" | "resolved";

export interface IncidentSlaEvaluation {
  slaBreached: boolean;
  ackDeadlineAt: string | null;
  resolveDeadlineAt: string | null;
  ackRemainingMs: number | null;
  resolveRemainingMs: number | null;
  phase: "met" | "ack_due" | "resolve_due" | "breached";
}

export function computeIncidentSlaDeadlines(params: {
  severity?: "warning" | "critical";
  ackTimeoutMinutes?: number;
  createdAtMs?: number;
}): { slaAckDeadlineAt: string; slaResolveDeadlineAt: string } {
  const baseMs = params.createdAtMs ?? Date.now();
  const ackMins = Math.max(1, params.ackTimeoutMinutes ?? 15);
  const resolveMins = params.severity === "warning" ? 240 : 120;
  return {
    slaAckDeadlineAt: new Date(baseMs + ackMins * 60_000).toISOString(),
    slaResolveDeadlineAt: new Date(baseMs + resolveMins * 60_000).toISOString(),
  };
}

export function evaluateIncidentSlaStatus(
  inc: {
    status: string;
    lifecycleState?: string | null;
    slaAckDeadlineAt?: string | null;
    slaResolveDeadlineAt?: string | null;
    slaBreached?: boolean | null;
    acknowledgedAt?: string | null;
    resolvedAt?: string | null;
    createdAt: string;
  },
  nowMs = Date.now()
): IncidentSlaEvaluation {
  const state = (inc.lifecycleState ||
    (inc.status === "resolved"
      ? "resolved"
      : inc.status === "acknowledged"
      ? "acknowledged"
      : "open")) as IncidentLifecycleState;
  const ackMs = inc.slaAckDeadlineAt ? Date.parse(inc.slaAckDeadlineAt) : NaN;
  const resolveMs = inc.slaResolveDeadlineAt ? Date.parse(inc.slaResolveDeadlineAt) : NaN;

  const ackRemainingMs = Number.isFinite(ackMs) ? ackMs - nowMs : null;
  const resolveRemainingMs = Number.isFinite(resolveMs) ? resolveMs - nowMs : null;

  if (state === "resolved") {
    return {
      slaBreached: Boolean(inc.slaBreached),
      ackDeadlineAt: inc.slaAckDeadlineAt ?? null,
      resolveDeadlineAt: inc.slaResolveDeadlineAt ?? null,
      ackRemainingMs: 0,
      resolveRemainingMs: 0,
      phase: inc.slaBreached ? "breached" : "met",
    };
  }

  const ackMissed =
    state === "open" && !inc.acknowledgedAt && Number.isFinite(ackMs) && nowMs > ackMs;
  const resolveMissed = Number.isFinite(resolveMs) && nowMs > resolveMs;
  const breached = Boolean(inc.slaBreached) || ackMissed || resolveMissed;

  return {
    slaBreached: breached,
    ackDeadlineAt: inc.slaAckDeadlineAt ?? null,
    resolveDeadlineAt: inc.slaResolveDeadlineAt ?? null,
    ackRemainingMs,
    resolveRemainingMs,
    phase: breached ? "breached" : state === "open" ? "ack_due" : "resolve_due",
  };
}

export function generatePostmortemDraft(input: {
  projectName: string;
  incident: {
    id: string;
    title: string;
    source?: string | null;
    severity: string;
    triggerValue: string;
    anomalyScore?: string | null;
    lifecycleState?: string | null;
    ownerUsername?: string | null;
    slaBreached?: boolean | null;
    createdAt: string;
    acknowledgedAt?: string | null;
    acknowledgedBy?: string | null;
    mitigatedAt?: string | null;
    resolvedAt?: string | null;
  };
  recentDeploys?: Array<{ version: string; commitSha: string | null; deployedAt: string; provider: string }>;
  topIssues?: Array<{ errorName: string; occurrenceCount: number; fingerprint: string }>;
}): string {
  const { projectName, incident, recentDeploys = [], topIssues = [] } = input;
  const startMs = Date.parse(incident.createdAt);
  const endMs = incident.resolvedAt ? Date.parse(incident.resolvedAt) : Date.now();
  const durationMins =
    Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(1, Math.round((endMs - startMs) / 60_000))
      : 0;

  const lines = [
    `# Postmortem: ${incident.title}`,
    "",
    `- **Project:** ${projectName}`,
    `- **Incident ID:** \`${incident.id}\``,
    `- **Severity / Source:** ${incident.severity.toUpperCase()} (${incident.source || "alert_rule"})`,
    `- **Lifecycle State:** ${incident.lifecycleState || "open"}`,
    `- **Incident Owner:** ${incident.ownerUsername || incident.acknowledgedBy || "Unassigned"}`,
    `- **Duration:** ${durationMins} minute(s)`,
    `- **SLA Status:** ${incident.slaBreached ? "BREACHED" : "Within SLA"}`,
    "",
    "## 1. Impact & Trigger Summary",
    `- **Trigger:** ${incident.triggerValue}${incident.anomalyScore ? ` (${incident.anomalyScore})` : ""}`,
    "",
    "## 2. Timeline (UTC)",
    `- **Opened:** ${incident.createdAt}`,
    incident.acknowledgedAt
      ? `- **Acknowledged:** ${incident.acknowledgedAt}${incident.acknowledgedBy ? ` by @${incident.acknowledgedBy}` : ""}`
      : "- **Acknowledged:** Pending",
    incident.mitigatedAt ? `- **Mitigated:** ${incident.mitigatedAt}` : null,
    incident.resolvedAt ? `- **Resolved:** ${incident.resolvedAt}` : "- **Resolved:** Ongoing",
    "",
    "## 3. Correlated Deployments & Crash Issues",
    ...(recentDeploys.length > 0
      ? recentDeploys.map(
          (d) =>
            `- Deploy \`${d.version}\` (${d.provider}${d.commitSha ? `, commit ${d.commitSha.slice(0, 7)}` : ""}) at ${d.deployedAt}`
        )
      : ["- No recent deployments recorded around this incident window."]),
    ...(topIssues.length > 0
      ? topIssues.map(
          (iss) =>
            `- Crash Issue \`${iss.errorName}\` (${iss.occurrenceCount} occurrences, fingerprint \`${iss.fingerprint.slice(0, 10)}\`)`
        )
      : []),
    "",
    "## 4. Follow-Up Action Items",
    "- [ ] Verify regression test coverage for the root-cause code path",
    "- [ ] Confirm alert threshold & escalation timeout tuning",
    "- [ ] Review automated rollback / canary gate rules",
  ];

  return lines.filter((l) => l !== null).join("\n");
}
