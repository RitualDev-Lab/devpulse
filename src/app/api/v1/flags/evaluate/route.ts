import { NextRequest } from "next/server";
import { db } from "@/db";
import { featureFlags, flagExposures } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { verifyTelemetryApiKey } from "@/lib/security/api-keys";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";
import { evaluateFlagForUser, parseFlagVariants } from "@/lib/flags/flag-engine";
import { buildFlagUserHash } from "@/lib/flags/user-hash";

export const dynamic = "force-dynamic";

export async function OPTIONS() {
  return corsPreflightResponse("GET, POST, OPTIONS");
}

/**
 * GET /api/v1/flags/evaluate?userId=...&key=...  (Authorization: Bearer <key>)
 * High-speed SDK endpoint powering: if (await pulse.flag("new-checkout")) { ... }
 */
export async function GET(req: NextRequest) {
  try {
    // Keys are accepted only in headers. Query strings leak into logs and referrers.
    const apiKey = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
    const userKey = (req.nextUrl.searchParams.get("userId") || "anonymous").slice(0, 200);
    const singleKey = req.nextUrl.searchParams.get("key");

    if (!apiKey.trim()) {
      return corsJsonResponse({ error: "Missing apiKey" }, 401);
    }

    const project = await verifyTelemetryApiKey(apiKey);
    if (!project) {
      return corsJsonResponse({ error: "Invalid apiKey" }, 403);
    }

    const rows = singleKey
      ? await db
          .select()
          .from(featureFlags)
          .where(and(eq(featureFlags.projectId, project.id), eq(featureFlags.key, singleKey)))
      : await db
          .select()
          .from(featureFlags)
          .where(eq(featureFlags.projectId, project.id));

    const flags: Record<string, boolean> = {};
    const variants: Record<string, string> = {};

    for (const row of rows) {
      const evaluated = evaluateFlagForUser(row, userKey);
      flags[row.key] = evaluated.enabled;
      variants[row.key] = evaluated.variant;
    }

    return corsJsonResponse(
      { flags, variants, userId: userKey },
      200,
      { "Cache-Control": "no-store" }
    );
  } catch (err) {
    console.error("GET /api/v1/flags/evaluate error:", err);
    return corsJsonResponse({ error: "Flag evaluation failed" }, 500);
  }
}

/**
 * POST /api/v1/flags/evaluate
 * Tracks A/B test exposure and conversion events from the SDK.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const apiKey =
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || body.apiKey || "";
    const project = await verifyTelemetryApiKey(String(apiKey));
    if (!project) {
      return corsJsonResponse({ error: "Invalid apiKey" }, 403);
    }

    const flagKey = String(body.flagKey || body.key || "").trim();
    const variant = String(body.variant || "control").trim();
    const rawUserKey = String(body.userId || body.userKey || "").trim().slice(0, 200);
    const converted = Boolean(body.converted);

    if (!flagKey) {
      return corsJsonResponse({ error: "Missing flagKey" }, 400);
    }

    const [flag] = await db.select().from(featureFlags).where(and(eq(featureFlags.projectId, project.id), eq(featureFlags.key, flagKey))).limit(1);
    if (!flag) return corsJsonResponse({ error: "Unknown flag" }, 404);
    const allowedVariants = parseFlagVariants(flag.variantsJson).map((v) => v.name);
    if (!allowedVariants.includes(variant)) return corsJsonResponse({ error: "Unknown flag variant" }, 400);

    // Exposure may only be recorded for a real assignment into the enabled rollout.
    const assignment = evaluateFlagForUser(flag, rawUserKey || "anonymous");
    if (!assignment.enabled) return corsJsonResponse({ success: true, recorded: false }, 200);
    if (assignment.variant !== variant) {
      return corsJsonResponse({ error: "Flag variant does not match assignment" }, 400);
    }
    const userHash = await buildFlagUserHash({ secret: process.env.ANALYTICS_HASH_SECRET || "", projectId: project.id, flagKey, userId: rawUserKey });

    await db.insert(flagExposures).values({
      id: `exp_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      projectId: project.id,
      flagKey,
      variant,
      userKey: userHash || "anonymous",
      userHash,
      converted,
    });

    return corsJsonResponse({ success: true }, 200);
  } catch (err) {
    console.error("POST /api/v1/flags/evaluate error:", err);
    return corsJsonResponse({ error: "Failed to track flag exposure" }, 500);
  }
}
