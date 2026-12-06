import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { billingEvents, projectConnectors, projects } from "@/db/schema";
import { decryptSecret } from "@/lib/security/crypto";
import { readBoundedRequestText } from "@/lib/validation/event-ingest";
import {
  normalizePaymentWebhookPayload,
  verifyPaymentWebhookSignature,
  type SupportedPaymentWebhookProvider,
} from "@/lib/integrations/payment-webhooks";

export const dynamic = "force-dynamic";

const VALID_PROVIDERS = new Set<SupportedPaymentWebhookProvider>([
  "stripe",
  "dodo",
  "paddle",
  "lemonsqueezy",
  "polar",
  "gumroad",
  "razorpay",
]);

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ provider: string }> }
) {
  try {
    const { provider: rawProvider } = await ctx.params;
    const provider = rawProvider.toLowerCase() as SupportedPaymentWebhookProvider;
    if (!VALID_PROVIDERS.has(provider)) {
      return NextResponse.json({ error: "Unsupported payment webhook provider" }, { status: 400 });
    }

    const bounded = await readBoundedRequestText(req, 512 * 1024);
    if (!bounded.ok) {
      return NextResponse.json({ error: bounded.error }, { status: bounded.status });
    }

    const projectId = req.nextUrl.searchParams.get("projectId");
    if (!projectId) {
      return NextResponse.json({ error: "Missing ?projectId=... parameter" }, { status: 400 });
    }

    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const connectorRows = await db
      .select()
      .from(projectConnectors)
      .where(
        and(
          eq(projectConnectors.projectId, projectId),
          eq(projectConnectors.category, "payment"),
          eq(projectConnectors.provider, provider)
        )
      )
      .limit(1);

    let secret = connectorRows[0]?.credentialsEncrypted
      ? await decryptSecret(connectorRows[0].credentialsEncrypted).catch(() => null)
      : null;
    if (!secret && provider === "stripe") {
      secret = process.env.STRIPE_WEBHOOK_SECRET || (await decryptSecret(project.stripeApiKey).catch(() => null));
    }
    if (!secret && provider === "dodo") {
      secret = process.env.DODO_PAYMENTS_WEBHOOK_KEY || (await decryptSecret(project.dodoPaymentsApiKey).catch(() => null));
    }

    if (!secret) {
      return NextResponse.json(
        { error: `No signing secret configured for ${provider} connector on this project` },
        { status: 401 }
      );
    }

    const sigValid = await verifyPaymentWebhookSignature({
      provider,
      rawBody: bounded.text,
      headers: req.headers,
      secret,
    });
    if (!sigValid) {
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
    }

    const payload = JSON.parse(bounded.text) as Record<string, unknown>;
    const normalized = normalizePaymentWebhookPayload(provider, payload);
    await ensurePhase4Schema();

    await db
      .insert(billingEvents)
      .values({
        id: `be_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
        userId: project.userId,
        projectId: project.id,
        provider: normalized.provider,
        externalEventId: normalized.externalEventId,
        eventType: normalized.eventType,
        paymentId: normalized.externalEventId,
        subscriptionId: normalized.subscriptionId,
        eventKind: normalized.eventKind,
        itemKey: normalized.isRecurring ? `sub_${normalized.interval}` : "one_time",
        amountCents: normalized.amountCents,
        currency: normalized.currency,
        status: normalized.status,
        invoiceUrl: normalized.invoiceUrl || null,
        rawPayloadJson: JSON.stringify({
          customer: normalized.customer,
          interval: normalized.interval,
          isRecurring: normalized.isRecurring,
        }),
        createdAt: normalized.createdAt,
      })
      .onConflictDoNothing();

    if (connectorRows[0]) {
      await db
        .update(projectConnectors)
        .set({
          lastSyncedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(projectConnectors.id, connectorRows[0].id))
        .catch(() => {});
    }

    return NextResponse.json({
      received: true,
      provider: normalized.provider,
      externalEventId: normalized.externalEventId,
      amountCents: normalized.amountCents,
      currency: normalized.currency,
      status: normalized.status,
    });
  } catch (err) {
    console.error("POST /api/v1/webhooks/payments/[provider] error:", err);
    return NextResponse.json({ error: "Failed to process payment webhook" }, { status: 500 });
  }
}
