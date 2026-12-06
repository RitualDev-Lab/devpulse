import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { apiError } from "@/lib/security/api-error";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { MAX_TIMELINE_DAYS, loadReleaseTimeline } from "@/lib/distribution/release-timeline";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/projects/release-timeline?projectId=<id>&version=<release>&days=<1-90>
 * Auth: signed-in user with access to the project. Read-only. Returns downloads per day for the
 * release's version, daily crashes, and lifetime crash-free rate. Before the Phase 4/5 schema is
 * applied it reports schemaPending instead of failing.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const rl = await checkRateLimit({
      key: `release-timeline:${user.id}:${getClientIp(req.headers)}`,
      limit: 60,
      windowSeconds: 60,
      shards: 4,
      shardSeed: user.id,
    });
    if (!rl.allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    const version = req.nextUrl.searchParams.get("version")?.trim() || "";
    if (!version || version.length > 64) {
      return NextResponse.json({ error: "Missing version" }, { status: 400 });
    }
    const access = await resolveProjectAccess(projectId, user);
    if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const daysRaw = Number(req.nextUrl.searchParams.get("days") || 30);
    if (!Number.isFinite(daysRaw) || daysRaw < 1 || daysRaw > MAX_TIMELINE_DAYS) {
      return NextResponse.json({ error: `days must be an integer from 1 to ${MAX_TIMELINE_DAYS}` }, { status: 400 });
    }

    try {
      const timeline = await loadReleaseTimeline(client, projectId, version, Math.floor(daysRaw));
      if (!timeline) return NextResponse.json({ error: "Release not found" }, { status: 404 });
      return NextResponse.json({ projectId, timeline });
    } catch (error) {
      // Table or column not created yet (snapshots not refreshed since deploy): report pending instead of failing.
      if (!/no such (column|table)/i.test(String((error as Error)?.message || ""))) throw error;
      return NextResponse.json({ projectId, timeline: null, schemaPending: true });
    }
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}
