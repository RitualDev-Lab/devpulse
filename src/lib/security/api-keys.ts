import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { projects, telemetryKeys } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import {
  canKeySatisfyCapability,
  normalizeApiKeyScope,
  type ApiKeyScope,
  type KeyRequiredCapability,
} from "@/lib/security/key-scopes";

export async function hashApiKey(rawKey: string): Promise<string> {
  const data = new TextEncoder().encode(rawKey.trim());
  const hashBuf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function generateRawTelemetryKey(scope: ApiKeyScope = "ingest_only"): {
  rawKey: string;
  keyPrefix: string;
  scope: ApiKeyScope;
} {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const prefixTag =
    scope === "read_write"
      ? "dp_rw_"
      : scope === "defense_write"
        ? "dp_def_"
        : scope === "admin"
          ? "dp_adm_"
          : "dp_live_";
  const rawKey = `${prefixTag}${token}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, 14) + "...",
    scope,
  };
}

export interface VerifiedProjectRecord {
  id: string;
  userId: string;
  organizationId: string | null;
  workspaceId: string | null;
  name: string;
  slug: string;
  discordWebhookUrl: string | null;
  slackWebhookUrl: string | null;
  telegramBotToken: string | null;
  telegramChatId: string | null;
  genericWebhookUrl: string | null;
  pagerdutyRoutingKey: string | null;
  opsgenieApiKeyEncrypted: string | null;
  teamsWebhookUrl: string | null;
  notificationEmail: string | null;
  emailProvider: string | null;
  emailApiKeyEncrypted: string | null;
  ingestSampleRateBp: number;
  quotaAlertPercent: number;
  matchedKeyId: string | null;
  scope: ApiKeyScope;
}

/**
 * Verifies a telemetry API key by computing its SHA-256 digest and looking up active hashes
 * in telemetry_keys. Falls back to legacy projects.telemetry_api_key only when not revoked,
 * transparently registering its SHA-256 hash.
 */
async function selectVerifiedProjectBase(whereClause: ReturnType<typeof eq>): Promise<Omit<VerifiedProjectRecord, "matchedKeyId" | "scope"> | null> {
  try {
    const [proj] = await db
      .select({
        id: projects.id,
        userId: projects.userId,
        organizationId: projects.organizationId,
        workspaceId: projects.workspaceId,
        name: projects.name,
        slug: projects.slug,
        discordWebhookUrl: projects.discordWebhookUrl,
        slackWebhookUrl: projects.slackWebhookUrl,
        telegramBotToken: projects.telegramBotToken,
        telegramChatId: projects.telegramChatId,
        genericWebhookUrl: projects.genericWebhookUrl,
        pagerdutyRoutingKey: projects.pagerdutyRoutingKey,
        opsgenieApiKeyEncrypted: projects.opsgenieApiKeyEncrypted,
        teamsWebhookUrl: projects.teamsWebhookUrl,
        notificationEmail: projects.notificationEmail,
        emailProvider: projects.emailProvider,
        emailApiKeyEncrypted: projects.emailApiKeyEncrypted,
        ingestSampleRateBp: projects.ingestSampleRateBp,
        quotaAlertPercent: projects.quotaAlertPercent,
      })
      .from(projects)
      .where(whereClause)
      .limit(1);
    return proj || null;
  } catch {
    try {
      const [minimal] = await db
        .select({
          id: projects.id,
          userId: projects.userId,
          organizationId: projects.organizationId,
          workspaceId: projects.workspaceId,
          name: projects.name,
          slug: projects.slug,
        })
        .from(projects)
        .where(whereClause)
        .limit(1);
      if (!minimal) return null;
      return {
        ...minimal,
        discordWebhookUrl: null,
        slackWebhookUrl: null,
        telegramBotToken: null,
        telegramChatId: null,
        genericWebhookUrl: null,
        pagerdutyRoutingKey: null,
        opsgenieApiKeyEncrypted: null,
        teamsWebhookUrl: null,
        notificationEmail: null,
        emailProvider: null,
        emailApiKeyEncrypted: null,
        ingestSampleRateBp: 10000,
        quotaAlertPercent: 80,
      };
    } catch {
      return null;
    }
  }
}

export async function verifyTelemetryApiKey(rawKey: string): Promise<VerifiedProjectRecord | null> {
  const trimmed = rawKey.trim();
  if (!trimmed) return null;

  await ensurePhase4Schema().catch(() => {});
  const keyHash = await hashApiKey(trimmed);

  let keyRow: { id: string; projectId: string; status: string; scope?: string | null } | undefined;
  try {
    const [row] = await db
      .select({
        id: telemetryKeys.id,
        projectId: telemetryKeys.projectId,
        status: telemetryKeys.status,
        scope: telemetryKeys.scope,
      })
      .from(telemetryKeys)
      .where(eq(telemetryKeys.keyHash, keyHash))
      .limit(1);
    keyRow = row;
  } catch {
    try {
      const [row] = await db
        .select({
          id: telemetryKeys.id,
          projectId: telemetryKeys.projectId,
          status: telemetryKeys.status,
        })
        .from(telemetryKeys)
        .where(eq(telemetryKeys.keyHash, keyHash))
        .limit(1);
      keyRow = row;
    } catch {
      keyRow = undefined;
    }
  }

  if (keyRow) {
    if (keyRow.status === "revoked") {
      return null;
    }

    const proj = await selectVerifiedProjectBase(eq(projects.id, keyRow.projectId));
    if (!proj) return null;

    // Best-effort lastUsedAt stamp
    db.update(telemetryKeys)
      .set({ lastUsedAt: new Date().toISOString() })
      .where(eq(telemetryKeys.id, keyRow.id))
      .catch(() => {});

    const effectiveScope = normalizeApiKeyScope(
      (keyRow as { scope?: string | null }).scope,
      trimmed
    );

    return { ...proj, matchedKeyId: keyRow.id, scope: effectiveScope };
  }

  // Legacy project column fallback: allow pre-Phase-7 keys if not revoked, and seed SHA-256 record
  const legacyProj = await selectVerifiedProjectBase(eq(projects.telemetryApiKey, trimmed));
  if (!legacyProj) return null;

  // Register SHA-256 hash idempotently
  const newKeyId = `key_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const legacyScope = normalizeApiKeyScope(null, trimmed);
  db.insert(telemetryKeys)
    .values({
      id: newKeyId,
      projectId: legacyProj.id,
      name: "Primary SDK Key",
      keyPrefix: trimmed.slice(0, 14) + "...",
      keyHash,
      scope: legacyScope,
      status: "active",
      createdByUserId: legacyProj.userId,
      lastUsedAt: new Date().toISOString(),
    })
    .onConflictDoNothing()
    .catch(() => {});

  return { ...legacyProj, matchedKeyId: newKeyId, scope: legacyScope };
}

/**
 * Verifies a telemetry API key and checks whether its assigned scope satisfies `capability`.
 */
export async function verifyScopedTelemetryApiKey(
  rawKey: string,
  capability: KeyRequiredCapability
): Promise<
  | { ok: true; project: VerifiedProjectRecord }
  | { ok: false; status: 401 | 403; reason: string; code: "INVALID_API_KEY" | "WRITE_ONLY_KEY_FORBIDDEN" }
> {
  const normalizedPrefixScope = normalizeApiKeyScope(null, rawKey);
  if (
    (rawKey.trim().startsWith("dp_live_") || rawKey.trim().startsWith("dp_pub_")) &&
    !canKeySatisfyCapability(normalizedPrefixScope, capability)
  ) {
    return {
      ok: false,
      status: 403,
      reason: `API key scope '${normalizedPrefixScope}' cannot access '${capability}' endpoints`,
      code: "WRITE_ONLY_KEY_FORBIDDEN",
    };
  }
  const project = await verifyTelemetryApiKey(rawKey);
  if (!project) {
    return {
      ok: false,
      status: 401,
      reason: "Invalid or revoked API key",
      code: "INVALID_API_KEY",
    };
  }
  if (!canKeySatisfyCapability(project.scope, capability)) {
    return {
      ok: false,
      status: 403,
      reason: `API key scope '${project.scope}' cannot access '${capability}' endpoints`,
      code: "WRITE_ONLY_KEY_FORBIDDEN",
    };
  }
  return { ok: true, project };
}

export async function ensurePrimaryKeyHashRecorded(params: {
  projectId: string;
  rawKey: string;
  userId: string;
  name?: string;
}) {
  const keyHash = await hashApiKey(params.rawKey);
  const id = `key_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  await db
    .insert(telemetryKeys)
    .values({
      id,
      projectId: params.projectId,
      name: params.name || "Primary SDK Key",
      keyPrefix: params.rawKey.slice(0, 14) + "...",
      keyHash,
      status: "active",
      createdByUserId: params.userId,
    })
    .onConflictDoNothing();
  return { id, keyPrefix: params.rawKey.slice(0, 14) + "...", keyHash };
}

export async function revokeProjectActiveKeys(projectId: string) {
  await db
    .update(telemetryKeys)
    .set({ status: "revoked", revokedAt: new Date().toISOString() })
    .where(and(eq(telemetryKeys.projectId, projectId), eq(telemetryKeys.status, "active")));
}
