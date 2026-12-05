import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { verifyScopedTelemetryApiKey } from "@/lib/security/api-keys";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";
import {
  emptyUnifiedSummary,
  isMissingUnifiedEventsTable,
  loadUnifiedSummary,
  type UnifiedSummary,
} from "@/lib/events/store";

export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return corsPreflightResponse("GET, OPTIONS");
}

/**
 * GET /api/v1/events/summary?projectId=<id>&days=<1-90>
 * Auth: `Authorization: Bearer <read key>` (project comes from the key), or a signed-in user
 * with access to `projectId`. Reads the unified data plane written by POST /api/v1/events.
 */
export async function GET(req: NextRequest) {
  try {
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    const rl = await checkRateLimit({
      key: `events-summary:${token ? "key" : getClientIp(req.headers)}`,
      limit: 120,
      windowSeconds: 60,
      shards: 4,
      shardSeed: getClientIp(req.headers),
    });
    if (!rl.allowed) {
      return corsJsonResponse({ error: "Rate limit exceeded" }, 429);
    }

    let projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    if (token) {
      const scoped = await verifyScopedTelemetryApiKey(token, "read");
      if (!scoped.ok) {
        return corsJsonResponse({ error: scoped.reason, code: scoped.code }, scoped.status);
      }
      projectId = scoped.project.id;
    } else {
      if (!projectId) return corsJsonResponse({ error: "Missing projectId" }, 400);
      const user = await getCurrentUser();
      if (!user) return corsJsonResponse({ error: "Unauthorized" }, 401);
      const access = await resolveProjectAccess(projectId, user);
      if (!access) return corsJsonResponse({ error: "Forbidden" }, 403);
    }

    const daysRaw = Number(req.nextUrl.searchParams.get("days") || 7);
    if (!Number.isFinite(daysRaw) || daysRaw < 1 || daysRaw > 90) {
      return corsJsonResponse({ error: "days must be an integer from 1 to 90" }, 400);
    }
    const days = Math.floor(daysRaw);
    const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();

    // Read-only: schema setup stays on the write path (POST /api/v1/events) so read-scoped keys never run DDL.
    let summary: UnifiedSummary;
    try {
      summary = await loadUnifiedSummary(client, projectId, sinceIso);
    } catch (error) {
      if (!isMissingUnifiedEventsTable(error)) throw error;
      summary = emptyUnifiedSummary(sinceIso);
    }
    return NextResponse.json({ projectId, days, ...summary });
  } catch (error) {
    console.error("[events/summary] failed", error);
    return corsJsonResponse({ error: "Internal error" }, 500);
  }
}
