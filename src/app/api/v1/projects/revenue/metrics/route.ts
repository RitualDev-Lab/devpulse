import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { client, db } from "@/db";
import { billingEvents } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { apiError } from "@/lib/security/api-error";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { computeSubscriptionMetrics } from "@/lib/revenue/subscription-metrics";
import { loadAttributionReport, loadLandingRevenueReport } from "@/lib/revenue/attribution";

export const dynamic = "force-dynamic";

const MAX_LEDGER_ROWS = 50_000;

/**
 * GET /api/v1/projects/revenue/metrics?projectId=<id>&days=<1-365>
 * Auth: signed-in user with access to the project. Reads the normalized payment ledger
 * (rows written by the payment webhook with an event kind). Pre-Phase 4 rows are excluded.
 * Read-only: schema changes stay on the webhook write path.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const rl = await checkRateLimit({
      key: `revenue-metrics:${user.id}:${getClientIp(req.headers)}`,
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

    const daysRaw = Number(req.nextUrl.searchParams.get("days") || 30);
    if (!Number.isFinite(daysRaw) || daysRaw < 1 || daysRaw > 365) {
      return NextResponse.json({ error: "days must be an integer from 1 to 365" }, { status: 400 });
    }
    const windowDays = Math.floor(daysRaw);

    let rows: Awaited<ReturnType<typeof loadLedger>> = [];
    let attribution: Awaited<ReturnType<typeof loadAttributionReport>> = [];
    let landingRevenue: Awaited<ReturnType<typeof loadLandingRevenueReport>> = [];
    try {
      rows = await loadLedger(projectId);
      attribution = await loadAttributionReport(client, projectId, windowDays);
      landingRevenue = await loadLandingRevenueReport(client, projectId, windowDays);
    } catch (error) {
      // Column or table not added yet (no webhook or identify call since deploy): report no data instead of failing.
      if (!/no such (column|table)/i.test(String((error as Error)?.message || ""))) throw error;
    }
    const sampleLimited = rows.length > MAX_LEDGER_ROWS;
    const currencies = computeSubscriptionMetrics(rows.slice(0, MAX_LEDGER_ROWS), { windowDays });

    return NextResponse.json({ projectId, windowDays, sampleLimited, currencies, attribution, landingRevenue });
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}

function loadLedger(projectId: string) {
  return db
    .select({
      eventKind: billingEvents.eventKind,
      subscriptionId: billingEvents.subscriptionId,
      amountCents: billingEvents.amountCents,
      currency: billingEvents.currency,
      itemKey: billingEvents.itemKey,
      createdAt: billingEvents.createdAt,
    })
    .from(billingEvents)
    .where(and(eq(billingEvents.projectId, projectId), isNotNull(billingEvents.eventKind)))
    .orderBy(asc(billingEvents.createdAt))
    .limit(MAX_LEDGER_ROWS + 1);
}
