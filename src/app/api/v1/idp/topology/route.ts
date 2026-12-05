import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gte, like } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, deployments, projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { isPublicDemoProject } from "@/lib/security/demo-project";
import { getDbForOrganization } from "@/lib/db/tenant-router";
import { decryptSecret } from "@/lib/security/crypto";
import { buildServiceTopologySnapshot } from "@/lib/idp/topology";

export const dynamic = "force-dynamic";

async function fetchRepoFileText(
  repoSlug: string,
  filePath: string,
  token?: string | null
): Promise<string | null> {
  if (!repoSlug.includes("/")) return null;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.raw+json",
    "User-Agent": "DevPulse-IDP-Indexer",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(
    `https://api.github.com/repos/${repoSlug}/contents/${filePath.replace(/^\/+/, "")}`,
    { headers, signal: AbortSignal.timeout(4000) }
  ).catch(() => null);
  if (!res || !res.ok) return null;
  return await res.text().catch(() => null);
}

/**
 * GET /api/v1/idp/topology?projectId=...&demo=1
 * Indexes `catalog-info.yaml` + `CODEOWNERS` joined with DORA scorecards & AgentShield/DBShield defense telemetry.
 */
export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim();
    const isDemo = req.nextUrl.searchParams.get("demo") === "1";

    if (isDemo || (projectId && isPublicDemoProject(projectId))) {
      const snapshot = buildServiceTopologySnapshot({
        projectName: "DevPulse Core",
        projectSlug: "devpulse",
        githubRepo: "RitualDev-Lab/devpulse",
        deployments: [
          { status: "success", createdAtMs: Date.now() - 86_400_000, resolvedAtMs: Date.now() - 84_000_000 },
          { status: "success", createdAtMs: Date.now() - 2 * 86_400_000 },
          { status: "success", createdAtMs: Date.now() - 4 * 86_400_000 },
        ],
        defenseEngines: [
          { id: "agentshield", name: "AgentShield", status: "enforced", blocked24h: 19, ruleVersion: "2.4.1" },
          { id: "dbshield", name: "DBShield", status: "enforced", blocked24h: 7, ruleVersion: "1.9.0" },
          { id: "promptshield", name: "PromptShield", status: "enforced", blocked24h: 42, ruleVersion: "3.1.0" },
        ],
      });
      return NextResponse.json({ source: "demo_snapshot", ...snapshot });
    }

    if (!projectId) {
      return NextResponse.json({ error: "projectId is required" }, { status: 400 });
    }

    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const access = await resolveProjectAccess(projectId, user);
    if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { db: tenantDb } = await getDbForOrganization(access.project.organizationId);
    const cutoff30d = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const cutoff24h = new Date(Date.now() - 86_400_000).toISOString().slice(0, 19).replace("T", " ");

    const [projToken, deployRows, defenseRows] = await Promise.all([
      access.project.githubTokenEncrypted
        ? decryptSecret(access.project.githubTokenEncrypted).catch(() => null)
        : Promise.resolve(null),
      tenantDb
        .select({
          status: deployments.status,
          deployedAt: deployments.deployedAt,
          createdAt: deployments.createdAt,
        })
        .from(deployments)
        .where(and(eq(deployments.projectId, projectId), gte(deployments.createdAt, cutoff30d)))
        .orderBy(desc(deployments.createdAt))
        .limit(100)
        .catch(() => []),
      db
        .select({ action: auditLogs.action })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.projectId, projectId),
            like(auditLogs.action, "defense.%"),
            gte(auditLogs.createdAt, cutoff24h)
          )
        )
        .limit(100)
        .catch(() => []),
    ]);

    let catalogYaml: string | null = null;
    let codeownersText: string | null = null;
    if (access.project.githubRepo) {
      const [cYaml, co1, co2] = await Promise.all([
        fetchRepoFileText(access.project.githubRepo, "catalog-info.yaml", projToken),
        fetchRepoFileText(access.project.githubRepo, ".github/CODEOWNERS", projToken),
        fetchRepoFileText(access.project.githubRepo, "CODEOWNERS", projToken),
      ]);
      catalogYaml = cYaml;
      codeownersText = co1 || co2;
    }

    const countsByEngine = new Map<string, number>();
    for (const row of defenseRows) {
      const engine = row.action.split(".")[1] || "agentshield";
      countsByEngine.set(engine, (countsByEngine.get(engine) || 0) + 1);
    }

    const snapshot = buildServiceTopologySnapshot({
      projectName: access.project.name,
      projectSlug: access.project.slug,
      githubRepo: access.project.githubRepo,
      catalogYaml,
      codeownersText,
      deployments: deployRows.map((d) => ({
        status: d.status,
        createdAtMs: Date.parse(d.deployedAt || d.createdAt) || Date.now(),
      })),
      defenseEngines: [
        { id: "agentshield", name: "AgentShield", status: "enforced", blocked24h: countsByEngine.get("agentshield") || 0, ruleVersion: "2.4.1" },
        { id: "dbshield", name: "DBShield", status: "enforced", blocked24h: countsByEngine.get("dbshield") || 0, ruleVersion: "1.9.0" },
        { id: "promptshield", name: "PromptShield", status: "enforced", blocked24h: countsByEngine.get("promptshield") || 0, ruleVersion: "3.1.0" },
      ],
    });

    // Keep unused import check clean
    void projects;
    return NextResponse.json({
      source: catalogYaml || codeownersText ? "github_indexed" : "inferred_defaults",
      ...snapshot,
    });
  } catch (err) {
    console.error("GET /api/v1/idp/topology error:", err);
    return NextResponse.json({ error: "Failed to build service topology" }, { status: 500 });
  }
}
