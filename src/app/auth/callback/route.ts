import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth";
import { client, db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "@/lib/security/crypto";
import {
  SESSION_CACHE_COOKIE,
  SESSION_CACHE_TTL_SECONDS,
  computeSupabaseCookieFingerprint,
  createSignedSessionCacheToken,
} from "@/lib/security/session-cache";
import {
  resolveSafePublicOrigin,
  sanitizeRelativeRedirectPath,
} from "@/lib/security/origin";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { GSC_PENDING_COOKIE, parseGscPendingState } from "@/lib/seo/gsc/google";
import { completeSearchConsoleLink } from "@/lib/seo/gsc/link";
import { cookies } from "next/headers";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = sanitizeRelativeRedirectPath(searchParams.get("next"), "/dashboard");
  const baseUrl = resolveSafePublicOrigin(request);

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      let signedSessionCookie: string | null = null;
      let gscResult: string | null = null;
      let pendingSealed: string | null = null;
      try {
        const synced = await getCurrentUser();
        const providerToken = data?.session?.provider_token;
        const cStore = await cookies();
        pendingSealed = cStore.get(GSC_PENDING_COOKIE)?.value ?? null;
        const pendingPlain = pendingSealed && synced ? await decryptSecret(pendingSealed) : null;
        const pending = synced
          ? parseGscPendingState(pendingPlain, { userId: synced.id, now: Date.now() })
          : null;

        if (synced && pending) {
          // A Google link must never overwrite the GitHub token; its provider_token is for Google.
          const access = await resolveProjectAccess(pending.projectId, synced);
          const link = await completeSearchConsoleLink({
            client,
            projectId: pending.projectId,
            userId: synced.id,
            canWrite: Boolean(access?.canWrite),
            providerToken,
            providerRefreshToken: data?.session?.provider_refresh_token,
            encrypt: encryptSecret,
          });
          gscResult = link.ok ? "connected" : link.reason === "missing_scope" ? "missing-scope" : "error";
        } else if (
          synced &&
          providerToken &&
          !pendingSealed &&
          data?.session?.user?.app_metadata?.provider === "github"
        ) {
          const encryptedToken = await encryptSecret(providerToken);
          await db
            .update(users)
            .set({
              githubAccessToken: encryptedToken,
              updatedAt: new Date().toISOString(),
            })
            .where(eq(users.id, synced.id));
        }
        if (synced) {
          const sbFp = await computeSupabaseCookieFingerprint(cStore.getAll());
          signedSessionCookie = await createSignedSessionCacheToken(
            synced,
            sbFp,
            SESSION_CACHE_TTL_SECONDS
          );
        }
      } catch (e) {
        console.error("User sync error in callback:", e);
      }
      const separator = next.includes("?") ? "&" : "?";
      const target = gscResult ? `${baseUrl}${next}${separator}gsc=${gscResult}` : `${baseUrl}${next}`;
      const res = NextResponse.redirect(target);
      if (pendingSealed) res.cookies.delete(GSC_PENDING_COOKIE);
      if (signedSessionCookie) {
        res.cookies.set(SESSION_CACHE_COOKIE, signedSessionCookie, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: SESSION_CACHE_TTL_SECONDS,
        });
      }
      return res;
    }
  }

  // Return the user to an error page with instructions
  return NextResponse.redirect(`${baseUrl}/?error=auth-failed`);
}
