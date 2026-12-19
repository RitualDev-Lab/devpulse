import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectConnectors } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectGitConfig } from "@/lib/integrations/git-provider";
import { scanGitProviderManifests } from "@/lib/scanner/manifest-scanner";
import { decryptSecret } from "@/lib/security/crypto";
import { isPublicDemoProject, rejectDemoMutation } from "@/lib/security/demo-project";
import {
  enrichAndPersistDependencyGraph,
  readProjectDependencyGraph,
  type ProjectDependencyGraphReport,
} from "@/lib/security/dependency-graph";
import { loadProjectRuntimeTaint } from "@/lib/security/runtime-taint";
import { getUserGitHubAccessToken } from "@/lib/security/github-ownership";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { recordAuditEvent } from "@/lib/security/audit";

export const dynamic = "force-dynamic";

const DEMO_DEPENDENCY_GRAPH: ProjectDependencyGraphReport = {
  projectId: "demo",
  totalNodes: 6,
  directCount: 3,
  transitiveCount: 3,
  vulnerableNodes: 1,
  totalVulnerabilities: 1,
  spdxApprovedCount: 5,
  avgRiskScore: 14,
  maxRiskScore: 45,
  byEcosystem: { npm: 3, pypi: 2, go: 1 },
  lockfiles: ["package-lock.json", "poetry.lock", "go.sum"],
  nodes: [
    {
      id: "demo_dep_1",
      ecosystem: "npm",
      packageName: "lodash",
      version: "4.17.20",
      relation: "transitive",
      edgeKind: "indirect",
      parentPackage: "express",
      sourceFile: "package-lock.json",
      license: "MIT",
      spdxCompliant: true,
      advisoryCount: 1,
      severityCounts: { CRITICAL: 0, HIGH: 1, MEDIUM: 0, LOW: 0 },
      riskScore: 45,
      grade: "C",
      scorecardOverall: 7.4,
      sourceRepo: "github.com/lodash/lodash",
      vulnerabilities: [
        {
          id: "GHSA-35jh-r3h4-6jhm",
          packageName: "lodash",
          ecosystem: "npm",
          version: "4.17.20",
          severity: "HIGH",
          summary: "Command injection in lodash template function prior to 4.17.21.",
          fixedVersion: "4.17.21",
          referenceUrl: "https://osv.dev/vulnerability/GHSA-35jh-r3h4-6jhm",
        },
      ],
      watchdogFindings: [],
      lastScannedAt: new Date().toISOString(),
    },
    {
      id: "demo_dep_2",
      ecosystem: "npm",
      packageName: "next",
      version: "16.1.0",
      relation: "direct",
      edgeKind: "prod",
      parentPackage: null,
      sourceFile: "package-lock.json",
      license: "MIT",
      spdxCompliant: true,
      advisoryCount: 0,
      severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
      riskScore: 0,
      grade: "A",
      scorecardOverall: 8.6,
      sourceRepo: "github.com/vercel/next.js",
      vulnerabilities: [],
      watchdogFindings: [],
      lastScannedAt: new Date().toISOString(),
    },
    {
      id: "demo_dep_3",
      ecosystem: "npm",
      packageName: "zod",
      version: "3.24.2",
      relation: "direct",
      edgeKind: "prod",
      parentPackage: null,
      sourceFile: "package-lock.json",
      license: "MIT",
      spdxCompliant: true,
      advisoryCount: 0,
      severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
      riskScore: 0,
      grade: "A",
      scorecardOverall: 8.2,
      sourceRepo: "github.com/colinhacks/zod",
      vulnerabilities: [],
      watchdogFindings: [],
      lastScannedAt: new Date().toISOString(),
    },
    {
      id: "demo_dep_4",
      ecosystem: "pypi",
      packageName: "fastapi",
      version: "0.115.6",
      relation: "direct",
      edgeKind: "prod",
      parentPackage: null,
      sourceFile: "poetry.lock",
      license: "MIT",
      spdxCompliant: true,
      advisoryCount: 0,
      severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
      riskScore: 0,
      grade: "A",
      scorecardOverall: 8.3,
      sourceRepo: "github.com/fastapi/fastapi",
      vulnerabilities: [],
      watchdogFindings: [],
      lastScannedAt: new Date().toISOString(),
    },
    {
      id: "demo_dep_5",
      ecosystem: "pypi",
      packageName: "starlette",
      version: "0.41.3",
      relation: "transitive",
      edgeKind: "indirect",
      parentPackage: "fastapi",
      sourceFile: "poetry.lock",
      license: "BSD-3-Clause",
      spdxCompliant: true,
      advisoryCount: 0,
      severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
      riskScore: 0,
      grade: "A",
      scorecardOverall: 7.8,
      sourceRepo: "github.com/encode/starlette",
      vulnerabilities: [],
      watchdogFindings: [],
      lastScannedAt: new Date().toISOString(),
    },
    {
      id: "demo_dep_6",
      ecosystem: "go",
      packageName: "golang.org/x/net",
      version: "v0.33.0",
      relation: "transitive",
      edgeKind: "indirect",
      parentPackage: "github.com/gin-gonic/gin",
      sourceFile: "go.sum",
      license: "BSD-3-Clause",
      spdxCompliant: true,
      advisoryCount: 0,
      severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
      riskScore: 15,
      grade: "B",
      scorecardOverall: 6.9,
      sourceRepo: "github.com/golang/net",
      vulnerabilities: [],
      watchdogFindings: [],
      lastScannedAt: new Date().toISOString(),
    },
  ],
  edges: [
    { fromPackage: "__root__", toPackage: "next", toVersion: "16.1.0", ecosystem: "npm", edgeKind: "direct" },
    { fromPackage: "__root__", toPackage: "zod", toVersion: "3.24.2", ecosystem: "npm", edgeKind: "direct" },
    { fromPackage: "express", toPackage: "lodash", toVersion: "4.17.20", ecosystem: "npm", edgeKind: "transitive" },
    { fromPackage: "__root__", toPackage: "fastapi", toVersion: "0.115.6", ecosystem: "pypi", edgeKind: "direct" },
    { fromPackage: "fastapi", toPackage: "starlette", toVersion: "0.41.3", ecosystem: "pypi", edgeKind: "transitive" },
    { fromPackage: "github.com/gin-gonic/gin", toPackage: "golang.org/x/net", toVersion: "v0.33.0", ecosystem: "go", edgeKind: "transitive" },
  ],
};

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
    const isDemo = req.nextUrl.searchParams.get("demo") === "1";

    if (isDemo && (!projectId || isPublicDemoProject(projectId))) {
      return NextResponse.json({
        ...DEMO_DEPENDENCY_GRAPH,
        projectId: projectId || "demo",
        nodes: DEMO_DEPENDENCY_GRAPH.nodes.map((n) =>
          n.packageName === "lodash"
            ? {
                ...n,
                runtimeTaint: {
                  status: "ACTIVE_IN_PROD" as const,
                  activeInProd: true,
                  crashCount: 14,
                  unresolvedCrashCount: 3,
                  lastSeenAt: new Date().toISOString(),
                  sampleErrorName: "TemplateRenderError",
                  matchedFrame: "at template (node_modules/lodash/template.js:142:11)",
                },
              }
            : {
                ...n,
                runtimeTaint: {
                  status: "UNREACHABLE_OR_IDLE" as const,
                  activeInProd: false,
                  crashCount: 0,
                  unresolvedCrashCount: 0,
                  lastSeenAt: null,
                  sampleErrorName: null,
                  matchedFrame: null,
                },
              }
        ),
      });
    }

    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    if (!isPublicDemoProject(projectId)) {
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const report = await readProjectDependencyGraph(projectId);
    const taintMap = await loadProjectRuntimeTaint(
      projectId,
      report.nodes.map((n) => ({ ecosystem: n.ecosystem, packageName: n.packageName }))
    ).catch(() => new Map());

    return NextResponse.json({
      ...report,
      nodes: report.nodes.map((n) => ({
        ...n,
        runtimeTaint: taintMap.get(`${n.ecosystem}:${n.packageName}`) || {
          status: "UNREACHABLE_OR_IDLE",
          activeInProd: false,
          crashCount: 0,
          unresolvedCrashCount: 0,
          lastSeenAt: null,
          sampleErrorName: null,
          matchedFrame: null,
        },
      })),
    });
  } catch (err) {
    console.error("GET /api/v1/security/dependencies error:", err);
    return NextResponse.json({ error: "Failed to load dependency graph" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }
    if (isPublicDemoProject(projectId)) {
      const rejected = rejectDemoMutation(projectId);
      if (rejected) return rejected;
    }

    const access = await resolveProjectAccess(projectId, user);
    if (!access || !access.canWrite) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const proj = access.project;
    const gitConnectors = await db
      .select({
        category: projectConnectors.category,
        provider: projectConnectors.provider,
        identifier: projectConnectors.identifier,
        targetUrl: projectConnectors.targetUrl,
        credentialsEncrypted: projectConnectors.credentialsEncrypted,
      })
      .from(projectConnectors)
      .where(and(eq(projectConnectors.projectId, proj.id), eq(projectConnectors.category, "git")));

    const oauthToken = await getUserGitHubAccessToken(user.id);
    const projectPat = proj.githubTokenEncrypted
      ? await decryptSecret(proj.githubTokenEncrypted).catch(() => null)
      : null;

    const gitConnCreds = gitConnectors[0]?.credentialsEncrypted
      ? await decryptSecret(gitConnectors[0].credentialsEncrypted).catch(() => null)
      : null;

    const gitCfg = resolveProjectGitConfig({
      githubRepo: proj.githubRepo,
      githubToken: projectPat || oauthToken || null,
      connectors: gitConnectors,
      gitConnectorToken: gitConnCreds,
    });

    if (!gitCfg) {
      return NextResponse.json(
        { error: "Connect a GitHub, GitLab, Bitbucket, or Gitea repository first to scan lockfiles." },
        { status: 400 }
      );
    }

    const scanned = await scanGitProviderManifests(gitCfg);
    if (!scanned.dependencyGraph || scanned.dependencyGraph.dependencies.length === 0) {
      return NextResponse.json({
        success: true,
        lockfilesFound: [],
        report: await readProjectDependencyGraph(proj.id),
        message: "No supported lockfiles (package-lock.json, pnpm-lock.yaml, yarn.lock, poetry.lock, uv.lock, requirements.txt, go.sum) found in repository root.",
      });
    }

    const report = await enrichAndPersistDependencyGraph({
      projectId: proj.id,
      dependencies: scanned.dependencyGraph.dependencies,
      edges: scanned.dependencyGraph.edges,
    });

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: proj.organizationId,
      workspaceId: proj.workspaceId,
      projectId: proj.id,
      action: "security.lockfiles_rescanned",
      resourceType: "dependency_graph",
      resourceId: proj.id,
      headers: req.headers,
      metadata: {
        lockfiles: report.lockfiles,
        totalNodes: report.totalNodes,
        directCount: report.directCount,
        transitiveCount: report.transitiveCount,
        totalVulnerabilities: report.totalVulnerabilities,
      },
    });

    return NextResponse.json({
      success: true,
      lockfilesFound: scanned.dependencyGraph.lockfilesFound,
      report,
    });
  } catch (err) {
    console.error("POST /api/v1/security/dependencies error:", err);
    return NextResponse.json({ error: "Failed to rescan lockfiles" }, { status: 500 });
  }
}
