import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import type { BillingItemKey } from "@/lib/billing/plans";
import { createDodoCheckoutSession } from "@/lib/billing/dodo";
import { recordAuditEvent } from "@/lib/security/audit";
import { apiError } from "@/lib/security/api-error";
import { resolveSafeRequestOriginHeader } from "@/lib/security/origin";
import { checkOrgFieldPermission } from "@/lib/security/rbac";
import { canSessionMutateUserLevelResource } from "@/lib/security/session-scope";

export const dynamic = "force-dynamic";

const ALLOWED_ITEMS = new Set<BillingItemKey>([
  "pro",
  "team",
  "business",
  "extra_domain",
  "extra_storage",
  "extra_events",
]);

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canSessionMutateUserLevelResource(user)) {
      return NextResponse.json(
        { error: "Forbidden: Personal billing checkout requires primary GitHub login." },
        { status: 403 }
      );
    }

    const body = await req.json();
    if (body.organizationId) {
      const check = await checkOrgFieldPermission({
        organizationId: String(body.organizationId).trim(),
        user,
        required: "billing:write",
      });
      if (!check.allowed) {
        return NextResponse.json({ error: check.error }, { status: check.status });
      }
    }
    const itemKey = String(body.itemKey || "").trim() as BillingItemKey;
    const quantity = Math.max(1, Math.min(20, Number(body.quantity || 1)));

    if (!ALLOWED_ITEMS.has(itemKey)) {
      return NextResponse.json(
        {
          error:
            "Invalid billing itemKey. Choose pro, team, business, extra_domain, extra_storage, or extra_events.",
        },
        { status: 400 }
      );
    }

    const [userRow] = await db
      .select({
        email: users.email,
        name: users.name,
        dodoCustomerId: users.dodoCustomerId,
      })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);

    const origin = resolveSafeRequestOriginHeader(req.headers.get("origin"));

    const returnUrl = `${origin}/dashboard?billing=success&item=${encodeURIComponent(itemKey)}`;

    const session = await createDodoCheckoutSession({
      itemKey,
      quantity,
      userId: user.id,
      userEmail: userRow?.email || user.email,
      userName: userRow?.name || user.name || user.githubUsername,
      dodoCustomerId: userRow?.dodoCustomerId || null,
      returnUrl,
    });

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      action: "billing.checkout_created",
      resourceType: "billing_checkout",
      resourceId: session.sessionId,
      headers: req.headers,
      metadata: { itemKey, quantity },
    });

    return NextResponse.json({
      success: true,
      checkoutUrl: session.checkoutUrl,
      sessionId: session.sessionId,
      itemKey,
      quantity,
    });
  } catch (err: any) {
    console.error("POST /api/v1/billing/checkout error:", err);
    return apiError(err, "Failed to initialize Dodo checkout session", 500);
  }
}
