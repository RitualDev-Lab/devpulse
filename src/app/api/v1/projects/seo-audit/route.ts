import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { getCloudflareEnv, runWithWaitUntil } from "@/lib/cloudflare/env";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { apiError } from "@/lib/security/api-error";
import { checkRateLimit } from "@/lib/security/rate-limit";
import type { SeoAuditQueueMessage } from "@/lib/ingest/types";
import { normalizeCrawlUrl } from "@/lib/seo/audit/engine";
import { createSafePageFetcher } from "@/lib/seo/audit/fetcher";
import {
  createSeoAuditRun,
  ensureSeoAuditSchema,
  executeSeoAuditRun,
  getSeoAuditRun,
  listSeoAuditRuns,
} from "@/lib/seo/audit/runs";
import { TRAFFIC_WINDOW_DAYS } from "@/lib/seo/audit/traffic";

export const dynamic = "force-dynamic";

const DEFAULT_ROUTE_PAGES = 25;
const MAX_ROUTE_PAGES = 50;
const MAX_URL_LENGTH = 2048;

/**
 * POST /api/v1/projects/seo-audit
 * Body: { projectId: string, startUrl: string, maxPages?: number (1-50, default 25) }
 * Auth: signed-in user with access to the project. Saves a queued run and returns 202 with its id.
 * The crawl runs on the ingest queue (or in the background without one). Poll GET for the result.
 * Rate limited to 5 runs per hour per user.
 *
 * GET /api/v1/projects/seo-audit?projectId=...[&runId=...]
 * Without runId: recent runs, newest first. With runId: one run, including its report once done.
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

    await ensureSeoAuditSchema(client);
    const run = await createSeoAuditRun(client, {
      id: `sar_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
      projectId,
      startUrl,
      maxPages,
      requestedBy: user.id,
    });

    const message: SeoAuditQueueMessage = {
      kind: "seo_audit",
      runId: run.id,
      projectId,
      requestedAt: run.createdAt,
    };
    const cfEnv = getCloudflareEnv();
    let queued = false;
    if (cfEnv?.DEVPULSE_INGEST_QUEUE) {
      try {
        await cfEnv.DEVPULSE_INGEST_QUEUE.send(message, { contentType: "json" });
        queued = true;
      } catch {
        // Fall through to in-process background execution
      }
    }
    if (!queued) {
      runWithWaitUntil(executeSeoAuditRun(client, run.id, createSafePageFetcher()));
    }

    return NextResponse.json(
      { projectId, runId: run.id, status: run.status, trafficWindowDays: TRAFFIC_WINDOW_DAYS },
      { status: 202 }
    );
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const params = new URL(req.url).searchParams;
    const projectId = (params.get("projectId") ?? "").trim();
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

    const access = await resolveProjectAccess(projectId, user);
    if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    await ensureSeoAuditSchema(client);
    const runId = (params.get("runId") ?? "").trim();
    if (runId) {
      const run = await getSeoAuditRun(client, runId, projectId);
      if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
      return NextResponse.json({ projectId, trafficWindowDays: TRAFFIC_WINDOW_DAYS, run });
    }

    const runs = await listSeoAuditRuns(client, projectId);
    return NextResponse.json({ projectId, trafficWindowDays: TRAFFIC_WINDOW_DAYS, runs });
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}
