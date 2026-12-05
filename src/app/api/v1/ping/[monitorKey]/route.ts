import { NextRequest } from "next/server";
import { processHeartbeatPing } from "@/lib/monitors/heartbeat";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";
import { buildRateLimitHeaders, checkPublicRouteRateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const MAX_MONITOR_KEY_LENGTH = 128;
const MAX_MESSAGE_LENGTH = 500;
const MAX_BODY_LENGTH = 8192;

export async function OPTIONS() {
  return corsPreflightResponse("GET, POST, OPTIONS");
}

async function handlePing(
  req: NextRequest,
  context: { params: Promise<{ monitorKey: string }> }
) {
  try {
    const { monitorKey } = await context.params;
    const cleanKey = (monitorKey || "").trim();
    if (!cleanKey) {
      return corsJsonResponse({ error: "Missing monitorKey" }, 400);
    }
    if (cleanKey.length > MAX_MONITOR_KEY_LENGTH) {
      return corsJsonResponse({ error: "Heartbeat monitor not found" }, 404);
    }

    const rl = await checkPublicRouteRateLimit(req.headers, {
      scope: "ping",
      limit: 120,
      windowSeconds: 60,
      resource: cleanKey,
    });
    if (!rl.allowed) {
      return corsJsonResponse(
        { error: "Heartbeat ping rate limit exceeded" },
        429,
        buildRateLimitHeaders(rl)
      );
    }

    let stateParam = (req.nextUrl.searchParams.get("state") || "finish").toLowerCase();
    let durationMs: number | null = null;
    let message: string | null = req.nextUrl.searchParams.get("message");

    if (req.method === "POST") {
      const raw = await req.text();
      if (raw.length > MAX_BODY_LENGTH) {
        return corsJsonResponse({ error: "Heartbeat payload too large" }, 413);
      }
      const body = (() => {
        try {
          return JSON.parse(raw || "{}") ?? {};
        } catch {
          return {};
        }
      })();
      if (typeof body.state === "string") stateParam = body.state.toLowerCase();
      if (typeof body.durationMs === "number") durationMs = body.durationMs;
      if (typeof body.message === "string") message = body.message;
    }
    if (message && message.length > MAX_MESSAGE_LENGTH) {
      message = message.slice(0, MAX_MESSAGE_LENGTH);
    }

    const normalizedState =
      stateParam === "start" || stateParam === "fail" ? stateParam : "finish";

    const result = await processHeartbeatPing({
      monitorKey: cleanKey,
      state: normalizedState,
      durationMs,
      message,
    });

    if (!result) {
      return corsJsonResponse({ error: "Heartbeat monitor not found" }, 404);
    }

    return corsJsonResponse({
      ok: true,
      monitorKey: cleanKey,
      state: result.state,
      lastDurationMs: result.lastDurationMs,
      nextDueAt: result.nextDueAt,
    });
  } catch (err) {
    console.error("Heartbeat ping error:", err);
    return corsJsonResponse({ error: "Heartbeat ping failed" }, 500);
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ monitorKey: string }> }
) {
  return handlePing(req, context);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ monitorKey: string }> }
) {
  return handlePing(req, context);
}
