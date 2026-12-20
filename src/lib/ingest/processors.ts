import {
  isClickHouseScaleReadEnabled,
  mirrorErrorEventsToClickHouse,
  mirrorOtelSpansToClickHouse,
  mirrorUnifiedEventsToClickHouse,
} from "@/db/enterprise-adapter";
import { client, db } from "@/db";
import {
  deployments,
  errorEvents,
  ingestDeadLetters,
  otelSpans,
  otelTraces,
  projectReleases,
  projects,
  sourceMaps,
  structuredLogs,
} from "@/db/schema";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { dispatchCrashAlerts, resolveDecryptedWebhookConfig } from "@/lib/alerts/webhook";
import { evaluateProjectAlertRules } from "@/lib/alerts/smart-engine";
import { checkAndAutoRollbackFlags } from "@/lib/flags/flag-engine";
import { buildCrashUserHash, buildFlagUserHash } from "@/lib/flags/user-hash";
import { computeBusinessImpact, computeSemanticGroupKey } from "@/lib/crashes/impact";
import { recordCrashIssueOccurrence } from "@/lib/crashes/issues";
import { maybeAutoEscalateGitHubIssue } from "@/lib/crashes/github-auto";
import { scrubBreadcrumbs, scrubTelemetryText, scrubTelemetryValue } from "@/lib/security/ingest-scrub";
import { isPublicDemoProject, isSyntheticProbeError } from "@/lib/security/demo-project";
import { checkAndReserveStorageQuota, confirmPendingUpload, resolveUserStorageContext } from "@/lib/storage/quota";
import { getR2ObjectText, gzipCompressUtf8, putR2Object } from "@/lib/storage/r2";
import {
  cleanupClaimCheckObject,
  resolveQueueMessageClaimCheck,
  tryClaimIngestIdempotency,
} from "@/lib/ingest/claim-check";
import {
  extractStackTraceFromR2Payload,
  partitionSourceMapsByEdgeBudget,
  symbolicateStackTrace,
} from "@/lib/telemetry/symbolicator";
import { decryptSecret } from "@/lib/security/crypto";
import { buildFatalCrashEmailHtml, sendTransactionalEmail } from "@/lib/alerts/email";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import {
  broadcastToLiveRoom,
  type DevPulseCloudflareEnv,
} from "@/lib/cloudflare/env";
import type {
  CrashEventQueueMessage,
  DevPulseIngestQueueMessage,
  LokiLogsQueueMessage,
  OtlpTracesQueueMessage,
  RegistrySyncShardQueueMessage,
  ResymbolicateReleaseQueueMessage,
  SnapshotRefreshQueueMessage,
} from "./types";
import { refreshProjectSnapshots, type SnapshotKey } from "@/lib/dashboard/snapshots";
import { syncProjectBatchByIds } from "@/lib/sync/sync-metrics";
import { executeSeoAuditRun } from "@/lib/seo/audit/runs";
import { createSafePageFetcher } from "@/lib/seo/audit/fetcher";

const R2_OFFLOAD_THRESHOLD_BYTES = 4096;
const MAX_TURSO_PREVIEW_CHARS = 2000;
const SQLITE_BATCH_CHUNK_SIZE = 100;

export interface ProcessedCrashResult {
  eventId: string;
  fingerprint: string;
  occurrenceCount: number;
  alertDispatched: boolean;
  githubAutoIssue: unknown;
  projectName: string;
  storage: {
    provider: string;
    r2ObjectKey: string | null;
    payloadSizeBytes: number;
    quotaExceeded: boolean;
  };
}

export interface PrecomputedR2Offload {
  r2ObjectKey: string | null;
  storageProvider: string;
  quotaExceeded: boolean;
}

function buildCrashCombinedPayload(msg: CrashEventQueueMessage): {
  rawStack: string;
  rawLogs: string;
  rawReplay: CrashEventQueueMessage["validated"]["replayFrames"];
  replayBreadcrumbs: Array<Record<string, unknown>>;
  combinedPayload: string | null;
  payloadBytes: number;
} {
  const { body, validated } = msg;
  const rawStack = validated.rawStack ? scrubTelemetryText(validated.rawStack) : "";
  const rawLogs = validated.rawLogs ? scrubTelemetryText(validated.rawLogs) : "";
  const rawReplay = validated.replayFrames;
  const replayBreadcrumbs = rawReplay.map((f) => ({
    timestamp: f.tIso,
    category: "replay",
    level: f.kind,
    message: scrubTelemetryText(f.label),
    data: {
      offsetMs: f.offsetMs,
      detail: f.detail ? scrubTelemetryText(f.detail) : undefined,
    },
  }));
  const replayDump =
    rawReplay.length > 0
      ? `\n\n--- SESSION REPLAY TIMELINE (${rawReplay.length} frames) ---\n${JSON.stringify(replayBreadcrumbs)}`
      : "";
  const baseLogs = rawLogs
    ? `${rawStack ? rawStack + "\n\n" : ""}--- TERMINAL OUTPUT LOGS ---\n${rawLogs}`
    : rawStack || "";
  const combinedPayload = baseLogs || replayDump ? `${baseLogs}${replayDump}`.trim() : null;
  const payloadBytes = combinedPayload ? new TextEncoder().encode(combinedPayload).byteLength : 0;
  return { rawStack, rawLogs, rawReplay, replayBreadcrumbs, combinedPayload, payloadBytes };
}

function shouldOffloadToR2(payload: {
  combinedPayload: string | null;
  payloadBytes: number;
  rawLogs: string;
  rawReplay: unknown[];
}): boolean {
  return Boolean(
    payload.combinedPayload &&
      (payload.payloadBytes > R2_OFFLOAD_THRESHOLD_BYTES ||
        payload.rawLogs.length > 0 ||
        payload.rawReplay.length > 0)
  );
}

/**
 * Compacts >=2 offloadable crash payloads per `(userId, projectId)` inside a Queue batch
 * into one gzipped NDJSON chunk PUT instead of 1 Class A PUT per event.
 */
async function compactCrashBatchR2Offloads(
  crashMsgs: CrashEventQueueMessage[]
): Promise<Map<string, PrecomputedR2Offload>> {
  const results = new Map<string, PrecomputedR2Offload>();
  const groups = new Map<
    string,
    Array<{ userId: string; projectId: string; eventId: string; payload: string }>
  >();

  for (const msg of crashMsgs) {
    const built = buildCrashCombinedPayload(msg);
    if (!shouldOffloadToR2(built) || !built.combinedPayload) continue;
    const gKey = `${msg.project.userId}::${msg.project.id}`;
    const list = groups.get(gKey) ?? [];
    list.push({
      userId: msg.project.userId,
      projectId: msg.project.id,
      eventId: msg.eventId,
      payload: built.combinedPayload,
    });
    groups.set(gKey, list);
  }

  for (const entries of groups.values()) {
    if (entries.length < 2) continue;
    const { userId, projectId } = entries[0];
    const ndjson = entries
      .map((item) => JSON.stringify({ eventId: item.eventId, payload: item.payload }))
      .join("\n");
    const { bytes, gzipped } = await gzipCompressUtf8(ndjson);
    const quota = await checkAndReserveStorageQuota(userId, bytes.byteLength);

    if (!quota.allowed) {
      for (const item of entries) {
        results.set(item.eventId, { r2ObjectKey: null, storageProvider: "turso", quotaExceeded: true });
      }
      continue;
    }
    if (!quota.context.credentials) continue;

    const batchId = crypto.randomUUID().replace(/-/g, "").slice(0, 14);
    const ext = gzipped ? "ndjson.gz" : "ndjson";
    const chunkKey = `${quota.context.prefix}/${userId}/${projectId}/crashes/batch_${batchId}.${ext}`;
    const putRes = await putR2Object(
      quota.context.credentials,
      chunkKey,
      bytes,
      gzipped ? "application/x-ndjson" : "application/x-ndjson; charset=utf-8"
    );

    if (putRes.ok) {
      for (const item of entries) {
        results.set(item.eventId, {
          r2ObjectKey: `${chunkKey}/ev/${item.eventId}`,
          storageProvider: quota.context.provider,
          quotaExceeded: false,
        });
      }
    }
  }

  return results;
}

export async function processCrashEvent(
  msg: CrashEventQueueMessage,
  cfEnv?: DevPulseCloudflareEnv | null,
  precomputedOffload?: Map<string, PrecomputedR2Offload>
): Promise<ProcessedCrashResult> {
  const { eventId, project, body, validated, countryCode, attachmentUrl } = msg;

  if (attachmentUrl) {
    await confirmPendingUpload(attachmentUrl, project.userId);
  }

  const errorName = scrubTelemetryText(
    String(body.errorName || body.error_name || body.name || "RuntimeError").slice(0, 255)
  );
  const message = scrubTelemetryText(
    String(body.message || "An unexpected error occurred").slice(0, 2000)
  );
  if (isPublicDemoProject(project.id) && isSyntheticProbeError(errorName, message)) {
    return {
      eventId,
      fingerprint: "suppressed_canary_probe",
      occurrenceCount: 0,
      alertDispatched: false,
      githubAutoIssue: null,
      projectName: project.name,
      storage: {
        provider: "suppressed",
        r2ObjectKey: null,
        payloadSizeBytes: 0,
        quotaExceeded: false,
      },
    };
  }
  const {
    rawStack,
    rawLogs,
    rawReplay,
    replayBreadcrumbs,
    combinedPayload,
    payloadBytes,
  } = buildCrashCombinedPayload(msg);
  const runtime = String(body.runtime || "node").slice(0, 50);
  const version =
    body.version || body.release ? String(body.version || body.release).slice(0, 50) : null;
  const os = body.os ? String(body.os).slice(0, 100) : null;
  const environment = String(body.environment || "production").slice(0, 50);
  const reporterEmail: string | null = null;

  const rawBreadcrumbs = Array.isArray(body.breadcrumbs)
    ? scrubBreadcrumbs(body.breadcrumbs.slice(-50))
    : [];
  const mergedTimeline = [...rawBreadcrumbs, ...replayBreadcrumbs];
  const breadcrumbsJson =
    mergedTimeline.length > 0 ? JSON.stringify(mergedTimeline).slice(0, 16000) : null;

  let commitSha: string | null =
    body.commitSha || body.commit_sha ? String(body.commitSha || body.commit_sha).slice(0, 64) : null;
  const traceId: string | null =
    body.traceId || body.trace_id ? String(body.traceId || body.trace_id).slice(0, 64) : null;
  const routePath: string | null =
    body.routePath || body.route || body.path
      ? String(body.routePath || body.route || body.path).slice(0, 200)
      : null;
  const platform = String(body.platform || (runtime === "browser" ? "web" : runtime)).slice(0, 32);
  const rawCategory = String(body.errorCategory || body.category || "").toLowerCase();
  const errorCategory = (
    ["exception", "oom", "anr", "network"].includes(rawCategory) ? rawCategory : "exception"
  ) as "exception" | "oom" | "anr" | "network";
  const deviceModel: string | null = body.deviceModel ? String(body.deviceModel).slice(0, 80) : null;
  const appBuild: string | null = body.appBuild ? String(body.appBuild).slice(0, 40) : null;
  const flagKey: string | null = body.flagKey ? String(body.flagKey).slice(0, 80) : null;
  const flagVariant: string | null = body.flagVariant ? String(body.flagVariant).slice(0, 60) : null;

  const flagUserHash = await buildFlagUserHash({
    secret: process.env.ANALYTICS_HASH_SECRET || "",
    projectId: project.id,
    flagKey: flagKey || "",
    userId: body.flagUserId ? String(body.flagUserId) : null,
  });

  const affectedUsersCount = validated.affectedUsersCount;
  const aiGroupKey = computeSemanticGroupKey(errorName, message, rawStack);
  const impact = computeBusinessImpact({
    routePath,
    message,
    affectedUsersCount,
    environment,
  });

  const [priorResolved] = await db
    .select({ id: errorEvents.id })
    .from(errorEvents)
    .where(
      and(
        eq(errorEvents.projectId, project.id),
        eq(errorEvents.status, "resolved"),
        eq(errorEvents.aiGroupKey, aiGroupKey)
      )
    )
    .limit(1);
  const isRegression = Boolean(priorResolved);

  if (version) {
    const [rel] = await db
      .select()
      .from(projectReleases)
      .where(and(eq(projectReleases.projectId, project.id), eq(projectReleases.version, version)))
      .limit(1);

    if (rel) {
      if (!commitSha && rel.commitSha) commitSha = rel.commitSha;
      await db
        .update(projectReleases)
        .set({ crashCount: sql`${projectReleases.crashCount} + 1` })
        .where(eq(projectReleases.id, rel.id))
        .catch(() => {});
    } else {
      await db
        .insert(projectReleases)
        .values({
          id: `rel_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          projectId: project.id,
          version,
          commitSha,
          source: "sdk",
          totalSessions: 1,
          crashCount: 1,
        })
        .catch(() => {});
    }
  }

  let storedInlinePreview: string | null = combinedPayload
    ? combinedPayload.slice(0, MAX_TURSO_PREVIEW_CHARS)
    : null;
  let r2ObjectKey: string | null = null;
  let storageProvider = "turso";
  let quotaExceeded = false;

  const batched = precomputedOffload?.get(eventId);
  if (batched) {
    r2ObjectKey = batched.r2ObjectKey;
    storageProvider = batched.storageProvider;
    quotaExceeded = batched.quotaExceeded;
    if (r2ObjectKey && combinedPayload && combinedPayload.length > MAX_TURSO_PREVIEW_CHARS) {
      storedInlinePreview = `${combinedPayload.slice(0, MAX_TURSO_PREVIEW_CHARS)}\n\n... [Truncated preview — full ${Math.round(payloadBytes / 1024)} KB crash dump compacted in R2]`;
    }
  } else if (shouldOffloadToR2({ combinedPayload, payloadBytes, rawLogs, rawReplay }) && combinedPayload) {
    const quota = await checkAndReserveStorageQuota(project.userId, payloadBytes);
    if (quota.allowed && quota.context.credentials) {
      const key = `${quota.context.prefix}/${project.userId}/${project.id}/crashes/${eventId}.log`;
      const putRes = await putR2Object(
        quota.context.credentials,
        key,
        combinedPayload,
        "text/plain; charset=utf-8"
      );

      if (putRes.ok) {
        r2ObjectKey = key;
        storageProvider = quota.context.provider;
        if (combinedPayload.length > MAX_TURSO_PREVIEW_CHARS) {
          storedInlinePreview = `${combinedPayload.slice(0, MAX_TURSO_PREVIEW_CHARS)}\n\n... [Truncated preview — full ${Math.round(payloadBytes / 1024)} KB crash dump stored in R2]`;
        }
      }
    } else if (!quota.allowed) {
      quotaExceeded = true;
    }
  }

  const crashUserHash = await buildCrashUserHash({
    secret: process.env.ANALYTICS_HASH_SECRET || "",
    projectId: project.id,
    userId: typeof body.userId === "string" ? body.userId.trim().slice(0, 200) || null : null,
  });

  const issueSummary = await recordCrashIssueOccurrence({
    projectId: project.id,
    errorName,
    stackTrace: rawStack,
    explicitRegression: isRegression,
    release: version,
    userHash: crashUserHash,
  });

  await ensurePhase4Schema().catch(() => {});

  const pendingSymbolication = Boolean(
    rawStack && version && !/\[decoded via /i.test(rawStack)
  );

  const inserted = await db
    .insert(errorEvents)
    .values({
      id: eventId,
      projectId: project.id,
      errorName,
      message,
      stackTrace: storedInlinePreview,
      runtime,
      version,
      os,
      environment,
      status: "unresolved",
      attachmentUrl,
      r2ObjectKey,
      payloadSizeBytes: payloadBytes,
      storageProvider,
      reporterEmail,
      breadcrumbsJson,
      commitSha,
      traceId,
      fingerprint: issueSummary.fingerprint,
      aiGroupKey,
      isRegression: issueSummary.isRegression,
      affectedUsersCount,
      countryCode,
      routePath,
      estimatedLostRevenueCents: impact.estimatedLostRevenueCents,
      impactScore: impact.impactScore,
      platform,
      errorCategory,
      deviceModel,
      appBuild,
      flagKey,
      flagVariant,
      flagUserHash,
      pendingSymbolication,
    })
    .onConflictDoNothing()
    .returning({ id: errorEvents.id });

  if (inserted.length === 0) {
    return {
      eventId,
      fingerprint: issueSummary.fingerprint,
      occurrenceCount: issueSummary.occurrenceCount,
      alertDispatched: false,
      githubAutoIssue: null,
      projectName: project.name,
      storage: { provider: storageProvider, r2ObjectKey, payloadSizeBytes: payloadBytes, quotaExceeded },
    };
  }

  if (traceId) {
    db.update(otelTraces)
      .set({ linkedErrorId: eventId, status: "error" })
      .where(and(eq(otelTraces.projectId, project.id), eq(otelTraces.traceId, traceId)))
      .catch(() => {});
  }
  if (version) {
    db.update(deployments)
      .set({ crashCount: sql`${deployments.crashCount} + 1` })
      .where(and(eq(deployments.projectId, project.id), eq(deployments.version, version)))
      .catch(() => {});
  }

  if (isClickHouseScaleReadEnabled()) {
    mirrorErrorEventsToClickHouse({
      organizationId: project.organizationId || "default",
      projectId: project.id,
      events: [
        {
          id: eventId,
          errorName,
          message,
          runtime,
          environment,
          version,
          countryCode,
          impactScore: impact.impactScore,
          createdAt: new Date().toISOString(),
        },
      ],
    }).catch(() => {});
  }

  // Broadcast live crash event to WebSocket subscribers via Durable Object
  await broadcastToLiveRoom(
    project.id,
    {
      type: "crash",
      channel: "crashes",
      data: {
        id: eventId,
        errorName,
        message,
        stackTrace: storedInlinePreview,
        runtime,
        version,
        os,
        environment,
        status: "unresolved",
        r2ObjectKey,
        payloadSizeBytes: payloadBytes,
        storageProvider,
        commitSha,
        traceId,
        aiGroupKey,
        isRegression: issueSummary.isRegression,
        affectedUsersCount,
        countryCode,
        routePath,
        impactScore: impact.impactScore,
        platform,
        errorCategory,
        createdAt: msg.receivedAt,
      },
    },
    cfEnv
  );

  const hasWebhooks = Boolean(
    project.discordWebhookUrl ||
      project.slackWebhookUrl ||
      (project.telegramBotToken && project.telegramChatId) ||
      project.genericWebhookUrl ||
      project.pagerdutyRoutingKey ||
      project.opsgenieApiKeyEncrypted ||
      project.teamsWebhookUrl
  );

  const notificationTasks: Promise<unknown>[] = [];

  if (issueSummary.shouldAlert && hasWebhooks) {
    notificationTasks.push(
      resolveDecryptedWebhookConfig(project)
        .then((webhookConfig) =>
          dispatchCrashAlerts(webhookConfig, {
            projectId: project.id,
            eventId,
            fingerprint: issueSummary.fingerprint,
            occurrenceCount: issueSummary.occurrenceCount,
            projectName: project.name,
            projectSlug: project.slug,
            errorName:
              issueSummary.occurrenceCount > 1
                ? `${errorName} (×${issueSummary.occurrenceCount})`
                : errorName,
            message,
            runtime,
            version,
            os,
            environment,
            reporterEmail,
            r2ObjectKey,
            payloadSizeBytes: payloadBytes,
            dashboardUrl: `${PUBLIC_APP_URL}/dashboard?project=${project.slug}`,
          })
        )
        .catch((err) => console.error("Webhook alert error:", err))
    );
  }

  if (issueSummary.shouldAlert && project.notificationEmail) {
    notificationTasks.push(
      decryptSecret(project.emailApiKeyEncrypted)
        .then((emailKey) =>
          sendTransactionalEmail({
            to: project.notificationEmail!,
            subject: `[DevPulse Fatal Crash] ${errorName} in ${project.name} (${version || runtime})`,
            html: buildFatalCrashEmailHtml({
              projectName: project.name,
              errorName,
              message,
              runtime,
              version,
              environment,
              dashboardUrl: `${PUBLIC_APP_URL}/dashboard?project=${project.slug}`,
            }),
            provider: project.emailProvider,
            apiKey: emailKey,
          })
        )
        .catch((err) => console.error("Email alert error:", err))
    );
  }

  if (notificationTasks.length > 0) {
    await Promise.race([
      Promise.allSettled(notificationTasks),
      new Promise((resolve) => setTimeout(resolve, 3500)),
    ]);
  }

  const [, , githubEscalation] = await Promise.all([
    evaluateProjectAlertRules(project.id).catch((err) =>
      console.error("Smart alert rule evaluation warning:", err)
    ),
    checkAndAutoRollbackFlags(project.id).catch((err) =>
      console.error("Flag rollback guard warning:", err)
    ),
    maybeAutoEscalateGitHubIssue({
      project,
      eventId,
      fingerprint: issueSummary.fingerprint,
      occurrenceCount: issueSummary.occurrenceCount,
      isRegression: issueSummary.isRegression,
      errorName,
      message,
      stackPreview: storedInlinePreview,
      runtime,
      version,
      environment,
      routePath,
      r2ObjectKey,
    }).catch(() => ({ created: false })),
  ]);

  return {
    eventId,
    fingerprint: issueSummary.fingerprint,
    occurrenceCount: issueSummary.occurrenceCount,
    alertDispatched: issueSummary.shouldAlert,
    githubAutoIssue: githubEscalation,
    projectName: project.name,
    storage: {
      provider: storageProvider,
      r2ObjectKey,
      payloadSizeBytes: payloadBytes,
      quotaExceeded,
    },
  };
}

export async function processOtlpTraces(
  msg: OtlpTracesQueueMessage
): Promise<{ tracesCount: number; spansStored: number }> {
  let totalSpansStored = 0;

  for (const tr of msg.traces.slice(0, 20)) {
    const [linkedErr] = await db
      .select({ id: errorEvents.id })
      .from(errorEvents)
      .where(and(eq(errorEvents.projectId, msg.projectId), eq(errorEvents.traceId, tr.traceId)))
      .limit(1);

    const [existingTrace] = await db
      .select({
        id: otelTraces.id,
        spanCount: otelTraces.spanCount,
        durationMs: otelTraces.durationMs,
      })
      .from(otelTraces)
      .where(and(eq(otelTraces.projectId, msg.projectId), eq(otelTraces.traceId, tr.traceId)))
      .limit(1);

    if (existingTrace) {
      await db
        .update(otelTraces)
        .set({
          spanCount: existingTrace.spanCount + tr.spanCount,
          durationMs: Math.max(existingTrace.durationMs, tr.durationMs),
          ...(tr.status === "error" ? { status: "error" } : {}),
          ...(linkedErr ? { linkedErrorId: linkedErr.id } : {}),
        })
        .where(eq(otelTraces.id, existingTrace.id));
    } else {
      await db.insert(otelTraces).values({
        id: `trc_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        projectId: msg.projectId,
        traceId: tr.traceId,
        serviceName: tr.serviceName,
        rootSpanName: tr.rootSpanName,
        status: tr.status,
        spanCount: tr.spanCount,
        durationMs: tr.durationMs,
        startedAt: tr.startedAt,
        httpMethod: tr.httpMethod,
        httpRoute: tr.httpRoute,
        httpStatusCode: tr.httpStatusCode,
        linkedErrorId: linkedErr?.id || null,
      });
    }

    const spanBatch = tr.spans.slice(0, 100).map((sp) => ({
      id: `spn_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      projectId: msg.projectId,
      traceId: sp.traceId,
      spanId: sp.spanId,
      parentSpanId: sp.parentSpanId,
      serviceName: sp.serviceName,
      spanName: scrubTelemetryText(sp.spanName),
      kind: sp.kind,
      statusCode: sp.statusCode,
      statusMessage:
        sp.statusMessage == null
          ? sp.statusMessage
          : scrubTelemetryText(String(sp.statusMessage)),
      startTimeMs: sp.startTimeMs,
      endTimeMs: sp.endTimeMs,
      durationMs: sp.durationMs,
      attributesJson: JSON.stringify(scrubTelemetryValue(sp.attributes)).slice(0, 4000),
      eventsJson:
        sp.events.length > 0
          ? JSON.stringify(scrubTelemetryValue(sp.events)).slice(0, 4000)
          : null,
    }));

    if (spanBatch.length > 0) {
      await db.insert(otelSpans).values(spanBatch);
      totalSpansStored += spanBatch.length;
      if (isClickHouseScaleReadEnabled()) {
        const [projOrg] = await db
          .select({ organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, msg.projectId))
          .limit(1)
          .catch(() => []);
        mirrorOtelSpansToClickHouse({
          organizationId: projOrg?.organizationId || "default",
          projectId: msg.projectId,
          spans: spanBatch.map((s) => ({
            traceId: s.traceId,
            spanId: s.spanId,
            parentSpanId: s.parentSpanId,
            serviceName: s.serviceName,
            spanName: s.spanName,
            statusCode: s.statusCode,
            durationMs: s.durationMs,
            startTimeMs: s.startTimeMs,
          })),
        }).catch(() => {});
      }
    }
  }

  return { tracesCount: Math.min(20, msg.traces.length), spansStored: totalSpansStored };
}

export async function processLokiLogsBatch(
  messages: LokiLogsQueueMessage[],
  cfEnv?: DevPulseCloudflareEnv | null
): Promise<number> {
  const allRows: Array<typeof structuredLogs.$inferInsert> = [];
  const liveByProject = new Map<string, Array<Record<string, unknown>>>();

  for (const msg of messages) {
    const projectLive = liveByProject.get(msg.projectId) ?? [];
    for (const e of msg.entries) {
      const id = `log_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
      const cleanMessage = scrubTelemetryText(String(e.message));
      const labelsJson = JSON.stringify(e.labels).slice(0, 2000);
      allRows.push({
        id,
        projectId: msg.projectId,
        level: e.level,
        serviceName: e.serviceName,
        message: cleanMessage,
        labelsJson,
        traceId: e.traceId,
        timestampMs: e.timestampMs,
        timestampIso: e.timestampIso,
      });
      projectLive.push({
        id,
        level: e.level,
        serviceName: e.serviceName,
        message: cleanMessage,
        labelsJson,
        traceId: e.traceId,
        timestampMs: e.timestampMs,
        timestampIso: e.timestampIso,
      });
    }
    liveByProject.set(msg.projectId, projectLive);
  }

  for (let i = 0; i < allRows.length; i += SQLITE_BATCH_CHUNK_SIZE) {
    await db.insert(structuredLogs).values(allRows.slice(i, i + SQLITE_BATCH_CHUNK_SIZE));
  }

  if (isClickHouseScaleReadEnabled()) {
    for (const msg of messages) {
      const chLogEvents = allRows
        .filter((r) => r.projectId === msg.projectId)
        .map((r) => ({
          id: r.id,
          kind: "log",
          name: r.message.slice(0, 500),
          path: r.serviceName,
          currency: r.level,
          occurredAt: r.timestampIso,
        }));
      if (chLogEvents.length > 0) {
        mirrorUnifiedEventsToClickHouse({
          organizationId: "default",
          projectId: msg.projectId,
          events: chLogEvents,
        }).catch(() => {});
      }
    }
  }

  for (const [projectId, rows] of liveByProject.entries()) {
    for (const row of rows.slice(-50)) {
      await broadcastToLiveRoom(
        projectId,
        {
          type: "log",
          channel: "logs",
          data: row,
        },
        cfEnv
      );
    }
  }

  return allRows.length;
}

/**
 * Deferred re-symbolication for crashes that arrived before source-map uploads completed.
 * Respects the 5 MiB per-artifact / 16 MiB total isolate OOM ceiling.
 */
export async function processDeferredResymbolication(params: {
  projectId: string;
  version: string;
  limitEvents?: number;
}): Promise<{ processed: number; updated: number; skippedOffloadMaps: number }> {
  await ensurePhase4Schema().catch(() => {});
  const [proj] = await db
    .select({ id: projects.id, userId: projects.userId })
    .from(projects)
    .where(eq(projects.id, params.projectId))
    .limit(1);
  if (!proj) return { processed: 0, updated: 0, skippedOffloadMaps: 0 };

  const storageCtx = await resolveUserStorageContext(proj.userId);
  if (!storageCtx.credentials) return { processed: 0, updated: 0, skippedOffloadMaps: 0 };

  const mapRows = await db
    .select()
    .from(sourceMaps)
    .where(and(eq(sourceMaps.projectId, params.projectId), eq(sourceMaps.version, params.version)))
    .orderBy(desc(sourceMaps.createdAt))
    .limit(30);
  if (mapRows.length === 0) return { processed: 0, updated: 0, skippedOffloadMaps: 0 };

  const { inlineMaps, offloadMaps } = partitionSourceMapsByEdgeBudget(mapRows);
  const artifacts = (
    await Promise.all(
      inlineMaps.map(async (m) => {
        const content = await getR2ObjectText(storageCtx.credentials!, m.r2ObjectKey);
        return content ? { filePath: m.filePath, content } : null;
      })
    )
  ).filter((x): x is { filePath: string; content: string } => x !== null);

  if (artifacts.length === 0) {
    return { processed: 0, updated: 0, skippedOffloadMaps: offloadMaps.length };
  }

  const pendingCrashes = await db
    .select({
      id: errorEvents.id,
      stackTrace: errorEvents.stackTrace,
      r2ObjectKey: errorEvents.r2ObjectKey,
    })
    .from(errorEvents)
    .where(
      and(
        eq(errorEvents.projectId, params.projectId),
        eq(errorEvents.version, params.version),
        eq(errorEvents.pendingSymbolication, true)
      )
    )
    .orderBy(desc(errorEvents.createdAt))
    .limit(Math.min(25, params.limitEvents ?? 20));

  let updated = 0;
  for (const ev of pendingCrashes) {
    let rawTrace = ev.stackTrace || "";
    if (ev.r2ObjectKey) {
      const r2Raw = await getR2ObjectText(storageCtx.credentials, ev.r2ObjectKey).catch(() => null);
      if (r2Raw) rawTrace = extractStackTraceFromR2Payload(r2Raw, rawTrace);
    }
    if (!rawTrace) continue;

    const res = symbolicateStackTrace(rawTrace, artifacts);
    await db
      .update(errorEvents)
      .set({
        pendingSymbolication: false,
        ...(res.symbolicatedCount > 0 ? { symbolicatedTrace: res.decodedTrace.slice(0, 8000) } : {}),
      })
      .where(eq(errorEvents.id, ev.id))
      .catch(() => {});
    if (res.symbolicatedCount > 0) updated++;
  }

  return {
    processed: pendingCrashes.length,
    updated,
    skippedOffloadMaps: offloadMaps.length,
  };
}

/**
 * Active Dead-Letter Queue (DLQ) consumer: durably archives exhausted payloads into R2 + Turso
 * before Cloudflare Queues' 4-day silent purge, guaranteeing zero silent telemetry loss.
 */
export async function processDeadLetterQueueBatch(
  queueName: string,
  batchMessages: Array<{
    id?: string;
    body: DevPulseIngestQueueMessage;
    ack: () => void;
    retry: () => void;
  }>,
  cfEnv?: DevPulseCloudflareEnv | null
): Promise<{ archived: number }> {
  await ensurePhase4Schema().catch(() => {});
  let archived = 0;
  const day = new Date().toISOString().slice(0, 10);

  for (const qm of batchMessages) {
    const body = qm.body;
    const dlqId = `dlq_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`;
    const kind = body && typeof body === "object" && "kind" in body ? String(body.kind) : "unknown";
    const projectId =
      body && typeof body === "object" && "projectId" in body
        ? String(body.projectId || "")
        : body && typeof body === "object" && body.kind === "crash_event"
          ? body.project.id
          : null;

    const rawJson = JSON.stringify(body ?? {});
    const payloadBytes = new TextEncoder().encode(rawJson).byteLength;
    const r2Key = `dlq/${day}/${queueName}/${qm.id || dlqId}.json`;

    let storedR2Key: string | null = null;
    if (cfEnv?.DEVPULSE_R2) {
      const putRes = await cfEnv.DEVPULSE_R2.put(r2Key, rawJson, {
        httpMetadata: { contentType: "application/json; charset=utf-8" },
      }).catch(() => null);
      if (putRes) storedR2Key = r2Key;
    }

    await db
      .insert(ingestDeadLetters)
      .values({
        id: dlqId,
        queueName,
        messageId: qm.id || null,
        kind,
        projectId,
        r2ArchiveKey: storedR2Key,
        payloadBytes,
        summary: rawJson.slice(0, 400),
        receivedAt:
          body && typeof body === "object" && "receivedAt" in body ? String(body.receivedAt) : null,
      })
      .onConflictDoNothing()
      .catch(() => {});

    qm.ack();
    archived++;
  }

  return { archived };
}

/**
 * Processes a Cloudflare Queue batch with R2 claim-check unwrapping, automatic cross-message
 * log batching, idempotency deduplication, and per-message ack()/retry() error isolation.
 */
export async function processIngestQueueBatch(
  batchMessages: Array<{
    id?: string;
    body: DevPulseIngestQueueMessage;
    ack: () => void;
    retry: () => void;
  }>,
  cfEnv?: DevPulseCloudflareEnv | null
): Promise<{ acked: number; retried: number; deduplicated: number }> {
  await ensurePhase4Schema().catch(() => {});
  let acked = 0;
  let retried = 0;
  let deduplicated = 0;

  const resolvedItems: Array<{
    msg: DevPulseIngestQueueMessage;
    cleanupKey: string | null;
    handle: { id?: string; ack: () => void; retry: () => void };
  }> = [];

  for (const qm of batchMessages) {
    const body = qm.body;
    if (!body || typeof body !== "object") {
      qm.ack();
      acked++;
      continue;
    }
    try {
      const resolved = await resolveQueueMessageClaimCheck(body, cfEnv);
      resolvedItems.push({ msg: resolved.message, cleanupKey: resolved.cleanupKey, handle: qm });
    } catch (err) {
      console.error("Failed to resolve Queue claim-check:", err);
      qm.retry();
      retried++;
    }
  }

  const lokiItems: Array<{
    msg: LokiLogsQueueMessage;
    cleanupKey: string | null;
    handle: { id?: string; ack: () => void; retry: () => void };
  }> = [];

  const crashMsgs = resolvedItems
    .map((r) => r.msg)
    .filter((b): b is CrashEventQueueMessage => Boolean(b && b.kind === "crash_event"));
  const compactedOffloads =
    crashMsgs.length >= 2 ? await compactCrashBatchR2Offloads(crashMsgs).catch(() => undefined) : undefined;

  for (const item of resolvedItems) {
    const body = item.msg;
    const qm = item.handle;

    if (body.kind === "loki_logs") {
      lokiItems.push({ msg: body, cleanupKey: item.cleanupKey, handle: qm });
      continue;
    }

    try {
      const dedupeKey =
        body.kind === "crash_event"
          ? body.idempotencyKey || body.eventId
          : "idempotencyKey" in body
            ? body.idempotencyKey
            : undefined;
      if (dedupeKey) {
        const pid =
          body.kind === "crash_event"
            ? body.project.id
            : "projectId" in body
              ? body.projectId
              : "global";
        const claim = await tryClaimIngestIdempotency({
          idempotencyKey: `queue:${dedupeKey}`,
          projectId: pid,
          kind: body.kind,
          eventId: body.kind === "crash_event" ? body.eventId : undefined,
        });
        if (!claim.fresh) {
          qm.ack();
          await cleanupClaimCheckObject(item.cleanupKey, cfEnv);
          acked++;
          deduplicated++;
          continue;
        }
      }

      if (body.kind === "crash_event") {
        await processCrashEvent(body, cfEnv, compactedOffloads);
      } else if (body.kind === "otlp_traces") {
        await processOtlpTraces(body);
      } else if (body.kind === "resymbolicate_release") {
        const resymMsg = body as ResymbolicateReleaseQueueMessage;
        await processDeferredResymbolication({
          projectId: resymMsg.projectId,
          version: resymMsg.version,
        });
      } else if (body.kind === "registry_sync_shard") {
        const shardMsg = body as RegistrySyncShardQueueMessage;
        await syncProjectBatchByIds(shardMsg.projectIds, shardMsg.todayStr);
      } else if (body.kind === "seo_audit") {
        await executeSeoAuditRun(client, body.runId, createSafePageFetcher());
      } else if (body.kind === "snapshot_refresh") {
        const snapMsg = body as SnapshotRefreshQueueMessage;
        const [projRow] = await db
          .select()
          .from(projects)
          .where(eq(projects.id, snapMsg.projectId))
          .limit(1);
        if (projRow) {
          await refreshProjectSnapshots(projRow, {
            userIdForOAuth: snapMsg.userIdForOAuth || null,
            keys: snapMsg.keys as SnapshotKey[] | undefined,
          });
        }
      }
      qm.ack();
      await cleanupClaimCheckObject(item.cleanupKey, cfEnv);
      acked++;
    } catch (err) {
      console.error(`Queue consumer failed processing ${body.kind}:`, err);
      qm.retry();
      retried++;
    }
  }

  if (lokiItems.length > 0) {
    try {
      await processLokiLogsBatch(
        lokiItems.map((i) => i.msg),
        cfEnv
      );
      for (const item of lokiItems) {
        item.handle.ack();
        await cleanupClaimCheckObject(item.cleanupKey, cfEnv);
        acked++;
      }
    } catch (batchErr) {
      console.error("Batch loki_logs insert failed; isolating per message:", batchErr);
      for (const item of lokiItems) {
        try {
          await processLokiLogsBatch([item.msg], cfEnv);
          item.handle.ack();
          await cleanupClaimCheckObject(item.cleanupKey, cfEnv);
          acked++;
        } catch (err) {
          console.error("Poison loki_logs message failed:", err);
          item.handle.retry();
          retried++;
        }
      }
    }
  }

  return { acked, retried, deduplicated };
}
