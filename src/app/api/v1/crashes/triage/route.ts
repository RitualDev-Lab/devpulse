import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, lte, or } from "drizzle-orm";
import { db } from "@/db";
import {
  errorEvents,
  pageviews,
  projectDependencyNodes,
  projectReleases,
} from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import {
  buildCrashTriageDetail,
  type CrashTriageDetail,
} from "@/lib/crashes/triage-correlator";

export const dynamic = "force-dynamic";

function buildDemoTriage(errorId: string): CrashTriageDetail {
  return {
    errorId,
    businessImpact: {
      impactScore: 840,
      estimatedLostRevenueCents: 68400,
      category: "revenue_critical",
      funnelStep: "checkout_payment",
      funnelStepLabel: "Checkout & Payment",
      summaryLabel: "84 users • est. $684 revenue at risk (Checkout & Payment, assumes $29/mo ARPU)",
    },
    funnelStepLabel: "Checkout & Payment",
    suspectCommit: {
      commitSha: "9f3c1a2e7b44",
      version: "v2.4.1",
      author: "divyanshujethi",
      message: "feat(checkout): bump lodash template helper & hydration bundle",
      source: "github_release",
      releasedAt: new Date(Date.now() - 86_400_000).toISOString(),
      matchConfidence: "exact_commit",
    },
    suspectDependencies: [
      {
        ecosystem: "npm",
        packageName: "lodash",
        version: "4.17.20",
        riskScore: 45,
        advisoryCount: 1,
        matchedFrame: "at template (/app/node_modules/lodash/template.js:142:11)",
      },
    ],
    sessionTrail: [
      {
        timestamp: new Date(Date.now() - 95_000).toISOString(),
        category: "pageview",
        label: "pageview on /pricing",
        path: "/pricing",
        detail: "referrer: google",
      },
      {
        timestamp: new Date(Date.now() - 45_000).toISOString(),
        category: "pageview",
        label: "checkout on /checkout",
        path: "/checkout",
        detail: null,
      },
      {
        timestamp: new Date(Date.now() - 12_000).toISOString(),
        category: "breadcrumb",
        label: "Clicked 'Complete Purchase ($29/mo)'",
        detail: "ui.click",
      },
      {
        timestamp: new Date().toISOString(),
        category: "crash",
        label: "TemplateRenderError: Cannot read properties of undefined (reading 'template')",
        path: "/checkout",
        detail: null,
      },
    ],
    githubIssueNumber: null,
    githubIssueUrl: null,
  };
}

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    const errorId = req.nextUrl.searchParams.get("errorId")?.trim() || "";
    const isDemo = req.nextUrl.searchParams.get("demo") === "1";

    if (isDemo && (!projectId || isPublicDemoProject(projectId))) {
      return NextResponse.json(buildDemoTriage(errorId || "err_demo_1"));
    }

    if (!projectId || !errorId) {
      return NextResponse.json({ error: "Missing projectId or errorId" }, { status: 400 });
    }

    if (!isPublicDemoProject(projectId)) {
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [errRow] = await db
      .select()
      .from(errorEvents)
      .where(and(eq(errorEvents.id, errorId), eq(errorEvents.projectId, projectId)))
      .limit(1);

    if (!errRow) {
      if (isPublicDemoProject(projectId)) {
        return NextResponse.json(buildDemoTriage(errorId));
      }
      return NextResponse.json({ error: "Crash event not found" }, { status: 404 });
    }

    const [releases, depNodes, pvRows] = await Promise.all([
      db
        .select({
          version: projectReleases.version,
          commitSha: projectReleases.commitSha,
          commitAuthor: projectReleases.commitAuthor,
          commitMessage: projectReleases.commitMessage,
          source: projectReleases.source,
          releasedAt: projectReleases.releasedAt,
        })
        .from(projectReleases)
        .where(eq(projectReleases.projectId, projectId))
        .orderBy(desc(projectReleases.releasedAt))
        .limit(20),
      db
        .select({
          ecosystem: projectDependencyNodes.ecosystem,
          packageName: projectDependencyNodes.packageName,
          version: projectDependencyNodes.version,
          riskScore: projectDependencyNodes.riskScore,
          advisoryCount: projectDependencyNodes.advisoryCount,
        })
        .from(projectDependencyNodes)
        .where(eq(projectDependencyNodes.projectId, projectId))
        .limit(400)
        .catch(() => []),
      db
        .select({
          path: pageviews.path,
          eventName: pageviews.eventName,
          referrer: pageviews.referrer,
          traceId: pageviews.traceId,
          createdAt: pageviews.createdAt,
        })
        .from(pageviews)
        .where(
          errRow.traceId
            ? and(
                eq(pageviews.projectId, projectId),
                or(
                  eq(pageviews.traceId, errRow.traceId),
                  lte(pageviews.createdAt, errRow.createdAt)
                )
              )
            : and(eq(pageviews.projectId, projectId), lte(pageviews.createdAt, errRow.createdAt))
        )
        .orderBy(desc(pageviews.createdAt))
        .limit(12),
    ]);

    const detail = buildCrashTriageDetail({
      event: errRow,
      releases,
      dependencyNodes: depNodes,
      precedingPageviews: pvRows,
    });

    return NextResponse.json(detail);
  } catch (err) {
    console.error("GET /api/v1/crashes/triage error:", err);
    return NextResponse.json({ error: "Failed to build crash triage detail" }, { status: 500 });
  }
}
