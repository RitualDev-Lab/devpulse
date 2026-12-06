import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { apiError } from "@/lib/security/api-error";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { loadReleaseCard } from "@/lib/revenue/release-card";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/projects/revenue/release-card?projectId=<id>&version=<release>&days=<1-90>
 * Auth: signed-in user with access to the project. `version` defaults to the latest release.
 * Read-only. Before the Phase 3/4 schema is applied it reports schemaPending instead of failing.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const rl = await checkRateLimit({
      key: `revenue-release-card:${user.id}:${getClientIp(req.headers)}`,
      limit: 60,
      windowSeconds: 60,
      shards: 4,
      shardSeed: user.id,
    });
    if (!rl.allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    const access = await resolveProjectAccess(projectId, user);
    if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const daysRaw = Number(req.nextUrl.searchParams.get("days") || 7);
    if (!Number.isFinite(daysRaw) || daysRaw < 1 || daysRaw > 90) {
      return NextResponse.json({ error: "days must be an integer from 1 to 90" }, { status: 400 });
    }
    const version = req.nextUrl.searchParams.get("version")?.trim() || null;

    try {
      const card = await loadReleaseCard(client, projectId, version, Math.floor(daysRaw));
      if (!card) return NextResponse.json({ error: "Release not found" }, { status: 404 });
      return NextResponse.json({ projectId, card });
    } catch (error) {
      // Column or table not added yet (no webhook or identify call since deploy): report pending instead of failing.
      if (!/no such (column|table)/i.test(String((error as Error)?.message || ""))) throw error;
      return NextResponse.json({ projectId, card: null, schemaPending: true });
    }
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}
