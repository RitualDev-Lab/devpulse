import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { apiError } from "@/lib/security/api-error";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { encryptSecret } from "@/lib/security/crypto";
import {
  buildGscPendingState,
  GSC_PENDING_COOKIE,
  GSC_PENDING_TTL_SECONDS,
} from "@/lib/seo/gsc/google";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/projects/search-console/connect
 * Body: { projectId: string }
 * Records which project the next Google sign-in should link to. The browser then calls
 * Supabase linkIdentity with the webmasters.readonly scope; the callback reads this cookie.
 * Auth: signed-in user with write access to the project. The cookie is sealed and lasts 10 minutes.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const rl = await checkRateLimit({
      key: `search-console-connect:${user.id}`,
      limit: 10,
      windowSeconds: 3600,
      shards: 4,
      shardSeed: user.id,
    });
    if (!rl.allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Body must be a JSON object" }, { status: 400 });
    }
    const projectId =
      body && typeof body === "object" && typeof (body as { projectId?: unknown }).projectId === "string"
        ? (body as { projectId: string }).projectId.trim()
        : "";
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

    const access = await resolveProjectAccess(projectId, user);
    if (!access?.canWrite) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const sealed = await encryptSecret(JSON.stringify(buildGscPendingState(projectId, user.id, Date.now())));
    if (!sealed) {
      return NextResponse.json({ error: "Search Console linking is not configured" }, { status: 503 });
    }

    const res = NextResponse.json({ ok: true, expiresInSeconds: GSC_PENDING_TTL_SECONDS });
    res.cookies.set(GSC_PENDING_COOKIE, sealed, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: GSC_PENDING_TTL_SECONDS,
    });
    return res;
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}
