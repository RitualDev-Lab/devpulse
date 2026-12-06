import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { apiError } from "@/lib/security/api-error";
import { decryptSecret } from "@/lib/security/crypto";
import {
  listVerifiedSites,
  refreshGoogleAccessToken,
  revokeGoogleToken,
} from "@/lib/seo/gsc/google";
import {
  deleteSearchConsoleConnection,
  loadSearchConsoleConnection,
  loadSearchConsoleRefreshToken,
  selectSearchConsoleSite,
} from "@/lib/seo/gsc/store";

export const dynamic = "force-dynamic";

const MAX_SITE_URL_LENGTH = 2048;
const GOOGLE_UNREACHABLE = "Could not reach Google Search Console. Try again later.";

/** Resolves a usable access token from the stored refresh token. Null when the link is gone or unreadable. */
async function accessTokenForProject(projectId: string): Promise<string | null> {
  const sealed = await loadSearchConsoleRefreshToken(client, projectId);
  if (!sealed) return null;
  const refreshToken = await decryptSecret(sealed);
  if (!refreshToken) return null;
  return refreshGoogleAccessToken(refreshToken);
}

function projectIdFrom(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * GET /api/v1/projects/search-console?projectId=...
 * Connection status. When connected but no property is chosen, includes the verified properties.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const projectId = projectIdFrom(new URL(req.url).searchParams.get("projectId"));
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    const access = await resolveProjectAccess(projectId, user);
    if (!access?.canRead) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const conn = await loadSearchConsoleConnection(client, projectId);
    const base = {
      projectId,
      connected: Boolean(conn),
      googleEmail: conn?.googleEmail ?? null,
      siteUrl: conn?.siteUrl ?? null,
      lastSyncedAt: conn?.lastSyncedAt ?? null,
    };
    if (!conn || conn.siteUrl) return NextResponse.json(base);

    try {
      const accessToken = await accessTokenForProject(projectId);
      if (!accessToken) return NextResponse.json({ ...base, sites: [], sitesError: true });
      const sites = await listVerifiedSites(accessToken);
      return NextResponse.json({ ...base, sites });
    } catch {
      return NextResponse.json({ ...base, sites: [], sitesError: true });
    }
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}

/**
 * PUT /api/v1/projects/search-console
 * Body: { projectId: string, siteUrl: string }
 * Chooses the Search Console property. The URL must be one the linked account has verified.
 */
export async function PUT(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Body must be a JSON object" }, { status: 400 });
    }
    const projectId = projectIdFrom(body.projectId);
    const siteUrl = typeof body.siteUrl === "string" ? body.siteUrl.trim() : "";
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    if (!siteUrl || siteUrl.length > MAX_SITE_URL_LENGTH) {
      return NextResponse.json({ error: "siteUrl is required" }, { status: 400 });
    }
    const access = await resolveProjectAccess(projectId, user);
    if (!access?.canWrite) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    let sites: string[];
    try {
      const accessToken = await accessTokenForProject(projectId);
      if (!accessToken) return NextResponse.json({ error: "Connect Google Search Console first" }, { status: 404 });
      sites = await listVerifiedSites(accessToken);
    } catch {
      return NextResponse.json({ error: GOOGLE_UNREACHABLE }, { status: 502 });
    }
    if (!sites.includes(siteUrl)) {
      return NextResponse.json({ error: "Choose a verified property from the list" }, { status: 400 });
    }
    const saved = await selectSearchConsoleSite(client, projectId, siteUrl);
    if (!saved) return NextResponse.json({ error: "Connect Google Search Console first" }, { status: 404 });
    return NextResponse.json({ projectId, siteUrl });
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}

/**
 * DELETE /api/v1/projects/search-console?projectId=...
 * Removes the stored Google link for the project and revokes the token on a best-effort basis.
 */
export async function DELETE(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const projectId = projectIdFrom(new URL(req.url).searchParams.get("projectId"));
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    const access = await resolveProjectAccess(projectId, user);
    if (!access?.canWrite) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const sealed = await loadSearchConsoleRefreshToken(client, projectId);
    await deleteSearchConsoleConnection(client, projectId);
    if (sealed) {
      const refreshToken = await decryptSecret(sealed);
      if (refreshToken) await revokeGoogleToken(refreshToken);
    }
    return NextResponse.json({ ok: true, projectId });
  } catch (error) {
    return apiError(error, "Internal error", 500);
  }
}
