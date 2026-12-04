import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { getCloudflareEnv } from "@/lib/cloudflare/env";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/stream?projectId=...&channel=all|crashes|logs
 * Upgrades authenticated dashboard clients to a Cloudflare Durable Object WebSocket
 * (`DevPulseLiveRoom`) for sub-second real-time Crash & Live Log Tail.
 * Returns 501 outside Cloudflare Workers so the UI seamlessly falls back to HTTP polling.
 */
export async function GET(req: NextRequest) {
  const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
  const rawChannel = req.nextUrl.searchParams.get("channel");
  const channel = rawChannel === "crashes" || rawChannel === "logs" ? rawChannel : "all";

  if (!projectId) {
    return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
  }

  if (!isPublicDemoProject(projectId)) {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const access = await resolveProjectAccess(projectId, user);
    if (!access || !access.canRead) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  const upgrade = req.headers.get("upgrade");
  if (!upgrade || upgrade.toLowerCase() !== "websocket") {
    return NextResponse.json(
      { error: "Upgrade: websocket header required" },
      { status: 426 }
    );
  }

  const cfEnv = getCloudflareEnv();
  if (!cfEnv?.DEVPULSE_LIVE_ROOM) {
    return NextResponse.json(
      {
        error: "WebSocket Durable Object not available in this runtime; use polling fallback.",
        code: "WS_UNSUPPORTED",
      },
      { status: 501 }
    );
  }

  const roomId = cfEnv.DEVPULSE_LIVE_ROOM.idFromName(projectId);
  const stub = cfEnv.DEVPULSE_LIVE_ROOM.get(roomId);
  return stub.fetch(
    new Request(`https://live-room.internal/ws?channel=${encodeURIComponent(channel)}`, {
      headers: req.headers,
    })
  );
}
