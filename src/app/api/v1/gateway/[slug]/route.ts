import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { pageviews, projects } from "@/db/schema";
import { eq } from "drizzle-orm";
import { buildVisitorId } from "@/lib/analytics/visitor";
import { buildFallbackDemoProject, DEMO_PROJECT_ID, DEMO_PROJECT_SLUG, isPublicDemoProject } from "@/lib/security/demo-project";
import { resolveSafeGatewayTargetUrl } from "@/lib/security/gateway-target";
import { buildRateLimitHeaders, checkPublicRouteRateLimit } from "@/lib/security/rate-limit";
import {
  corsJsonResponse,
  corsPreflightResponse,
  withCorsHeaders,
} from "@/lib/security/cors";

export const dynamic = "force-dynamic";

const MAX_SLUG_LENGTH = 100;
const MAX_TARGET_LENGTH = 64;

export async function OPTIONS() {
  return corsPreflightResponse("GET, OPTIONS");
}

/**
 * Scarf-style Zero-PII Package & Release Adoption Gateway
 * Records aggregate anonymized visitor hash, OS/platform, and package target without storing raw IPs.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  if (slug.length > MAX_SLUG_LENGTH) {
    return corsJsonResponse({ error: "Project gateway slug not found" }, 404);
  }

  const rl = await checkPublicRouteRateLimit(req.headers, {
    scope: "gateway",
    limit: 60,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return corsJsonResponse(
      { error: "Gateway rate limit exceeded" },
      429,
      buildRateLimitHeaders(rl)
    );
  }

  const target = (req.nextUrl.searchParams.get("target") || "github").trim();
  if (target.length > MAX_TARGET_LENGTH) {
    return corsJsonResponse({ error: `target must be at most ${MAX_TARGET_LENGTH} characters` }, 400);
  }
  const version = (req.nextUrl.searchParams.get("ver") || "latest").slice(0, 48);
  const format = (req.nextUrl.searchParams.get("format") || "redirect").toLowerCase();

  let project:
    | {
        id: string;
        slug: string;
        npmPackage: string | null;
        pypiPackage: string | null;
        rustCrate: string | null;
        goModule: string | null;
        dockerImage: string | null;
        githubRepo: string | null;
      }
    | undefined;
  let isFallbackDemo = false;

  try {
    const [row] = await db
      .select({
        id: projects.id,
        slug: projects.slug,
        npmPackage: projects.npmPackage,
        pypiPackage: projects.pypiPackage,
        rustCrate: projects.rustCrate,
        goModule: projects.goModule,
        dockerImage: projects.dockerImage,
        githubRepo: projects.githubRepo,
      })
      .from(projects)
      .where(eq(projects.slug, slug))
      .limit(1);
    project = row;
  } catch (err) {
    console.error("Gateway project lookup error:", err);
  }

  if (!project && (slug === DEMO_PROJECT_SLUG || slug === "demo") && isPublicDemoProject(DEMO_PROJECT_ID)) {
    const fallback = buildFallbackDemoProject();
    project = {
      id: fallback.id,
      slug: fallback.slug,
      npmPackage: fallback.npmPackage,
      pypiPackage: fallback.pypiPackage,
      rustCrate: fallback.rustCrate,
      goModule: fallback.goModule,
      dockerImage: fallback.dockerImage,
      githubRepo: fallback.githubRepo,
    };
    isFallbackDemo = true;
  }

  if (!project) {
    return corsJsonResponse({ error: "Project gateway slug not found" }, 404);
  }

  const destination = resolveSafeGatewayTargetUrl(project, target);
  const ua = req.headers.get("user-agent") || "unknown";
  const rawIp =
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "0.0.0.0";
  const country = req.headers.get("cf-ipcountry") || "XX";

  const anonVisitorId = await buildVisitorId({
    secret:
      process.env.ANALYTICS_HASH_SECRET ||
      process.env.VISITOR_HASH_SECRET ||
      process.env.SESSION_SECRET ||
      "",
    projectId: project.id,
    ip: rawIp,
    userAgent: ua,
    now: new Date(),
  });
  const os = /windows/i.test(ua)
    ? "Windows"
    : /mac os|darwin/i.test(ua)
    ? "macOS"
    : /linux/i.test(ua)
    ? "Linux"
    : "CLI/CI";

  // Non-blocking insert of strictly anonymized gateway adoption event (zero raw IP persisted)
  if (!isFallbackDemo) {
    try {
      await db.insert(pageviews).values({
        id: `gw_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
        projectId: project.id,
        path: `/gateway/${slug}/${target}@${version}`,
        referrer: "scarf-zero-pii-gateway",
        country: country.slice(0, 12),
        device: "cli",
        browser: "gateway",
        sourceType: "cli",
        eventName: "gateway_adoption",
        os,
        appVersion: version,
        visitorId: anonVisitorId,
      });
    } catch {
      // Redirect must remain available even if telemetry write hits quota
    }
  }

  if (format === "json") {
    return corsJsonResponse(
      {
        ok: true,
        slug,
        target,
        version,
        destination,
        piiStored: false,
        anonymizedVisitorPrefix: anonVisitorId ? `${anonVisitorId.slice(0, 8)}...` : null,
      },
      200,
      { "Cache-Control": "no-store" }
    );
  }

  return withCorsHeaders(
    NextResponse.redirect(destination, {
      status: 302,
      headers: {
        "Cache-Control": "no-store",
        "X-DevPulse-Zero-PII": "enforced",
      },
    })
  );
}
