import { NextRequest, NextResponse } from "next/server";
import { OPTIONS as analyticsOptions, POST as analyticsPost } from "@/app/api/v1/analytics/route";

export const dynamic = "force-dynamic";

const TRANSPARENT_GIF_BYTES = Uint8Array.from([
  71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 128, 0, 0, 0, 0, 0, 255, 255, 255, 33, 249, 4, 1, 0, 0, 0, 0,
  44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 68, 1, 0, 59,
]);

/**
 * First-Party Cookieless Analytics Edge Proxy (`/ingest`)
 * Avoids ad-blocker filters targeting third-party `/api/v1/analytics` URLs while enforcing
 * zero-cookie HMAC visitor rotation and AI/Search crawler separation.
 */
export const OPTIONS = analyticsOptions;
export const POST = analyticsPost;

export async function GET(req: NextRequest) {
  const writeKey =
    req.nextUrl.searchParams.get("writeKey") ||
    req.nextUrl.searchParams.get("k") ||
    req.nextUrl.searchParams.get("project");
  const path = req.nextUrl.searchParams.get("path") || "/";

  if (!writeKey) {
    return NextResponse.json({
      status: "ready",
      mode: "cookieless-first-party-proxy",
      endpoint: "/ingest",
    });
  }

  const syntheticReq = new NextRequest(req.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": req.headers.get("user-agent") || "",
      "cf-ipcountry": req.headers.get("cf-ipcountry") || "",
      "x-forwarded-for": req.headers.get("x-forwarded-for") || "",
    },
    body: JSON.stringify({
      writeKey,
      path,
      referrer: req.nextUrl.searchParams.get("ref") || "direct",
      eventName: req.nextUrl.searchParams.get("event") || "pageview",
      sourceType: "web",
    }),
  });

  await analyticsPost(syntheticReq).catch(() => null);

  return new NextResponse(TRANSPARENT_GIF_BYTES, {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
