import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, lte, or } from "drizzle-orm";
import { db } from "@/db";
import {
  errorEvents,
  featureFlags,
  pageviews,
  projectDependencyNodes,
  projectReleases,
  projects,
} from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { verifyScopedTelemetryApiKey } from "@/lib/security/api-keys";
import { decryptSecret } from "@/lib/security/crypto";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { resolveSymbolicatedStackForCrash } from "@/lib/deployments/correlation";
import {
  buildCrashTriageDetail,
  type CrashTriageDetail,
} from "@/lib/crashes/triage-correlator";

export const dynamic = "force-dynamic";

export interface EnrichedCrashTriagePayload extends CrashTriageDetail {
  errorName: string;
  message: string;
  runtime: string;
  version: string | null;
  routePath: string | null;
  symbolicatedStack: string;
  activeFeatureFlags: Array<{
    key: string;
    isEnabled: boolean;
    rolloutPercent: number;
    status: string;
    rollbackReason: string | null;
  }>;
  commitDiff: {
    commitSha: string;
    url: string;
    files: Array<{ filename: string; status: string; additions: number; deletions: number; patch?: string }>;
  } | null;
  aiPromptHint: string;
}

function buildDemoTriage(errorId: string): EnrichedCrashTriagePayload {
  const base: CrashTriageDetail = {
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

  return {
    ...base,
    errorName: "TemplateRenderError",
    message: "Cannot read properties of undefined (reading 'template')",
    runtime: "browser",
    version: "v2.4.1",
    routePath: "/checkout",
    symbolicatedStack:
      "TemplateRenderError: Cannot read properties of undefined (reading 'template')\n    at renderCheckout (src/app/checkout/page.tsx:84:19)\n    at template (node_modules/lodash/template.js:142:11)",
    activeFeatureFlags: [
      {
        key: "fast-checkout-hydration",
        isEnabled: false,
        rolloutPercent: 0,
        status: "rolled_back",
        rollbackReason: "Auto-paused after crash spike > 5%",
      },
    ],
    commitDiff: {
      commitSha: "9f3c1a2e7b44",
      url: "https://github.com/RitualDev-Lab/devpulse/commit/9f3c1a2e7b44",
      files: [
        {
          filename: "src/app/checkout/page.tsx",
          status: "modified",
          additions: 14,
          deletions: 4,
          patch: "@@ -80,4 +80,14 @@\n- const tpl = templateSafe(order);\n+ const tpl = lodash.template(order.meta.summary);",
        },
      ],
    },
    aiPromptHint:
      "Fix null dereference on order.meta.summary introduced in commit 9f3c1a2e7b44 and add a regression test for /checkout.",
  };
}

async function fetchGithubCommitDiff(params: {
  githubRepo?: string | null;
  githubTokenEncrypted?: string | null;
  commitSha?: string | null;
}): Promise<EnrichedCrashTriagePayload["commitDiff"]> {
  if (!params.githubRepo || !params.commitSha) return null;
  const repoMatch = /^([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)$/.exec(
    params.githubRepo.replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").trim(),
  );
  if (!repoMatch) return null;
  const shaClean = params.commitSha.replace(/[^0-9a-fA-F]/g, "");
  if (shaClean.length < 7) return null;

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "DevPulse-MCP-Triage",
  };
  if (params.githubTokenEncrypted) {
    try {
      const tok = await decryptSecret(params.githubTokenEncrypted);
      if (tok) headers.Authorization = `Bearer ${tok}`;
    } catch {
      // proceed unauthenticated for public repos
    }
  }

  try {
    const res = await fetch(
      `https://api.github.com/repos/${repoMatch[1]}/commits/${shaClean}`,
      { headers, signal: AbortSignal.timeout(4000) },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      html_url?: string;
      files?: Array<{
        filename?: string;
        status?: string;
        additions?: number;
        deletions?: number;
        patch?: string;
      }>;
    };
    return {
      commitSha: shaClean,
      url: json.html_url || `https://github.com/${repoMatch[1]}/commit/${shaClean}`,
      files: (json.files || []).slice(0, 8).map((f) => ({
        filename: String(f.filename || ""),
        status: String(f.status || "modified"),
        additions: Number(f.additions || 0),
        deletions: Number(f.deletions || 0),
        ...(typeof f.patch === "string" ? { patch: f.patch.slice(0, 1200) } : {}),
      })),
    };
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const apiKey = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
    let projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    const rawErrorId = req.nextUrl.searchParams.get("errorId")?.trim() || req.nextUrl.searchParams.get("crashId")?.trim() || "";
    const includeDiff = req.nextUrl.searchParams.get("includeDiff") === "1";
    const isDemo = req.nextUrl.searchParams.get("demo") === "1";

    if (isDemo && (!projectId || isPublicDemoProject(projectId))) {
      return NextResponse.json(buildDemoTriage(rawErrorId || "err_demo_1"));
    }

    let projectOwnerUserId = "";
    let projectGithubRepo: string | null = null;
    let projectGithubTokenEnc: string | null = null;

    if (apiKey) {
      const scoped = await verifyScopedTelemetryApiKey(apiKey, "read");
      if (!scoped.ok) {
        return NextResponse.json({ error: scoped.reason, code: scoped.code }, { status: scoped.status });
      }
      projectId = scoped.project.id;
      projectOwnerUserId = scoped.project.userId;
      const [projMeta] = await db
        .select({
          githubRepo: projects.githubRepo,
          githubTokenEncrypted: projects.githubTokenEncrypted,
        })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      projectGithubRepo = projMeta?.githubRepo ?? null;
      projectGithubTokenEnc = projMeta?.githubTokenEncrypted ?? null;
    } else {
      if (!projectId) {
        return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
      }
      if (!isPublicDemoProject(projectId)) {
        const user = await getCurrentUser();
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const access = await resolveProjectAccess(projectId, user);
        if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        projectOwnerUserId = access.project.userId;
        projectGithubRepo = access.project.githubRepo;
        projectGithubTokenEnc = access.project.githubTokenEncrypted;
      }
    }

    // Pick explicit crashId or auto-select top unresolved regression
    const [errRow] = rawErrorId && rawErrorId !== "top"
      ? await db
          .select()
          .from(errorEvents)
          .where(and(eq(errorEvents.id, rawErrorId), eq(errorEvents.projectId, projectId)))
          .limit(1)
      : await db
          .select()
          .from(errorEvents)
          .where(and(eq(errorEvents.projectId, projectId), eq(errorEvents.status, "unresolved")))
          .orderBy(
            desc(errorEvents.isRegression),
            desc(errorEvents.estimatedLostRevenueCents),
            desc(errorEvents.createdAt),
          )
          .limit(1);

    if (!errRow) {
      if (isPublicDemoProject(projectId)) {
        return NextResponse.json(buildDemoTriage(rawErrorId || "err_demo_1"));
      }
      return NextResponse.json({ error: "No matching crash event found for triage" }, { status: 404 });
    }

    const [releases, depNodes, pvRows, flagRows, sym] = await Promise.all([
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
                  lte(pageviews.createdAt, errRow.createdAt),
                ),
              )
            : and(eq(pageviews.projectId, projectId), lte(pageviews.createdAt, errRow.createdAt)),
        )
        .orderBy(desc(pageviews.createdAt))
        .limit(12),
      db
        .select({
          key: featureFlags.key,
          isEnabled: featureFlags.isEnabled,
          rolloutPercent: featureFlags.rolloutPercent,
          status: featureFlags.status,
          rollbackReason: featureFlags.rollbackReason,
        })
        .from(featureFlags)
        .where(eq(featureFlags.projectId, projectId))
        .limit(30)
        .catch(() => []),
      projectOwnerUserId
        ? resolveSymbolicatedStackForCrash({
            projectId,
            projectUserId: projectOwnerUserId,
            version: errRow.version,
            stackTrace: errRow.stackTrace,
            r2ObjectKey: errRow.r2ObjectKey,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const detail = buildCrashTriageDetail({
      event: errRow,
      releases,
      dependencyNodes: depNodes,
      precedingPageviews: pvRows,
    });

    const commitDiff = includeDiff
      ? await fetchGithubCommitDiff({
          githubRepo: projectGithubRepo,
          githubTokenEncrypted: projectGithubTokenEnc,
          commitSha: detail.suspectCommit?.commitSha ?? errRow.commitSha,
        })
      : null;

    const payload: EnrichedCrashTriagePayload = {
      ...detail,
      errorName: errRow.errorName,
      message: errRow.message,
      runtime: errRow.runtime,
      version: errRow.version,
      routePath: errRow.routePath,
      symbolicatedStack: sym?.decodedTrace || errRow.stackTrace || "",
      activeFeatureFlags: flagRows,
      commitDiff,
      aiPromptHint: `Fix ${errRow.errorName} (${errRow.message}) on ${errRow.routePath || "runtime"}${detail.suspectCommit?.commitSha ? ` linked to commit ${detail.suspectCommit.commitSha}` : ""} and add a regression test.`,
    };

    return NextResponse.json(payload);
  } catch (err) {
    console.error("GET /api/v1/crashes/triage error:", err);
    return NextResponse.json({ error: "Failed to build crash triage detail" }, { status: 500 });
  }
}
