import type { Client } from "@libsql/client";

/**
 * Acquisition attribution (Phase 4c). First-touch UTM/referrer is captured when a visitor first
 * arrives and stored with a project-scoped HMAC of the app user ID at signup. Stripe revenue joins
 * back to that hash via subscription metadata. The raw user ID and raw email are never stored.
 *
 * Module has no runtime import of @/db so it can be tested against an in-memory libSQL client.
 */

export const ATTRIBUTION_PAID_KINDS = ["subscription_payment", "one_time_payment"] as const;
export const ATTRIBUTION_DIRECT_LABEL = "direct";
const DAY_MS = 86_400_000;

/** Reporting label: UTM source, else referrer host, else "direct". */
const SOURCE_SQL = (alias: string) =>
  `COALESCE(${alias}.source, ${alias}.referrer, '${ATTRIBUTION_DIRECT_LABEL}')`;

export interface AcquisitionAttribution {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  referrer: string | null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, "").trim().toLowerCase().slice(0, max);
  return cleaned || null;
}

function cleanReferrer(value: unknown): string | null {
  const raw = cleanText(value, 255);
  if (!raw) return null;
  try {
    // Keep the host only: paths and query strings can carry personal data.
    const host = new URL(raw.includes("://") ? raw : `https://${raw}`).hostname;
    return host ? host.slice(0, 255) : null;
  } catch {
    return null;
  }
}

/** Accepts untrusted client input and returns bounded, lowercase, host-only attribution. */
export function normalizeAttribution(input: unknown): AcquisitionAttribution {
  const obj = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  return {
    source: cleanText(obj.source, 80),
    medium: cleanText(obj.medium, 80),
    campaign: cleanText(obj.campaign, 120),
    referrer: cleanReferrer(obj.referrer),
  };
}

/**
 * Project-scoped HMAC pseudonym of an app user reference. Uses its own domain prefix so it never
 * joins against flag or crash user hashes. Returns null when hashing is not configured.
 */
export async function buildAcquisitionUserHash(params: {
  secret: string;
  projectId: string;
  userRef: string | null | undefined;
}): Promise<string | null> {
  const userRef = params.userRef?.trim();
  if (!params.secret || !params.projectId || !userRef) return null;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(params.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`acquisition-user\n${params.projectId}\n${userRef.slice(0, 200)}`)
  );
  return Array.from(new Uint8Array(signature).slice(0, 16))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export interface AttributionSignupRow {
  source: string;
  signups: number;
}

export interface AttributionRevenueRow {
  source: string;
  currency: string;
  revenueCents: number;
}

export interface AttributionPayerRow {
  source: string;
  payingUsers: number;
}

export interface AttributionReportRow {
  source: string;
  signups: number;
  payingUsers: number;
  /** payingUsers / signups, or null when there are no signups. */
  conversionRate: number | null;
  /** Gross succeeded payments per currency. Currencies are never summed. Refunds are not netted. */
  revenueByCurrency: Record<string, number>;
}

/**
 * Pure aggregation. Cohort = users who signed up in the window; revenue is all succeeded payments
 * from that cohort, grouped by first-touch source.
 */
export function buildAttributionReport(
  signups: AttributionSignupRow[],
  revenue: AttributionRevenueRow[],
  payers: AttributionPayerRow[]
): AttributionReportRow[] {
  const rows = new Map<string, AttributionReportRow>();
  const ensure = (source: string): AttributionReportRow => {
    let row = rows.get(source);
    if (!row) {
      row = { source, signups: 0, payingUsers: 0, conversionRate: null, revenueByCurrency: {} };
      rows.set(source, row);
    }
    return row;
  };
  for (const s of signups) ensure(s.source).signups += s.signups;
  for (const p of payers) ensure(p.source).payingUsers += p.payingUsers;
  for (const r of revenue) {
    const row = ensure(r.source);
    row.revenueByCurrency[r.currency] = (row.revenueByCurrency[r.currency] ?? 0) + r.revenueCents;
  }
  for (const row of rows.values()) {
    row.conversionRate = row.signups > 0 ? row.payingUsers / row.signups : null;
  }
  return [...rows.values()].sort((a, b) => b.signups - a.signups || a.source.localeCompare(b.source));
}

/** SQLite CURRENT_TIMESTAMP format (UTC), comparable as text. */
export function toSqliteTimestamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/** Reads the cohort attribution report for one project. Requires the Phase 4 schema. */
export async function loadAttributionReport(
  client: Client,
  projectId: string,
  days: number,
  now: number = Date.now()
): Promise<AttributionReportRow[]> {
  const since = toSqliteTimestamp(now - days * DAY_MS);
  const paidPlaceholders = ATTRIBUTION_PAID_KINDS.map(() => "?").join(", ");
  const [signupRes, revenueRes, payerRes] = await Promise.all([
    client.execute({
      sql: `SELECT ${SOURCE_SQL("user_acquisitions")} AS source, COUNT(*) AS cnt
            FROM user_acquisitions
            WHERE project_id = ? AND created_at >= ?
            GROUP BY 1`,
      args: [projectId, since],
    }),
    client.execute({
      sql: `SELECT ${SOURCE_SQL("a")} AS source, b.currency AS currency,
                   SUM(b.amount_cents) AS cents
            FROM user_acquisitions a
            JOIN billing_events b ON b.project_id = a.project_id AND b.customer_user_hash = a.user_hash
            WHERE a.project_id = ? AND a.created_at >= ?
              AND b.status = 'succeeded' AND b.event_kind IN (${paidPlaceholders})
            GROUP BY 1, 2`,
      args: [projectId, since, ...ATTRIBUTION_PAID_KINDS],
    }),
    client.execute({
      sql: `SELECT ${SOURCE_SQL("a")} AS source, COUNT(DISTINCT a.user_hash) AS cnt
            FROM user_acquisitions a
            JOIN billing_events b ON b.project_id = a.project_id AND b.customer_user_hash = a.user_hash
            WHERE a.project_id = ? AND a.created_at >= ?
              AND b.status = 'succeeded' AND b.event_kind IN (${paidPlaceholders})
            GROUP BY 1`,
      args: [projectId, since, ...ATTRIBUTION_PAID_KINDS],
    }),
  ]);

  return buildAttributionReport(
    signupRes.rows.map((r) => ({ source: String(r.source), signups: Number(r.cnt) })),
    revenueRes.rows.map((r) => ({
      source: String(r.source),
      currency: String(r.currency),
      revenueCents: Number(r.cents),
    })),
    payerRes.rows.map((r) => ({ source: String(r.source), payingUsers: Number(r.cnt) }))
  );
}

/** Records first-touch attribution for one user. Returns false when the user was already recorded. */
export async function recordAcquisition(
  client: Client,
  input: { id: string; projectId: string; userHash: string; attribution: AcquisitionAttribution }
): Promise<boolean> {
  const result = await client.execute({
    sql: `INSERT OR IGNORE INTO user_acquisitions (id, project_id, user_hash, source, medium, campaign, referrer)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [
      input.id,
      input.projectId,
      input.userHash,
      input.attribution.source,
      input.attribution.medium,
      input.attribution.campaign,
      input.attribution.referrer,
    ],
  });
  return result.rowsAffected > 0;
}
