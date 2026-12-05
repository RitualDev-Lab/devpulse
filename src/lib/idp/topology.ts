import { computeDoraScorecard, type DoraDeploymentSample, type DoraScorecard } from "@/lib/analytics/dora";

export interface CatalogInfoEntity {
  kind: string;
  name: string;
  description: string | null;
  owner: string | null;
  lifecycle: string | null;
  system: string | null;
  type: string | null;
  annotations: Record<string, string>;
  dependsOn: string[];
  providesApis: string[];
}

export interface CodeownerRule {
  pattern: string;
  owners: string[];
}

export interface DefenseEngineTelemetry {
  id: string;
  name: string;
  status: string;
  blocked24h: number;
  ruleVersion: string;
}

export interface ServiceTopologyNode {
  id: string;
  label: string;
  kind: "service" | "dependency" | "api" | "defense_engine";
  owner?: string | null;
  lifecycle?: string | null;
}

export interface ServiceTopologyEdge {
  from: string;
  to: string;
  relation: "dependsOn" | "providesApi" | "protectedBy";
}

export interface ServiceTopologySnapshot {
  service: CatalogInfoEntity;
  codeowners: CodeownerRule[];
  nodes: ServiceTopologyNode[];
  edges: ServiceTopologyEdge[];
  dora: DoraScorecard;
  defense: {
    engines: DefenseEngineTelemetry[];
    totalBlocked24h: number;
  };
}

/**
 * Parses a Backstage / CNCF `catalog-info.yaml` descriptor into structured topology metadata.
 */
export function parseCatalogInfoYaml(rawYaml: string): CatalogInfoEntity {
  const entity: CatalogInfoEntity = {
    kind: "Component",
    name: "unknown-service",
    description: null,
    owner: null,
    lifecycle: null,
    system: null,
    type: null,
    annotations: {},
    dependsOn: [],
    providesApis: [],
  };

  let section: "root" | "metadata" | "annotations" | "spec" = "root";
  let activeListKey: "dependsOn" | "providesApis" | null = null;

  for (const rawLine of rawYaml.split(/\r?\n/)) {
    const clean = rawLine.replace(/\s+#.*$/, "");
    if (!clean.trim() || clean.trim() === "---") continue;

    const indent = clean.search(/\S/);
    const trimmed = clean.trim();

    if (indent === 0) {
      activeListKey = null;
      if (trimmed === "metadata:") {
        section = "metadata";
        continue;
      }
      if (trimmed === "spec:") {
        section = "spec";
        continue;
      }
      section = "root";
    }

    if (activeListKey && trimmed.startsWith("- ")) {
      const val = trimmed.slice(2).trim().replace(/^['"]|['"]$/g, "");
      if (val) entity[activeListKey].push(val);
      continue;
    }

    const kv = trimmed.match(/^([a-zA-Z0-9_.\-\/]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const [, key, rawVal] = kv;
    const val = rawVal.trim().replace(/^['"]|['"]$/g, "");

    if (section === "root" && key === "kind" && val) {
      entity.kind = val;
      continue;
    }

    if (section === "metadata") {
      if (key === "annotations" && !val) {
        section = "annotations";
        continue;
      }
      if (key === "name" && val) entity.name = val;
      if (key === "description" && val) entity.description = val;
      continue;
    }

    if (section === "annotations") {
      if (indent <= 2) {
        section = "metadata";
        if (key === "name" && val) entity.name = val;
      } else if (val) {
        entity.annotations[key] = val;
      }
      continue;
    }

    if (section === "spec") {
      if (key === "dependsOn") {
        activeListKey = "dependsOn";
        if (val.startsWith("[") && val.endsWith("]")) {
          entity.dependsOn.push(
            ...val
              .slice(1, -1)
              .split(",")
              .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
              .filter(Boolean)
          );
          activeListKey = null;
        }
        continue;
      }
      if (key === "providesApis") {
        activeListKey = "providesApis";
        if (val.startsWith("[") && val.endsWith("]")) {
          entity.providesApis.push(
            ...val
              .slice(1, -1)
              .split(",")
              .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
              .filter(Boolean)
          );
          activeListKey = null;
        }
        continue;
      }
      activeListKey = null;
      if (key === "owner" && val) entity.owner = val;
      if (key === "lifecycle" && val) entity.lifecycle = val;
      if (key === "system" && val) entity.system = val;
      if (key === "type" && val) entity.type = val;
    }
  }

  return entity;
}

/**
 * Parses GitHub/GitLab `CODEOWNERS` rules into path-to-owner mappings.
 */
export function parseCodeowners(rawText: string): CodeownerRule[] {
  const rules: CodeownerRule[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    const [pattern, ...owners] = parts;
    rules.push({ pattern, owners });
  }
  return rules;
}

export function buildServiceTopologySnapshot(params: {
  projectName: string;
  projectSlug: string;
  githubRepo?: string | null;
  catalogYaml?: string | null;
  codeownersText?: string | null;
  deployments: DoraDeploymentSample[];
  defenseEngines: DefenseEngineTelemetry[];
}): ServiceTopologySnapshot {
  const service: CatalogInfoEntity = params.catalogYaml?.trim()
    ? parseCatalogInfoYaml(params.catalogYaml)
    : {
        kind: "Component",
        name: params.projectSlug || params.projectName,
        description: `${params.projectName} monitored by DevPulse IDP & Defense`,
        owner: params.githubRepo ? `@${params.githubRepo.split("/")[0]}/platform` : "@platform-team",
        lifecycle: "production",
        system: "devpulse-cloud",
        type: "service",
        annotations: params.githubRepo ? { "github.com/project-slug": params.githubRepo } : {},
        dependsOn: ["component:default/turso-edge-db", "resource:default/cloudflare-r2"],
        providesApis: [`api:default/${params.projectSlug || "service"}-v1`],
      };

  const codeowners: CodeownerRule[] = params.codeownersText?.trim()
    ? parseCodeowners(params.codeownersText)
    : [
        { pattern: "*", owners: [service.owner || "@platform-team"] },
        { pattern: "/src/app/api/v1/**", owners: ["@security-reviewers", "@api-owners"] },
      ];

  const rootId = `service:${service.name}`;
  const nodes: ServiceTopologyNode[] = [
    {
      id: rootId,
      label: service.name,
      kind: "service",
      owner: service.owner,
      lifecycle: service.lifecycle,
    },
  ];
  const edges: ServiceTopologyEdge[] = [];

  for (const dep of service.dependsOn) {
    nodes.push({ id: `dep:${dep}`, label: dep, kind: "dependency" });
    edges.push({ from: rootId, to: `dep:${dep}`, relation: "dependsOn" });
  }
  for (const api of service.providesApis) {
    nodes.push({ id: `api:${api}`, label: api, kind: "api" });
    edges.push({ from: rootId, to: `api:${api}`, relation: "providesApi" });
  }
  for (const eng of params.defenseEngines) {
    nodes.push({ id: `def:${eng.id}`, label: eng.name, kind: "defense_engine" });
    edges.push({ from: rootId, to: `def:${eng.id}`, relation: "protectedBy" });
  }

  const dora = computeDoraScorecard({ deployments: params.deployments });
  const totalBlocked24h = params.defenseEngines.reduce((sum, e) => sum + Math.max(0, e.blocked24h || 0), 0);

  return {
    service,
    codeowners,
    nodes,
    edges,
    dora,
    defense: {
      engines: params.defenseEngines,
      totalBlocked24h,
    },
  };
}
