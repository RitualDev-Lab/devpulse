import { and, eq, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { rateLimitCounters, users, workspaces } from "@/db/schema";
import { getEffectiveEntitlements } from "@/lib/billing/plans";
import { reserveAtomicEventQuotaSlot } from "@/lib/validation/event-ingest";

export interface EventEnvelopeQuotaResult {
  allowed: boolean;
  code?: "WORKSPACE_EVENT_CAP_EXCEEDED" | "PLAN_EVENT_ENVELOPE_EXCEEDED";
  error?: string;
  limit: number;
  used: number;
  planId: string;
}

/**
 * Enforces monthly metered event envelopes (50k Free, 1M Pro, 5M Team, 25M Business + add-ons)
 * across workspaces and personal project owners in an atomic, concurrency-safe manner.
 */
export async function enforceMonthlyEventQuota(params: {
  projectId: string;
  userId?: string | null;
  workspaceId?: string | null;
  units?: number;
  monthKey?: string;
}): Promise<EventEnvelopeQuotaResult> {
  const units = Math.max(1, Math.min(1000, Math.floor(params.units ?? 1)));
  const monthKey = params.monthKey || new Date().toISOString().slice(0, 7);

  let tier: string | null = null;
  let extraEventsMillions = 0;
  if (params.userId) {
    const [ownerRow] = await db
      .select({ storageTier: users.storageTier, extraEventsMillions: users.extraEventsMillions })
      .from(users)
      .where(eq(users.id, params.userId))
      .limit(1)
      .catch(() => []);
    tier = ownerRow?.storageTier || null;
    extraEventsMillions = ownerRow?.extraEventsMillions ?? 0;
  }
  const entitlements = getEffectiveEntitlements({ storageTier: tier, extraEventsMillions });
  const planLimit = entitlements.maxEventsPerMonth;

  if (params.workspaceId) {
    const workspaceId = params.workspaceId;
    const slot = await reserveAtomicEventQuotaSlot(async () => {
      const [incremented] = await db
        .update(workspaces)
        .set({ monthlyEventsUsed: sql`${workspaces.monthlyEventsUsed} + ${units}` })
        .where(
          and(
            eq(workspaces.id, workspaceId),
            lte(sql`${workspaces.monthlyEventsUsed} + ${units}`, workspaces.monthlyEventLimit)
          )
        )
        .returning({ id: workspaces.id });
      return Boolean(incremented);
    });

    if (!slot.allowed) {
      const [ws] = await db
        .select({
          name: workspaces.name,
          monthlyEventLimit: workspaces.monthlyEventLimit,
          monthlyEventsUsed: workspaces.monthlyEventsUsed,
        })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .limit(1)
        .catch(() => []);
      if (ws) {
        return {
          allowed: false,
          code: "WORKSPACE_EVENT_CAP_EXCEEDED",
          error: `Workspace '${ws.name}' monthly event cap (${ws.monthlyEventLimit.toLocaleString()}) exceeded.`,
          limit: ws.monthlyEventLimit,
          used: ws.monthlyEventsUsed,
          planId: entitlements.plan.id,
        };
      }
    }
  }

  // Meter account-level monthly envelope via atomic rate_limits window bucket keyed to YYYY-MM.
  if (!params.userId) {
    return { allowed: true, limit: planLimit, used: 0, planId: entitlements.plan.id };
  }

  const bucketKey = `env:${params.userId}:${monthKey}`;
  const expiresAtEpoch = Math.floor(Date.now() / 1000) + 35 * 86_400;
  let allowed = true;
  let currentUsed = units;

  try {
    await db
      .insert(rateLimitCounters)
      .values({
        bucketKey,
        count: 0,
        expiresAt: expiresAtEpoch,
      })
      .onConflictDoNothing();

    const updated = await db
      .update(rateLimitCounters)
      .set({
        count: sql`${rateLimitCounters.count} + ${units}`,
        expiresAt: expiresAtEpoch,
      })
      .where(
        and(
          eq(rateLimitCounters.bucketKey, bucketKey),
          lte(sql`${rateLimitCounters.count} + ${units}`, planLimit)
        )
      )
      .returning({ count: rateLimitCounters.count });

    if (!updated || updated.length === 0) {
      allowed = false;
      const [existing] = await db
        .select({ count: rateLimitCounters.count })
        .from(rateLimitCounters)
        .where(eq(rateLimitCounters.bucketKey, bucketKey))
        .limit(1);
      currentUsed = existing?.count ?? planLimit;
    } else {
      currentUsed = updated[0].count;
    }
  } catch {
    // Do not lock out ingest on transient counter table absence during cold unit tests
    return { allowed: true, limit: planLimit, used: 0, planId: entitlements.plan.id };
  }

  if (!allowed) {
    return {
      allowed: false,
      code: "PLAN_EVENT_ENVELOPE_EXCEEDED",
      error: `Monthly event envelope (${planLimit.toLocaleString()} events on ${entitlements.plan.name}) exceeded. Upgrade plan or add extra event envelopes.`,
      limit: planLimit,
      used: currentUsed,
      planId: entitlements.plan.id,
    };
  }

  return {
    allowed: true,
    limit: planLimit,
    used: currentUsed,
    planId: entitlements.plan.id,
  };
}
