import crypto from "node:crypto";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { ensureProjectsColumns } from "@/db/ensure-projects-columns";
import {
  dashboardWidgets,
  orgPolicies,
  organizations,
  projectConnectors,
  projects,
  users,
} from "@/db/schema";
import { buildEcosystemWidgets } from "@/lib/dashboard/ecosystem-widgets";
import { getPresetModuleSet, normalizeStackPreset } from "@/lib/dashboard/presets";
import { parseEnabledModulesJson } from "@/lib/dashboard/project-modules";
import { refreshProjectSnapshots } from "@/lib/dashboard/snapshots";
import { buildDefaultLayout } from "@/lib/layout/grid-engine";
import { scanGitHubRepository } from "@/lib/scanner/github-scanner";
import { ensurePrimaryKeyHashRecorded } from "@/lib/security/api-keys";
import { recordAuditEvent } from "@/lib/security/audit";
import { decryptSecret } from "@/lib/security/crypto";
import type { ModuleId } from "@/lib/modules/types";

export interface OrgAutoImportResult {
  imported: boolean;
  projectId: string;
  slug: string;
  githubRepo: string;
  reason?: string;
}

export interface OrgAutoSyncSummary {
  orgsChecked: number;
  projectsImported: number;
  importedRepos: string[];
  errors: string[];
}

function buildOrgHeaders(token: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.v3+json",
    "User-Agent": "DevPulse-HQ/1.0",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET) {
    const basic = Buffer.from(
      `${process.env.GITHUB_CLIENT_ID}:${process.env.GITHUB_CLIENT_SECRET}`
    ).toString("base64");
    headers.Authorization = `Basic ${basic}`;
  }
  return headers;
}

async function generateUniqueSlug(baseName: string): Promise<string> {
  const base =
    baseName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "project";
  let slug = base;
  let counter = 1;
  while (true) {
    const existing = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.slug, slug))
      .limit(1);
    if (existing.length === 0) return slug;
    slug = `${base}-${counter++}`;
  }
}

export async function importRepoUnderOrgPolicy(opts: {
  organizationId: string;
  ownerUserId: string;
  ownerUsername: string;
  githubRepo: string;
  accessToken?: string | null;
  approvedPreset: string;
  approvedModules: readonly ModuleId[];
  mcpAllowedTools: string[] | null;
}): Promise<OrgAutoImportResult> {
  await ensureProjectsColumns();
  const normalizedRepo = opts.githubRepo.trim().toLowerCase();

  const [existing] = await db
    .select({ id: projects.id, slug: projects.slug, githubRepo: projects.githubRepo })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, opts.organizationId),
        sql`lower(${projects.githubRepo}) = ${normalizedRepo}`
      )
    )
    .limit(1);

  if (existing) {
    return {
      imported: false,
      projectId: existing.id,
      slug: existing.slug,
      githubRepo: existing.githubRepo || opts.githubRepo,
      reason: "already_exists",
    };
  }

  const stackPreset = normalizeStackPreset(opts.approvedPreset);
  const scanned = await scanGitHubRepository(opts.githubRepo, opts.accessToken || undefined);
  const slug = await generateUniqueSlug(scanned.name);

  const projectId = `prj_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const telemetryApiKey = `dp_live_${crypto.randomBytes(12).toString("hex")}`;
  const publicWriteKey = `dp_pub_${crypto.randomBytes(12).toString("hex")}`;

  await db.insert(projects).values({
    id: projectId,
    userId: opts.ownerUserId,
    organizationId: opts.organizationId,
    name: scanned.name,
    slug,
    description: scanned.description || `Auto-synced from organization ${opts.githubRepo}`,
    githubRepo: scanned.githubRepo,
    npmPackage: scanned.detectedEcosystems.npmPackage || null,
    pypiPackage: scanned.detectedEcosystems.pypiPackage || null,
    rustCrate: scanned.detectedEcosystems.rustCrate || null,
    goModule: scanned.detectedEcosystems.goModule || null,
    dockerImage: scanned.detectedEcosystems.dockerImage || null,
    vscodeExtension: scanned.detectedEcosystems.vscodeExtension || null,
    mcpServerName: scanned.detectedEcosystems.mcpServerName || null,
    stackPreset,
    enabledModulesJson: JSON.stringify(opts.approvedModules),
    mcpAllowedToolsJson: opts.mcpAllowedTools ? JSON.stringify(opts.mcpAllowedTools) : null,
    telemetryApiKey,
    publicWriteKey,
    isPublic: false,
    theme: "dark",
  });

  await ensurePrimaryKeyHashRecorded({
    projectId,
    rawKey: telemetryApiKey,
    userId: opts.ownerUserId,
    name: "Primary SDK Key",
  });

  const initialDefs = buildEcosystemWidgets(
    {
      githubRepo: scanned.githubRepo,
      npmPackage: scanned.detectedEcosystems.npmPackage,
      pypiPackage: scanned.detectedEcosystems.pypiPackage,
      rustCrate: scanned.detectedEcosystems.rustCrate,
      goModule: scanned.detectedEcosystems.goModule,
      dockerImage: scanned.detectedEcosystems.dockerImage,
      vscodeExtension: scanned.detectedEcosystems.vscodeExtension,
      mcpServerName: scanned.detectedEcosystems.mcpServerName,
    },
    stackPreset
  );
  const layoutItems = buildDefaultLayout(initialDefs);
  if (layoutItems.length > 0) {
    await db
      .insert(dashboardWidgets)
      .values(
        layoutItems.map((w) => ({
          id: `w_${projectId}_${w.id}`.slice(0, 128),
          projectId,
          widgetType: w.id,
          title: w.title,
          positionX: w.x,
          positionY: w.y,
          width: w.w,
          height: w.h,
          isVisible: w.isVisible,
        }))
      )
      .catch(() => {});
  }

  if (scanned.detectedConnectors && scanned.detectedConnectors.length > 0) {
    const nowIso = new Date().toISOString();
    await db
      .insert(projectConnectors)
      .values(
        scanned.detectedConnectors.slice(0, 12).map((conn) => ({
          id: `con_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          projectId,
          category: "package" as const,
          provider: conn.provider,
          label: conn.label,
          targetUrl: conn.url,
          identifier: conn.identifier,
          lastSyncedAt: nowIso,
        }))
      )
      .catch(() => {});
  }

  await recordAuditEvent({
    userId: opts.ownerUserId,
    actorUsername: opts.ownerUsername,
    organizationId: opts.organizationId,
    projectId,
    action: "project.org_auto_imported",
    resourceType: "project",
    resourceId: projectId,
    metadata: { githubRepo: scanned.githubRepo, slug, preset: stackPreset },
  });

  const [created] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (created) {
    await refreshProjectSnapshots(created, { userIdForOAuth: opts.ownerUserId }).catch(() => null);
  }

  return {
    imported: true,
    projectId,
    slug,
    githubRepo: scanned.githubRepo,
  };
}

function parsePolicyModules(rawPreset: string, rawModulesJson: string | null): readonly ModuleId[] {
  const preset = normalizeStackPreset(rawPreset);
  return parseEnabledModulesJson(rawModulesJson) || getPresetModuleSet(preset);
}

function parseMcpTools(rawJson: string | null): string[] | null {
  if (!rawJson) return null;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : null;
  } catch {
    return null;
  }
}

export async function syncAutoSyncGithubOrgs(opts?: {
  limitPerOrg?: number;
  fetchImpl?: typeof fetch;
}): Promise<OrgAutoSyncSummary> {
  await ensurePhase4Schema();
  const limitPerOrg = Math.min(25, Math.max(1, opts?.limitPerOrg ?? 5));
  const fetcher = opts?.fetchImpl || fetch;

  const activePolicies = await db
    .select({
      organizationId: orgPolicies.organizationId,
      approvedPreset: orgPolicies.approvedPreset,
      approvedModulesJson: orgPolicies.approvedModulesJson,
      mcpAllowedToolsJson: orgPolicies.mcpAllowedToolsJson,
      githubOrgLogin: orgPolicies.githubOrgLogin,
      ownerUserId: organizations.ownerUserId,
      ownerUsername: users.githubUsername,
      ownerTokenEnc: users.githubAccessToken,
    })
    .from(orgPolicies)
    .innerJoin(organizations, eq(orgPolicies.organizationId, organizations.id))
    .innerJoin(users, eq(organizations.ownerUserId, users.id))
    .where(and(eq(orgPolicies.autoSyncGithubOrg, true), isNotNull(orgPolicies.githubOrgLogin)));

  const summary: OrgAutoSyncSummary = {
    orgsChecked: activePolicies.length,
    projectsImported: 0,
    importedRepos: [],
    errors: [],
  };

  for (const policy of activePolicies) {
    const orgLogin = (policy.githubOrgLogin || "").trim().replace(/^@/, "");
    if (!orgLogin) continue;

    try {
      const token = await decryptSecret(policy.ownerTokenEnc).catch(() => null);
      const res = await fetcher(
        `https://api.github.com/orgs/${encodeURIComponent(orgLogin)}/repos?sort=updated&per_page=30`,
        { headers: buildOrgHeaders(token), cache: "no-store" }
      );
      if (!res.ok) {
        summary.errors.push(`${orgLogin}: GitHub HTTP ${res.status}`);
        continue;
      }
      const repos = (await res.json()) as Array<{ full_name?: string; archived?: boolean }>;
      if (!Array.isArray(repos)) continue;

      const existingRows = await db
        .select({ githubRepo: projects.githubRepo })
        .from(projects)
        .where(eq(projects.organizationId, policy.organizationId));
      const existingSet = new Set(
        existingRows.map((r) => (r.githubRepo || "").toLowerCase()).filter(Boolean)
      );

      let importedForOrg = 0;
      for (const repo of repos) {
        if (importedForOrg >= limitPerOrg) break;
        if (!repo?.full_name || repo.archived) continue;
        if (existingSet.has(repo.full_name.toLowerCase())) continue;

        const resImport = await importRepoUnderOrgPolicy({
          organizationId: policy.organizationId,
          ownerUserId: policy.ownerUserId,
          ownerUsername: policy.ownerUsername,
          githubRepo: repo.full_name,
          accessToken: token,
          approvedPreset: policy.approvedPreset,
          approvedModules: parsePolicyModules(policy.approvedPreset, policy.approvedModulesJson),
          mcpAllowedTools: parseMcpTools(policy.mcpAllowedToolsJson),
        });
        if (resImport.imported) {
          importedForOrg += 1;
          summary.projectsImported += 1;
          summary.importedRepos.push(resImport.githubRepo);
          existingSet.add(resImport.githubRepo.toLowerCase());
        }
      }
    } catch (err) {
      summary.errors.push(`${orgLogin}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return summary;
}

export async function handleGitHubOrgRepoWebhook(payload: {
  action?: string;
  repository?: { full_name?: string; archived?: boolean; owner?: { login?: string } };
  organization?: { login?: string };
}): Promise<OrgAutoImportResult | null> {
  const repoFullName = payload.repository?.full_name?.trim();
  const orgLogin = (payload.organization?.login || payload.repository?.owner?.login || "")
    .trim()
    .toLowerCase();
  if (!repoFullName || !orgLogin || payload.repository?.archived) return null;

  await ensurePhase4Schema();
  const [policy] = await db
    .select({
      organizationId: orgPolicies.organizationId,
      approvedPreset: orgPolicies.approvedPreset,
      approvedModulesJson: orgPolicies.approvedModulesJson,
      mcpAllowedToolsJson: orgPolicies.mcpAllowedToolsJson,
      ownerUserId: organizations.ownerUserId,
      ownerUsername: users.githubUsername,
      ownerTokenEnc: users.githubAccessToken,
    })
    .from(orgPolicies)
    .innerJoin(organizations, eq(orgPolicies.organizationId, organizations.id))
    .innerJoin(users, eq(organizations.ownerUserId, users.id))
    .where(
      and(
        eq(orgPolicies.autoSyncGithubOrg, true),
        sql`lower(${orgPolicies.githubOrgLogin}) = ${orgLogin}`
      )
    )
    .limit(1);

  if (!policy) return null;

  const token = await decryptSecret(policy.ownerTokenEnc).catch(() => null);
  return await importRepoUnderOrgPolicy({
    organizationId: policy.organizationId,
    ownerUserId: policy.ownerUserId,
    ownerUsername: policy.ownerUsername,
    githubRepo: repoFullName,
    accessToken: token,
    approvedPreset: policy.approvedPreset,
    approvedModules: parsePolicyModules(policy.approvedPreset, policy.approvedModulesJson),
    mcpAllowedTools: parseMcpTools(policy.mcpAllowedToolsJson),
  });
}
