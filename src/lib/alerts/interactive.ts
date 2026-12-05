import { timingSafeEqualHex } from "@/lib/security/timing";

export type AlertInteractiveAction = "ack" | "mute_1h" | "mute_24h" | "resolve";

export interface AlertActionTokenPayload {
  incidentId: string;
  projectId: string;
  action: AlertInteractiveAction;
}

const VALID_ACTIONS = new Set<AlertInteractiveAction>(["ack", "mute_1h", "mute_24h", "resolve"]);

export function isValidAlertInteractiveAction(raw: string): raw is AlertInteractiveAction {
  return VALID_ACTIONS.has(raw as AlertInteractiveAction);
}

export function getAlertInteractiveSecret(overrideSecret?: string): string {
  if (overrideSecret && overrideSecret.length >= 16) return overrideSecret;
  return (
    process.env.ALERT_INTERACTIVE_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.SECRET_ENCRYPTION_KEY ||
    ""
  ).trim();
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await globalThis.crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Signs an alert action token for zero-login Slack Block Kit & PagerDuty action links.
 * Token format: `<expEpochSec>.<hmacSha256Hex>`
 */
export async function signAlertActionToken(
  payload: AlertActionTokenPayload,
  opts?: { ttlSeconds?: number; nowEpochSec?: number; secret?: string }
): Promise<string | null> {
  const secret = getAlertInteractiveSecret(opts?.secret);
  if (!secret || secret.length < 16) return null;

  const nowSec = opts?.nowEpochSec ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(7 * 86_400, opts?.ttlSeconds ?? 24 * 3600));
  const exp = nowSec + ttl;
  const canonical = `${payload.incidentId}|${payload.projectId}|${payload.action}|${exp}`;
  const sig = await hmacSha256Hex(secret, canonical);
  return `${exp}.${sig}`;
}

export async function verifyAlertActionToken(params: {
  token: string;
  incidentId: string;
  projectId: string;
  action: AlertInteractiveAction;
  nowEpochSec?: number;
  secret?: string;
}): Promise<{ valid: boolean; reason?: string }> {
  const secret = getAlertInteractiveSecret(params.secret);
  if (!secret || secret.length < 16) {
    return { valid: false, reason: "Interactive alert signing secret is not configured" };
  }

  const parts = String(params.token || "").split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: "Malformed action token" };
  }
  const exp = Number(parts[0]);
  const providedSig = parts[1];
  const nowSec = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(exp) || exp < nowSec) {
    return { valid: false, reason: "Action token expired" };
  }

  const canonical = `${params.incidentId}|${params.projectId}|${params.action}|${exp}`;
  const expectedSig = await hmacSha256Hex(secret, canonical);
  if (!timingSafeEqualHex(providedSig, expectedSig)) {
    return { valid: false, reason: "Invalid action token signature" };
  }
  return { valid: true };
}

/**
 * Verifies Slack Block Kit interactivity webhook signature (`v0=<hex>`).
 */
export async function verifySlackRequestSignature(params: {
  rawBody: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  signingSecret?: string | null;
  nowEpochSec?: number;
}): Promise<boolean> {
  const secret = (params.signingSecret || process.env.SLACK_SIGNING_SECRET || "").trim();
  if (!secret) return false;
  const ts = Number(params.timestampHeader || "");
  const sig = String(params.signatureHeader || "").trim();
  if (!Number.isFinite(ts) || !sig.startsWith("v0=")) return false;

  const nowSec = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > 300) return false;

  const baseString = `v0:${ts}:${params.rawBody}`;
  const expectedHex = await hmacSha256Hex(secret, baseString);
  return timingSafeEqualHex(sig.slice(3), expectedHex);
}

export async function buildSignedAlertActionUrl(params: {
  baseUrl: string;
  incidentId: string;
  projectId: string;
  action: AlertInteractiveAction;
  secret?: string;
}): Promise<string | null> {
  const token = await signAlertActionToken(
    {
      incidentId: params.incidentId,
      projectId: params.projectId,
      action: params.action,
    },
    { secret: params.secret }
  );
  if (!token) return null;

  const base = params.baseUrl.replace(/\/+$/, "");
  const sp = new URLSearchParams({
    incidentId: params.incidentId,
    projectId: params.projectId,
    action: params.action,
    token,
  });
  return `${base}/api/v1/alerts/interactive?${sp.toString()}`;
}

export function computeMuteUntilIso(action: "mute_1h" | "mute_24h", nowMs = Date.now()): string {
  const durationMs = action === "mute_24h" ? 24 * 3600_000 : 3600_000;
  return new Date(nowMs + durationMs).toISOString();
}
