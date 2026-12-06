/**
 * Google Search Console API helpers. No DB imports, so tests can drive them with a fake fetch.
 * The refresh token is never logged or returned to the client; callers encrypt it before storage.
 */

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const GSC_PENDING_COOKIE = "dp_gsc_pending";
export const GSC_PENDING_TTL_SECONDS = 600;

const GOOGLE_TIMEOUT_MS = 8000;
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const TOKENINFO_ENDPOINT = "https://oauth2.googleapis.com/tokeninfo";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const SITES_ENDPOINT = "https://www.googleapis.com/webmasters/v3/sites";
const SEARCH_ANALYTICS_ENDPOINT = "https://www.googleapis.com/webmasters/v3/sites";

export type GscRankRow = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type GscDailyPoint = {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type GscPageRow = {
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type GscRankReport = { startDate: string; endDate: string; rows: GscRankRow[]; truncated: boolean };

export type GscPendingState = { projectId: string; userId: string; expiresAt: number };

export function buildGscPendingState(projectId: string, userId: string, now: number): GscPendingState {
  return { projectId, userId, expiresAt: now + GSC_PENDING_TTL_SECONDS * 1000 };
}

/** Parses the sealed pending-link cookie. Returns null when it is malformed, expired, or for another user. */
export function parseGscPendingState(
  raw: string | null | undefined,
  expected: { userId: string; now: number }
): GscPendingState | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const { projectId, userId, expiresAt } = parsed as Record<string, unknown>;
  if (typeof projectId !== "string" || projectId.length === 0) return null;
  if (typeof userId !== "string" || userId !== expected.userId) return null;
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || expiresAt <= expected.now) return null;
  return { projectId, userId, expiresAt };
}

/**
 * Confirms the Google access token carries the Search Console scope.
 * Returns null when the scope was not granted; throws on network failure.
 */
export async function verifyGoogleSearchGrant(
  accessToken: string,
  fetchImpl: FetchLike = fetch
): Promise<{ email: string | null } | null> {
  const res = await fetchImpl(TOKENINFO_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ access_token: accessToken }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { scope?: unknown; email?: unknown };
  const scopes = typeof body.scope === "string" ? body.scope.split(" ") : [];
  if (!scopes.includes(GSC_SCOPE)) return null;
  return { email: typeof body.email === "string" ? body.email : null };
}

/** Exchanges a stored refresh token for a short-lived access token. Requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. */
export async function refreshGoogleAccessToken(refreshToken: string, fetchImpl: FetchLike = fetch): Promise<string> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new Error("Google OAuth client is not configured");
  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Google token refresh failed: ${res.status}`);
  const body = (await res.json()) as { access_token?: unknown };
  if (typeof body.access_token !== "string" || body.access_token.length === 0) {
    throw new Error("Google token refresh returned no access token");
  }
  return body.access_token;
}

type RawSearchAnalyticsRow = {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

async function runSearchAnalyticsDimensionQuery(
  accessToken: string,
  siteUrl: string,
  input: { startDate: string; endDate: string; dimension: "query" | "date" | "page"; rowLimit: number },
  fetchImpl: FetchLike = fetch
): Promise<{ rows: RawSearchAnalyticsRow[]; truncated: boolean }> {
  const url = `${SEARCH_ANALYTICS_ENDPOINT}/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      startDate: input.startDate,
      endDate: input.endDate,
      dimensions: [input.dimension],
      rowLimit: input.rowLimit,
    }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Search Console analytics request failed: ${res.status}`);
  const body = (await res.json()) as { rows?: unknown };
  const rawRows = Array.isArray(body.rows) ? body.rows : [];
  const rows: RawSearchAnalyticsRow[] = [];
  for (const raw of rawRows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as { keys?: unknown; clicks?: unknown; impressions?: unknown; ctr?: unknown; position?: unknown };
    if (!Array.isArray(row.keys) || row.keys.length < 1 || typeof row.keys[0] !== "string") continue;
    rows.push({
      key: row.keys[0],
      clicks: finiteMetric(row.clicks),
      impressions: finiteMetric(row.impressions),
      ctr: finiteMetric(row.ctr),
      position: finiteMetric(row.position),
    });
  }
  return { rows, truncated: rawRows.length >= input.rowLimit };
}

/** Site URLs the token can read. Unverified entries are dropped. */
export async function querySearchAnalytics(
  accessToken: string,
  siteUrl: string,
  input: { startDate: string; endDate: string },
  fetchImpl: FetchLike = fetch
): Promise<GscRankReport> {
  const res = await runSearchAnalyticsDimensionQuery(
    accessToken,
    siteUrl,
    { ...input, dimension: "query", rowLimit: 25_000 },
    fetchImpl
  );
  return {
    ...input,
    rows: res.rows.map(({ key, ...metrics }) => ({ query: key, ...metrics })),
    truncated: res.truncated,
  };
}

/** Daily Search Console clicks, impressions, CTR, and average position for time-series charting. */
export async function querySearchAnalyticsDaily(
  accessToken: string,
  siteUrl: string,
  input: { startDate: string; endDate: string },
  fetchImpl: FetchLike = fetch
): Promise<GscDailyPoint[]> {
  const res = await runSearchAnalyticsDimensionQuery(
    accessToken,
    siteUrl,
    { ...input, dimension: "date", rowLimit: 500 },
    fetchImpl
  );
  return res.rows
    .map(({ key, ...metrics }) => ({ date: key, ...metrics }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Top Search Console landing pages sorted by impressions. */
export async function querySearchAnalyticsPages(
  accessToken: string,
  siteUrl: string,
  input: { startDate: string; endDate: string },
  fetchImpl: FetchLike = fetch
): Promise<GscPageRow[]> {
  const res = await runSearchAnalyticsDimensionQuery(
    accessToken,
    siteUrl,
    { ...input, dimension: "page", rowLimit: 50 },
    fetchImpl
  );
  return res.rows
    .map(({ key, ...metrics }) => ({ page: key, ...metrics }))
    .sort((a, b) => b.impressions - a.impressions);
}

function finiteMetric(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export async function listVerifiedSites(accessToken: string, fetchImpl: FetchLike = fetch): Promise<string[]> {
  const res = await fetchImpl(SITES_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Search Console sites request failed: ${res.status}`);
  const body = (await res.json()) as { siteEntry?: unknown };
  if (!Array.isArray(body.siteEntry)) return [];
  const sites: string[] = [];
  for (const entry of body.siteEntry as Array<{ siteUrl?: unknown; permissionLevel?: unknown }>) {
    if (typeof entry?.siteUrl !== "string") continue;
    if (entry.permissionLevel === "siteUnverifiedUser") continue;
    if (entry.siteUrl.startsWith("sc-domain:")) {
      const domain = entry.siteUrl.slice("sc-domain:".length);
      if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain)) continue;
    } else {
      try {
        const parsed = new URL(entry.siteUrl);
        if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) continue;
      } catch {
        continue;
      }
    }
    if (!sites.includes(entry.siteUrl)) sites.push(entry.siteUrl);
  }
  return sites;
}

/** Best-effort revocation when the user disconnects. Failures are ignored. */
export async function revokeGoogleToken(refreshToken: string, fetchImpl: FetchLike = fetch): Promise<void> {
  try {
    await fetchImpl(REVOKE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken }),
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    });
  } catch {
    // Revocation is best-effort; the local row is already removed.
  }
}
