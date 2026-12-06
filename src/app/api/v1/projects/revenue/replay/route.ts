import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { recordAuditEvent } from "@/lib/security/audit";
import { decryptSecret } from "@/lib/security/crypto";
import { apiError } from "@/lib/security/api-error";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { normalizePaymentWebhookPayload } from "@/lib/integrations/payment-webhooks";
import {
  fetchStripeReplayEvents,
  StripeReplayError,
  STRIPE_REPLAY_MAX_DAYS,
} from "@/lib/integrations/stripe-replay";
import { recordPaymentEvent } from "@/lib/revenue/payment-ledger";

export const dynamic = "force-dynamic";

const DAY_MS = 86_400_000;

/**
 * Backfills the billing ledger from Stripe's event log. Replayed events use the same keys as
 * live webhooks, so anything already delivered is counted as a duplicate, not twice.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const rl = await checkRateLimit({
      key: `revenue-replay:${user.id}:${getClientIp(req.headers)}`,
      limit: 6,
      windowSeconds: 600,
      shards: 2,
      shardSeed: user.id,
    });
    if (!rl.allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

    const daysRaw = Number(req.nextUrl.searchParams.get("days") || STRIPE_REPLAY_MAX_DAYS);
    if (!Number.isFinite(daysRaw) || daysRaw < 1 || daysRaw > STRIPE_REPLAY_MAX_DAYS) {
      return NextResponse.json(
        { error: `days must be an integer from 1 to ${STRIPE_REPLAY_MAX_DAYS}` },
        { status: 400 }
      );
    }
    const days = Math.floor(daysRaw);

    const access = await resolveProjectAccess(projectId, user);
    if (!access || !access.canReplayPayments) {
      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        projectId,
        action: "revenue.replayed",
        resourceType: "project",
        resourceId: projectId,
        status: "denied",
        headers: req.headers,
        metadata: { role: access?.role || "none" },
      });
      return NextResponse.json(
        { error: "Forbidden: Only workspace owners, admins, or billing members can replay payment events." },
        { status: 403 }
      );
    }

    const apiKey = await decryptSecret(access.project.stripeApiKey).catch(() => null);
    if (!apiKey) {
      return NextResponse.json({ error: "No Stripe key configured for this project" }, { status: 400 });
    }

    let fetched: Awaited<ReturnType<typeof fetchStripeReplayEvents>>;
    try {
      fetched = await fetchStripeReplayEvents({
        apiKey,
        sinceUnix: Math.floor((Date.now() - days * DAY_MS) / 1000),
      });
    } catch (err) {
      if (err instanceof StripeReplayError) {
        const rejected = err.status === 401 || err.status === 403;
        return NextResponse.json(
          {
            error: rejected
              ? "Stripe rejected the stored key. Check its permissions for reading events."
              : "Stripe event request failed. Try again later.",
          },
          { status: rejected ? 400 : 502 }
        );
      }
      throw err;
    }

    await ensurePhase4Schema();

    let inserted = 0;
    let duplicates = 0;
    for (const raw of fetched.events) {
      const event = normalizePaymentWebhookPayload("stripe", raw);
      const outcome = await recordPaymentEvent(db, {
        userId: access.project.userId,
        projectId,
        event,
      });
      if (outcome === "inserted") inserted++;
      else duplicates++;
    }

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: access.project.organizationId,
      projectId,
      action: "revenue.replayed",
      resourceType: "project",
      resourceId: projectId,
      status: "success",
      headers: req.headers,
      metadata: { days, scanned: fetched.events.length, inserted, duplicates, truncated: fetched.truncated },
    });

    return NextResponse.json({
      projectId,
      days,
      scanned: fetched.events.length,
      inserted,
      duplicates,
      truncated: fetched.truncated,
    });
  } catch (err) {
    return apiError(err, "Failed to replay payment events", 500);
  }
}
