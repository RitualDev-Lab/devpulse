/**
 * OpenFGA Relationship-Based Access Control (ReBAC) Model & Air-Gapped IAM Helper
 * Supports both local tuple evaluation and live OpenFGA HTTP `/stores/{store_id}/check`
 * behind the `DEVPULSE_OPENFGA_ENABLED=true` feature flag.
 */

export type FgaRelation =
  | "owner"
  | "admin"
  | "maintainer"
  | "viewer"
  | "can_read"
  | "can_write"
  | "can_read_secrets";

export interface FgaTuple {
  user: string; // e.g. "user:alice"
  relation: FgaRelation;
  object: string; // e.g. "project:proj_123"
}

export interface OpenFgaClientConfig {
  enabled: boolean;
  apiUrl?: string;
  storeId?: string;
  apiToken?: string;
  authorizationModelId?: string;
}

const ROLE_CAPABILITIES: Record<"owner" | "admin" | "maintainer" | "viewer", Set<FgaRelation>> = {
  owner: new Set([
    "owner",
    "admin",
    "maintainer",
    "viewer",
    "can_read",
    "can_write",
    "can_read_secrets",
  ]),
  admin: new Set(["admin", "maintainer", "viewer", "can_read", "can_write", "can_read_secrets"]),
  maintainer: new Set(["maintainer", "viewer", "can_read", "can_write"]),
  viewer: new Set(["viewer", "can_read"]),
};

export function resolveOpenFgaConfig(
  env: Record<string, string | undefined> = process.env,
): OpenFgaClientConfig {
  return {
    enabled: env.DEVPULSE_OPENFGA_ENABLED === "true",
    apiUrl: env.OPENFGA_API_URL?.trim().replace(/\/+$/, "") || undefined,
    storeId: env.OPENFGA_STORE_ID?.trim() || undefined,
    apiToken: env.OPENFGA_API_TOKEN?.trim() || undefined,
    authorizationModelId: env.OPENFGA_MODEL_ID?.trim() || undefined,
  };
}

export function evaluateRebacPermission(input: {
  tuples: FgaTuple[];
  userId: string;
  object: string;
  requiredRelation: FgaRelation;
  parentOrgObject?: string | null;
}): boolean {
  const userKey = input.userId.startsWith("user:") ? input.userId : `user:${input.userId}`;
  const matchingObjects = new Set([input.object]);
  if (input.parentOrgObject) matchingObjects.add(input.parentOrgObject);

  for (const t of input.tuples) {
    if (t.user !== userKey || !matchingObjects.has(t.object)) continue;
    if (t.relation === input.requiredRelation) return true;
    if (t.relation in ROLE_CAPABILITIES) {
      const caps = ROLE_CAPABILITIES[t.relation as keyof typeof ROLE_CAPABILITIES];
      if (caps.has(input.requiredRelation)) return true;
    }
  }
  return false;
}

export async function checkOpenFgaPermission(input: {
  userId: string;
  object: string;
  requiredRelation: FgaRelation;
  parentOrgObject?: string | null;
  fallbackTuples?: FgaTuple[];
  config?: OpenFgaClientConfig;
  fetchFn?: typeof fetch;
}): Promise<boolean> {
  const cfg = input.config ?? resolveOpenFgaConfig();
  if (!cfg.enabled) {
    return input.fallbackTuples
      ? evaluateRebacPermission({
          tuples: input.fallbackTuples,
          userId: input.userId,
          object: input.object,
          requiredRelation: input.requiredRelation,
          parentOrgObject: input.parentOrgObject,
        })
      : false;
  }

  if (!cfg.apiUrl || !cfg.storeId) {
    throw new Error("OpenFGA is enabled but OPENFGA_API_URL or OPENFGA_STORE_ID is missing");
  }

  const userKey = input.userId.startsWith("user:") ? input.userId : `user:${input.userId}`;
  const fetchImpl = input.fetchFn ?? fetch;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(cfg.apiToken ? { Authorization: `Bearer ${cfg.apiToken}` } : {}),
  };

  const contextualTuples = input.parentOrgObject
    ? {
        tuple_keys: [
          {
            user: input.parentOrgObject,
            relation: "org",
            object: input.object,
          },
        ],
      }
    : undefined;

  const res = await fetchImpl(`${cfg.apiUrl}/stores/${encodeURIComponent(cfg.storeId)}/check`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      tuple_key: {
        user: userKey,
        relation: input.requiredRelation,
        object: input.object,
      },
      ...(cfg.authorizationModelId ? { authorization_model_id: cfg.authorizationModelId } : {}),
      ...(contextualTuples ? { contextual_tuples: contextualTuples } : {}),
    }),
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    // Fail closed if OpenFGA returns an error
    return false;
  }
  const body = (await res.json()) as { allowed?: boolean };
  return body.allowed === true;
}
