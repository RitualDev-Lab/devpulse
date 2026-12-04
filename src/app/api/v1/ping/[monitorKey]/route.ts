import { NextRequest } from "next/server";
import { processHeartbeatPing } from "@/lib/monitors/heartbeat";
import { corsJsonResponse, corsPreflightResponse } from "@/lib/security/cors";

export const dynamic = "force-dynamic";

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

    let stateParam = (req.nextUrl.searchParams.get("state") || "finish").toLowerCase();
    let durationMs: number | null = null;
    let message: string | null = req.nextUrl.searchParams.get("message");

    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      if (typeof body.state === "string") stateParam = body.state.toLowerCase();
      if (typeof body.durationMs === "number") durationMs = body.durationMs;
      if (typeof body.message === "string") message = body.message;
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
