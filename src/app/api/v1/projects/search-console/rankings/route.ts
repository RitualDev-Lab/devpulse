import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { apiError } from "@/lib/security/api-error";
import { decryptSecret } from "@/lib/security/crypto";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { loadSearchConsoleConnection, loadSearchConsoleRefreshToken } from "@/lib/seo/gsc/store";
import {
  querySearchAnalytics,
  querySearchAnalyticsDaily,
  querySearchAnalyticsPages,
  refreshGoogleAccessToken,
} from "@/lib/seo/gsc/google";

export const dynamic = "force-dynamic";
const DAY_MS = 86_400_000;

function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** GET /api/v1/projects/search-console/rankings?projectId=...&days=28 */
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() ?? "";
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    const daysValue = Number(req.nextUrl.searchParams.get("days") || 28);
    if (!Number.isInteger(daysValue) || daysValue < 1 || daysValue > 90) {
      return NextResponse.json({ error: "days must be an integer from 1 to 90" }, { status: 400 });
    }
    const access = await resolveProjectAccess(projectId, user);
    if (!access?.canRead) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const limit = await checkRateLimit({ key: `gsc-rank:${user.id}:${projectId}`, limit: 30, windowSeconds: 3600 });
    if (!limit.allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

    const connection = await loadSearchConsoleConnection(client, projectId);
    if (!connection?.siteUrl) return NextResponse.json({ error: "Connect Search Console and choose a property first" }, { status: 409 });
    const sealed = await loadSearchConsoleRefreshToken(client, projectId);
    if (!sealed) return NextResponse.json({ error: "Search Console connection is unavailable" }, { status: 409 });
    const refreshToken = await decryptSecret(sealed);
    if (!refreshToken) return NextResponse.json({ error: "Search Console connection is unavailable" }, { status: 409 });
    const accessToken = await refreshGoogleAccessToken(refreshToken);
    // Search Analytics data is delayed; exclude today and yesterday to avoid presenting partial dates.
    const end = Date.now() - 2 * DAY_MS;
    const range = {
      startDate: utcDate(end - (daysValue - 1) * DAY_MS),
      endDate: utcDate(end),
    };
    const [report, daily, pages] = await Promise.all([
      querySearchAnalytics(accessToken, connection.siteUrl, range),
      querySearchAnalyticsDaily(accessToken, connection.siteUrl, range).catch(() => []),
      querySearchAnalyticsPages(accessToken, connection.siteUrl, range).catch(() => []),
    ]);
    const totalClicks = daily.length
      ? daily.reduce((s, d) => s + d.clicks, 0)
      : report.rows.reduce((s, r) => s + r.clicks, 0);
    const totalImpressions = daily.length
      ? daily.reduce((s, d) => s + d.impressions, 0)
      : report.rows.reduce((s, r) => s + r.impressions, 0);
    const weightedPos = daily.length
      ? daily.reduce((s, d) => s + d.position * Math.max(1, d.impressions), 0)
      : report.rows.reduce((s, r) => s + r.position * Math.max(1, r.impressions), 0);
    const weightDenom = daily.length
      ? daily.reduce((s, d) => s + Math.max(1, d.impressions), 0)
      : report.rows.reduce((s, r) => s + Math.max(1, r.impressions), 0);
    const avgPosition = weightDenom > 0 ? Math.round((weightedPos / weightDenom) * 10) / 10 : 0;
    const avgCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;

    return NextResponse.json({
      projectId,
      siteUrl: connection.siteUrl,
      ...report,
      daily,
      pages,
      summary: { totalClicks, totalImpressions, avgCtr, avgPosition },
    });
  } catch (error) {
    return apiError(error, "Could not load Search Console rankings", 502);
  }
}
