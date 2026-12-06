import { NextRequest } from "next/server";
import { client, db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { projects } from "@/db/schema";
import { eq, or } from "drizzle-orm";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";
import { readBoundedRequestText } from "@/lib/validation/event-ingest";
import {
  buildAcquisitionUserHash,
  normalizeAttribution,
  recordAcquisition,
} from "@/lib/revenue/attribution";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8 * 1024;
const MAX_USER_REF_CHARS = 200;

export async function OPTIONS() {
  return corsPreflightResponse("POST, OPTIONS");
}

/**
 * POST /api/v1/identify
 * Public write key auth (browser-safe). Records first-touch acquisition for one app user so later
 * Stripe revenue tagged with the same user ref (subscription metadata `devpulse_user_ref`) can be
 * attributed to the source. Stores only a project-scoped HMAC of the user ref, never the raw value.
 * Idempotent: the first recorded touch for a user wins.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req.headers);
    const rl = await checkRateLimit({
      key: `identify:${ip}`,
      limit: 60,
      windowSeconds: 60,
      shards: 4,
      shardSeed: ip,
    });
    if (!rl.allowed) {
      return corsJsonResponse(
        { error: "Identify rate limit exceeded", retryAfterSeconds: rl.retryAfterSeconds },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const bounded = await readBoundedRequestText(req, MAX_BODY_BYTES);
    if (!bounded.ok) return corsJsonResponse({ error: bounded.error }, bounded.status);

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(bounded.text || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return corsJsonResponse({ error: "Invalid JSON" }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return corsJsonResponse({ error: "Invalid JSON" }, 400);
    }

    // Same identifiers as /api/v1/analytics so the SDK's configured key works unchanged.
    const projectIdentifier = body.writeKey || body.publicWriteKey || body.project || body.projectId;
    if (!projectIdentifier) {
      return corsJsonResponse({ error: "Missing writeKey or project identifier" }, 400);
    }
    const userRef = typeof body.userId === "string" ? body.userId.trim().slice(0, MAX_USER_REF_CHARS) : "";
    if (!userRef) return corsJsonResponse({ error: "Missing userId" }, 400);

    const idStr = String(projectIdentifier).trim();
    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        or(
          eq(projects.publicWriteKey, idStr),
          eq(projects.id, idStr),
          eq(projects.slug, idStr),
          eq(projects.telemetryApiKey, idStr)
        )
      )
      .limit(1);
    if (!project) return corsJsonResponse({ error: "Project not found" }, 404);

    const userHash = await buildAcquisitionUserHash({
      secret: process.env.ANALYTICS_HASH_SECRET || "",
      projectId: project.id,
      userRef,
    });
    // Fail closed: without the secret the pseudonym cannot match Stripe metadata later.
    if (!userHash) return corsJsonResponse({ error: "Attribution is not configured" }, 503);

    await ensurePhase4Schema();
    const recorded = await recordAcquisition(client, {
      id: crypto.randomUUID(),
      projectId: project.id,
      userHash,
      attribution: normalizeAttribution(body.attribution),
    });

    return corsJsonResponse({ success: true, recorded }, 200);
  } catch (error) {
    console.error("[api] error:", error);
    return corsJsonResponse({ error: "Internal error" }, 500);
  }
}
