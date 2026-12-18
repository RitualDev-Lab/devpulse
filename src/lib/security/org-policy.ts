import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { orgPolicies, projects } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getPresetModuleSet, normalizeStackPreset, type StackPresetId } from "@/lib/dashboard/presets";
import {
  normalizeEnabledModulesSelection,
  parseEnabledModulesJson,
} from "@/lib/dashboard/project-modules";
import { sanitizeMcpAllowedToolsInput } from "@/lib/integrations/mcp-policy";
import type { ModuleId } from "@/lib/modules/types";

export interface OrgPolicyJson {
  $schema: string;
  version: 1;
  organizationId: string;
  enforcePiiScrubbing: boolean;
  approvedPreset: StackPresetId;
  approvedModules: ModuleId[];
  mcpAllowedTools: string[] | null;
  autoSyncGithubOrg: boolean;
  githubOrgLogin: string | null;
  updatedAt: string;
}

export const ORG_POLICY_SCHEMA_URI =
  "https://devpulse.ritualdev.in/schemas/org-policy.v1.json";

export function buildDefaultOrgPolicy(organizationId: string): OrgPolicyJson {
  return {
    $schema: ORG_POLICY_SCHEMA_URI,
    version: 1,
    organizationId,
    enforcePiiScrubbing: true,
    approvedPreset: "saas",
    approvedModules: [...getPresetModuleSet("saas")],
    mcpAllowedTools: null,
    autoSyncGithubOrg: false,
    githubOrgLogin: null,
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeOrgPolicyInput(
  organizationId: string,
  input: Record<string, unknown>
): { ok: true; policy: OrgPolicyJson } | { ok: false; error: string } {
  const enforcePiiScrubbing = input.enforcePiiScrubbing !== false;
  const approvedPreset = normalizeStackPreset(
    typeof input.approvedPreset === "string" ? input.approvedPreset : "saas"
  );

  const rawModules = Array.isArray(input.approvedModules)
    ? input.approvedModules.filter((m): m is string => typeof m === "string")
    : [...getPresetModuleSet(approvedPreset)];
  const approvedModules = normalizeEnabledModulesSelection(rawModules);

  let mcpAllowedTools: string[] | null = null;
  if (input.mcpAllowedTools !== undefined && input.mcpAllowedTools !== null) {
    const clean = sanitizeMcpAllowedToolsInput(input.mcpAllowedTools, { allowCustom: true });
    if (clean === "invalid") {
      return {
        ok: false,
        error: "mcpAllowedTools must be null or a list of valid MCP tool names.",
      };
    }
    mcpAllowedTools = clean;
  }

  const autoSyncGithubOrg = input.autoSyncGithubOrg === true;
  const githubOrgLogin =
    typeof input.githubOrgLogin === "string" && input.githubOrgLogin.trim()
      ? input.githubOrgLogin.trim().replace(/^@/, "").slice(0, 64)
      : null;

  return {
    ok: true,
    policy: {
      $schema: ORG_POLICY_SCHEMA_URI,
      version: 1,
      organizationId,
      enforcePiiScrubbing,
      approvedPreset,
      approvedModules,
      mcpAllowedTools,
      autoSyncGithubOrg,
      githubOrgLogin,
      updatedAt: new Date().toISOString(),
    },
  };
}

export async function resolveOrgPolicyForOrganization(
  organizationId: string
): Promise<OrgPolicyJson> {
  await ensurePhase4Schema();
  const [row] = await db
    .select()
    .from(orgPolicies)
    .where(eq(orgPolicies.organizationId, organizationId))
    .limit(1);

  if (!row) {
    return buildDefaultOrgPolicy(organizationId);
  }

  let mcpAllowedTools: string[] | null = null;
  if (row.mcpAllowedToolsJson) {
    try {
      const parsed: unknown = JSON.parse(row.mcpAllowedToolsJson);
      if (Array.isArray(parsed)) {
        mcpAllowedTools = parsed.filter((t): t is string => typeof t === "string");
      }
    } catch {
      mcpAllowedTools = null;
    }
  }

  const preset = normalizeStackPreset(row.approvedPreset);
  const modules =
    parseEnabledModulesJson(row.approvedModulesJson) || [...getPresetModuleSet(preset)];

  return {
    $schema: ORG_POLICY_SCHEMA_URI,
    version: 1,
    organizationId: row.organizationId,
    enforcePiiScrubbing: Boolean(row.enforcePiiScrubbing),
    approvedPreset: preset,
    approvedModules: modules,
    mcpAllowedTools,
    autoSyncGithubOrg: Boolean(row.autoSyncGithubOrg),
    githubOrgLogin: row.githubOrgLogin || null,
    updatedAt: row.updatedAt,
  };
}

export async function applyOrgPolicyToOrgProjects(
  organizationId: string,
  policy: OrgPolicyJson
): Promise<number> {
  const orgProjects = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.organizationId, organizationId));

  if (orgProjects.length === 0) return 0;

  await db
    .update(projects)
    .set({
      stackPreset: policy.approvedPreset,
      enabledModulesJson: JSON.stringify(policy.approvedModules),
      mcpAllowedToolsJson: policy.mcpAllowedTools
        ? JSON.stringify(policy.mcpAllowedTools)
        : null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(projects.organizationId, organizationId));

  return orgProjects.length;
}

/**
 * Ingest-time PII scrubbing policy: defaults true unless an org explicitly disables it.
 */
export async function resolveOrgPiiEnforcement(
  organizationId: string | null | undefined
): Promise<boolean> {
  if (!organizationId) return true;
  try {
    await ensurePhase4Schema();
    const [row] = await db
      .select({ enforcePiiScrubbing: orgPolicies.enforcePiiScrubbing })
      .from(orgPolicies)
      .where(eq(orgPolicies.organizationId, organizationId))
      .limit(1);
    return row ? Boolean(row.enforcePiiScrubbing) : true;
  } catch {
    return true;
  }
}

/**
 * Read-time PII lock: true only when an organization has explicitly locked `enforcePiiScrubbing = true`
 * in `org_policies`, preventing `pii:unmask` from exposing raw emails/tokens.
 */
export async function isOrgPiiLocked(
  organizationId: string | null | undefined
): Promise<boolean> {
  if (!organizationId) return false;
  try {
    await ensurePhase4Schema();
    const [row] = await db
      .select({ enforcePiiScrubbing: orgPolicies.enforcePiiScrubbing })
      .from(orgPolicies)
      .where(eq(orgPolicies.organizationId, organizationId))
      .limit(1);
    return Boolean(row?.enforcePiiScrubbing);
  } catch {
    return false;
  }
}
