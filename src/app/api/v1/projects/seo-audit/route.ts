import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { apiError } from "@/lib/security/api-error";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { normalizeCrawlUrl, runSiteAudit } from "@/lib/seo/audit/engine";
import { createSafePageFetcher } from "@/lib/seo/audit/fetcher";
import { loadPageTraffic, TRAFFIC_WINDOW_DAYS } from "@/lib/seo/audit/traffic";

export const dynamic = "force-dynamic";

const DEFAULT_ROUTE_PAGES = 25;
const MAX_ROUTE_PAGES = 50;
const MAX_URL_LENGTH = 2048;

/**
 * POST /api/v1/projects/seo-audit
 * Body: { projectId: string, startUrl: string, maxPages?: number (1-50, default 25) }
 * Auth: signed-in user with access to the project. Crawls the start URL's origin (every redirect
 * hop and host is checked against the SSRF guard), then returns issues and a fix list weighted by
 * the last 30 days of page views. Writes nothing. Rate limited to 5 runs per hour per user.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const rl = await checkRateLimit({
      key: `seo-audit:${user.id}`,
      limit: 5,
      windowSeconds: 3600,
      shards: 4,
      shardSeed: user.id,
    });
    if (!rl.allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Body must be a JSON object" }, { status: 400 });
    }

    const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

    const rawUrl = typeof body.startUrl === "string" ? body.startUrl.trim() : "";
    const startUrl = rawUrl.length > 0 && rawUrl.length <= MAX_URL_LENGTH ? normalizeCrawlUrl(rawUrl) : null;
    if (!startUrl) {
      return NextResponse.json({ error: "startUrl must be an absolute http or https URL" }, { status: 400 });
    }

    let maxPages = DEFAULT_ROUTE_PAGES;
    if (body.maxPages !== undefined) {
      if (!Number.isInteger(body.maxPages) || (body.maxPages as number) < 1 || (body.maxPages as number) > MAX_ROUTE_PAGES) {
        return NextResponse.json({ error: `maxPages must be an integer from 1 to ${MAX_ROUTE_PAGES}` }, { status: 400 });
      }
      maxPages = body.maxPages as number;
    }

    const access = await resolveProjectAccess(projectId, user);
    if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const trafficByPath = await loadPageTraffic(client, projectId, TRAFFIC_WINDOW_DAYS);
    const report = await runSiteAudit({
      startUrl,
      fetchPage: createSafePageFetcher(),
      trafficByPath,
      maxPages,
    });
    return NextResponse.json({ projectId, trafficWindowDays: TRAFFIC_WINDOW_DAYS, report });
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}
