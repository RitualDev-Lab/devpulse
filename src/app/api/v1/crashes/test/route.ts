import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { processCrashEvent } from "@/lib/ingest/processors";
import { getCloudflareEnv } from "@/lib/cloudflare/env";
import { recordAuditEvent } from "@/lib/security/audit";
import type { VerifiedProjectRecord } from "@/lib/security/api-keys";
import { validateEventIngestPayload } from "@/lib/validation/event-ingest";
import { rejectDemoMutation } from "@/lib/security/demo-project";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/crashes/test
 * Emits an authenticated synthetic crash beacon for onboarding verification and empty-state testing.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const projectId = String(body.projectId || "").trim();
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }
    const demoDenied = rejectDemoMutation(projectId);
    if (demoDenied) return demoDenied;

    const access = await resolveProjectAccess(projectId, user);
    if (!access || !access.canWrite) {
      return NextResponse.json(
        { error: "Forbidden: Developer, Admin, or Owner permissions required." },
        { status: 403 }
      );
    }

    const [proj] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);

    if (!proj) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const eventId = `err_test_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const sampleStack = [
      "SessionVerificationError: Simulated DevPulse diagnostic crash event",
      "    at AuthVerifier.verifySession (src/auth/verifier.ts:84:19)",
      "    at processRequest (src/edge/router.ts:142:11)",
      "    at async Object.fetch (src/worker.ts:38:5)",
    ].join("\n");

    const projectRecord: VerifiedProjectRecord = {
      id: proj.id,
      userId: proj.userId,
      organizationId: proj.organizationId,
      workspaceId: proj.workspaceId,
      name: proj.name,
      slug: proj.slug,
      discordWebhookUrl: proj.discordWebhookUrl,
      slackWebhookUrl: proj.slackWebhookUrl,
      telegramBotToken: proj.telegramBotToken,
      telegramChatId: proj.telegramChatId,
      genericWebhookUrl: proj.genericWebhookUrl,
      pagerdutyRoutingKey: proj.pagerdutyRoutingKey,
      opsgenieApiKeyEncrypted: proj.opsgenieApiKeyEncrypted,
      teamsWebhookUrl: proj.teamsWebhookUrl,
      notificationEmail: proj.notificationEmail,
      emailProvider: proj.emailProvider,
      emailApiKeyEncrypted: proj.emailApiKeyEncrypted,
      ingestSampleRateBp: proj.ingestSampleRateBp,
      quotaAlertPercent: proj.quotaAlertPercent,
      matchedKeyId: null,
      scope: "ingest_only",
    };

    const sampleBody = {
      errorName: "SessionVerificationError",
      message: "Simulated telemetry beacon verified from DevPulse Dashboard",
      stackTrace: sampleStack,
      runtime: "node 22.x",
      version: "v1.0.0",
      environment: "production",
    };

    const validatedSchema = validateEventIngestPayload(sampleBody);
    if (!validatedSchema.ok) {
      return NextResponse.json({ error: validatedSchema.error }, { status: 400 });
    }

    const processed = await processCrashEvent(
      {
        kind: "crash_event",
        eventId,
        project: projectRecord,
        body: sampleBody,
        validated: validatedSchema.value,
        countryCode: "US",
        attachmentUrl: null,
        receivedAt: new Date().toISOString(),
      },
      getCloudflareEnv()
    );

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: proj.organizationId,
      workspaceId: proj.workspaceId,
      projectId: proj.id,
      action: "crash.test_beacon_sent",
      resourceType: "error_event",
      resourceId: processed.eventId,
      headers: req.headers,
    });

    return NextResponse.json({
      success: true,
      eventId: processed.eventId,
      projectId: proj.id,
      projectName: proj.name,
    });
  } catch (err) {
    console.error("POST /api/v1/crashes/test error:", err);
    return NextResponse.json({ error: "Failed to emit test crash event" }, { status: 500 });
  }
}
