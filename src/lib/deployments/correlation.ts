import crypto from "node:crypto";
import { and, desc, eq, gte, ne } from "drizzle-orm";
import { db } from "@/db";
import { alertIncidents, deployments, errorEvents, escalationPolicies, projects, sourceMaps } from "@/db/schema";
import { resolveUserStorageContext } from "@/lib/storage/quota";
import { getR2ObjectText } from "@/lib/storage/r2";
import { extractStackTraceFromR2Payload, symbolicateStackTrace, type SymbolicatedFrame } from "@/lib/telemetry/symbolicator";
import { checkAndAutoRollbackFlags } from "@/lib/flags/flag-engine";
import { computeIncidentSlaDeadlines } from "@/lib/incidents/engine";
import { recordAuditEvent } from "@/lib/security/audit";
import { isValidProjectR2ObjectKey } from "@/lib/security/ssrf";
import {
  assessDeployCrashRegression,
  type DeployRegressionAssessment,
  type DeployRegressionInput,
} from "./assessment";

export {
  assessDeployCrashRegression,
  type DeployRegressionAssessment,
  type DeployRegressionInput,
};

/**
 * Resolves full R2 stack trace (when offloaded) and symbolicates against matching uploaded source maps.
 */
export async function resolveSymbolicatedStackForCrash(params: {
  projectId: string;
  projectUserId: string;
  version?: string | null;
  stackTrace?: string | null;
  r2ObjectKey?: string | null;
}): Promise<{
  fullStack: string;
  decodedTrace: string;
  symbolicatedCount: number;
  matchedMaps: string[];
  topFrame: SymbolicatedFrame | null;
}> {
  let fullStack = params.stackTrace || "";
  const storageCtx = await resolveUserStorageContext(params.projectUserId).catch(() => null);

  if (
    params.r2ObjectKey &&
    storageCtx?.credentials &&
    isValidProjectR2ObjectKey(params.r2ObjectKey, params.projectId, params.projectUserId)
  ) {
    const rawPayload = await getR2ObjectText(storageCtx.credentials, params.r2ObjectKey).catch(() => null);
    if (rawPayload) {
      fullStack = extractStackTraceFromR2Payload(rawPayload, fullStack);
    }
  }

  if (!fullStack || !storageCtx?.credentials) {
    return {
      fullStack,
      decodedTrace: fullStack,
      symbolicatedCount: 0,
      matchedMaps: [],
      topFrame: null,
    };
  }

  const mapRows = params.version
    ? await db
        .select()
        .from(sourceMaps)
        .where(and(eq(sourceMaps.projectId, params.projectId), eq(sourceMaps.version, params.version)))
        .orderBy(desc(sourceMaps.createdAt))
        .limit(25)
    : await db
        .select()
        .from(sourceMaps)
        .where(eq(sourceMaps.projectId, params.projectId))
        .orderBy(desc(sourceMaps.createdAt))
        .limit(20);

  if (mapRows.length === 0) {
    return {
      fullStack,
      decodedTrace: fullStack,
      symbolicatedCount: 0,
      matchedMaps: [],
      topFrame: null,
    };
  }

  const artifacts = (
    await Promise.all(
      mapRows.map(async (m) => {
        const content = await getR2ObjectText(storageCtx.credentials!, m.r2ObjectKey).catch(() => null);
        return content ? { filePath: m.filePath, content } : null;
      })
    )
  ).filter((item): item is { filePath: string; content: string } => item !== null);

  if (artifacts.length === 0) {
    return {
      fullStack,
      decodedTrace: fullStack,
      symbolicatedCount: 0,
      matchedMaps: [],
      topFrame: null,
    };
  }

  const sym = symbolicateStackTrace(fullStack, artifacts);
  const topFrame = sym.frames.find((f) => f.symbolicated) || sym.frames[0] || null;

  return {
    fullStack,
    decodedTrace: sym.decodedTrace || fullStack,
    symbolicatedCount: sym.symbolicatedCount,
    matchedMaps: sym.matchedMaps,
    topFrame,
  };
}

/**
 * Correlates a newly recorded deployment/release with crash bursts, source-map symbolication,
 * auto-rollback of unsafe feature flags, and incident creation.
 */
export async function correlateDeployWithCrashesAndFlags(params: {
  projectId: string;
  deploymentId?: string;
  version: string;
  commitSha?: string | null;
  provider: string;
  deployer?: string | null;
}) {
  const cutoffIso = new Date(Date.now() - 2 * 3600_000).toISOString();

  const [proj] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, params.projectId))
    .limit(1);
  if (!proj) return null;

  const recentCrashes = await db
    .select({
      id: errorEvents.id,
      version: errorEvents.version,
      commitSha: errorEvents.commitSha,
      errorName: errorEvents.errorName,
      message: errorEvents.message,
      stackTrace: errorEvents.stackTrace,
      r2ObjectKey: errorEvents.r2ObjectKey,
      createdAt: errorEvents.createdAt,
    })
    .from(errorEvents)
    .where(and(eq(errorEvents.projectId, params.projectId), gte(errorEvents.createdAt, cutoffIso)))
    .orderBy(desc(errorEvents.createdAt))
    .limit(50);

  const assessment = assessDeployCrashRegression({
    version: params.version,
    commitSha: params.commitSha,
    crashes: recentCrashes,
  });

  if (params.deploymentId && assessment.matchedCrashCount > 0) {
    await db
      .update(deployments)
      .set({ crashCount: assessment.matchedCrashCount })
      .where(eq(deployments.id, params.deploymentId))
      .catch(() => {});
  }

  const rollbackResult = await checkAndAutoRollbackFlags(params.projectId).catch(() => ({
    checked: 0,
    rolledBack: [],
  }));

  let symbolicatedSummary: string | null = null;
  if (assessment.representativeCrash) {
    const sym = await resolveSymbolicatedStackForCrash({
      projectId: params.projectId,
      projectUserId: proj.userId,
      version: params.version,
      stackTrace: assessment.representativeCrash.stackTrace,
      r2ObjectKey: assessment.representativeCrash.r2ObjectKey,
    }).catch(() => null);

    if (sym?.topFrame?.originalFile) {
      symbolicatedSummary = `${sym.topFrame.originalFile}:${sym.topFrame.originalLine ?? 0}`;
    }
  }

  let incidentId: string | null = null;
  if (assessment.isRegressionSpike) {
    const incTitle = `Deploy Regression: ${params.version}`;
    const [existing] = await db
      .select({ id: alertIncidents.id })
      .from(alertIncidents)
      .where(
        and(
          eq(alertIncidents.projectId, params.projectId),
          eq(alertIncidents.source, "crash"),
          eq(alertIncidents.title, incTitle),
          ne(alertIncidents.lifecycleState, "resolved")
        )
      )
      .limit(1);

    if (!existing) {
      const [policy] = await db
        .select()
        .from(escalationPolicies)
        .where(eq(escalationPolicies.projectId, params.projectId))
        .limit(1);

      const nowMs = Date.now();
      const { slaAckDeadlineAt, slaResolveDeadlineAt } = computeIncidentSlaDeadlines({
        severity: "critical",
        ackTimeoutMinutes: policy?.ackTimeoutMinutes ?? 15,
        createdAtMs: nowMs,
      });

      incidentId = `inc_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      await db.insert(alertIncidents).values({
        id: incidentId,
        projectId: params.projectId,
        policyId: policy?.id ?? null,
        source: "crash",
        title: incTitle,
        severity: "critical",
        triggerValue: `${assessment.matchedCrashCount || recentCrashes.length} crash(es) linked to commit ${(params.commitSha || "unknown").slice(0, 7)}${symbolicatedSummary ? ` @ ${symbolicatedSummary}` : ""}`,
        status: "triggered",
        lifecycleState: "open",
        ownerUsername: params.deployer || policy?.step1Target || null,
        slaAckDeadlineAt,
        slaResolveDeadlineAt,
        slaBreached: false,
        currentStep: 1,
      });
    } else {
      incidentId = existing.id;
    }

    await recordAuditEvent({
      userId: proj.userId,
      actorUsername: params.deployer || params.provider,
      organizationId: proj.organizationId,
      workspaceId: proj.workspaceId,
      projectId: params.projectId,
      action: "deployment.regression_correlated",
      resourceType: "deployment",
      resourceId: params.deploymentId || params.version,
      metadata: {
        version: params.version,
        commitSha: params.commitSha ?? null,
        matchedCrashCount: assessment.matchedCrashCount,
        symbolicatedSummary,
        rolledBackFlags: rollbackResult.rolledBack,
        incidentId,
      },
    });
  }

  return {
    assessment,
    symbolicatedSummary,
    rolledBackFlags: rollbackResult.rolledBack,
    incidentId,
  };
}
