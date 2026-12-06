import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  ENDPOINT_OPERATION_OVERRIDES,
  GenericMutationRequestSchema,
  GenericSuccessResponseSchema,
  OPENAPI_COMPONENT_SCHEMAS,
  OPENAPI_SECURITY_SCHEMES,
  ScimGroupSchema,
  ScimUserSchema,
  zodToOpenApiSchema,
  type OperationContractOverride,
  type SecuritySchemeName,
} from "./schemas";

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
type HttpMethod = (typeof HTTP_METHODS)[number];

interface DiscoveredRoute {
  openApiPath: string;
  methods: HttpMethod[];
}

function walkRouteFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkRouteFiles(full, out);
    } else if (/^route\.(ts|tsx|js)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function extractExportedMethods(fileContent: string): HttpMethod[] {
  const found = new Set<HttpMethod>();
  for (const match of fileContent.matchAll(
    /export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g
  )) {
    found.add(match[1] as HttpMethod);
  }
  for (const reexport of fileContent.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of reexport[1].split(",")) {
      const sym = part.trim().split(/\s+as\s+/).pop()?.trim() as HttpMethod | undefined;
      if (sym && HTTP_METHODS.includes(sym)) {
        found.add(sym);
      }
    }
  }
  return HTTP_METHODS.filter((m) => found.has(m));
}

function discoverApiRoutes(apiRootDir: string): DiscoveredRoute[] {
  const files = walkRouteFiles(apiRootDir);
  const byPath = new Map<string, Set<HttpMethod>>();

  for (const filePath of files) {
    const relDir = path.relative(apiRootDir, path.dirname(filePath)).split(path.sep).join("/");
    const openApiPath = "/api" + (relDir ? "/" + relDir.replace(/\[([^\]]+)\]/g, "{$1}") : "");
    const methods = extractExportedMethods(fs.readFileSync(filePath, "utf8"));
    if (methods.length === 0) continue;

    if (!byPath.has(openApiPath)) {
      byPath.set(openApiPath, new Set());
    }
    for (const m of methods) {
      byPath.get(openApiPath)!.add(m);
    }
  }

  // Register explicit .svg badge route variants handled by dynamic badge route / edge rewrite
  byPath.set("/api/badge/{type}/{slug}.svg", new Set<HttpMethod>(["GET"]));
  byPath.set("/api/v1/badge/{type}/{slug}.svg", new Set<HttpMethod>(["GET"]));

  return [...byPath.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([openApiPath, methodSet]) => ({
      openApiPath,
      methods: HTTP_METHODS.filter((m) => methodSet.has(m)),
    }));
}

function inferTag(openApiPath: string): string {
  if (openApiPath.startsWith("/api/healthz") || openApiPath.startsWith("/api/readyz") || openApiPath.startsWith("/api/metrics") || openApiPath.startsWith("/api/cron/")) {
    return "System Health & Metrics";
  }
  if (openApiPath.startsWith("/api/badge/") || openApiPath.startsWith("/api/v1/badge/") || openApiPath.startsWith("/api/v1/gateway/") || openApiPath === "/api/v1/report" || openApiPath === "/api/og") {
    return "Public Badges & Gateway";
  }
  if (openApiPath.startsWith("/api/scim/") || openApiPath.startsWith("/api/auth/") || openApiPath.startsWith("/api/v1/admin/")) {
    return "Enterprise Admin & SCIM";
  }
  if (openApiPath.includes("/ingest/") || openApiPath.includes("/loki/") || openApiPath.includes("/sentry/") || openApiPath === "/api/v1/event" || openApiPath === "/api/v1/logs") {
    return "Telemetry Ingestion & Crashes";
  }
  if (openApiPath.includes("/crashes/")) {
    return "Telemetry Ingestion & Crashes";
  }
  if (openApiPath.includes("/explore") || openApiPath.includes("/analytics")) {
    return "Analytics & Explorer";
  }
  if (openApiPath.includes("/security/") || openApiPath.includes("/defense") || openApiPath.includes("/privacy/") || openApiPath.includes("/export") || openApiPath.includes("/domains")) {
    return "Security & Privacy";
  }
  if (openApiPath.includes("/flags") || openApiPath.includes("/releases") || openApiPath.includes("/slo") || openApiPath.includes("/sla") || openApiPath.includes("/deployments")) {
    return "Feature Flags & Releases";
  }
  if (openApiPath.includes("/mcp") || openApiPath.includes("/traces") || openApiPath.includes("/ai/")) {
    return "AI, MCP & Tracing";
  }
  if (openApiPath.includes("/monitors") || openApiPath.includes("/incidents") || openApiPath.includes("/ping/") || openApiPath.includes("/synthetics") || openApiPath.includes("/status/")) {
    return "Uptime, Synthetics & Incidents";
  }
  if (openApiPath.includes("/billing") || openApiPath.includes("/webhooks/")) {
    return "Billing & Webhooks";
  }
  if (openApiPath.includes("/projects") || openApiPath.includes("/storage/") || openApiPath.includes("/github/") || openApiPath.includes("/registries/")) {
    return "Projects & Storage";
  }
  return "General";
}

function inferSecurity(openApiPath: string, method: HttpMethod): Array<Partial<Record<SecuritySchemeName, string[]>>> {
  if (
    openApiPath === "/api/healthz" ||
    openApiPath === "/api/readyz" ||
    openApiPath === "/api/metrics" ||
    openApiPath === "/api/og" ||
    openApiPath.startsWith("/api/badge/") ||
    openApiPath.startsWith("/api/v1/badge/") ||
    openApiPath.startsWith("/api/v1/gateway/") ||
    openApiPath === "/api/auth/oidc" ||
    openApiPath === "/api/auth/saml" ||
    openApiPath === "/api/auth/saml/metadata" ||
    openApiPath.startsWith("/api/v1/ping/") ||
    openApiPath === "/api/v1/registries/search" ||
    openApiPath === "/api/v1/report" ||
    openApiPath === "/api/v1/status/subscribe"
  ) {
    return [];
  }
  if (openApiPath.startsWith("/api/scim/") || openApiPath.startsWith("/api/cron/") || openApiPath.startsWith("/api/v1/admin/")) {
    return [{ AdminApiKey: [] }, { SessionCookie: [] }];
  }
  if (
    openApiPath.startsWith("/api/v1/ingest/") ||
    openApiPath.startsWith("/api/v1/loki/") ||
    openApiPath.startsWith("/api/v1/sentry/") ||
    (method === "POST" && (openApiPath === "/api/v1/logs" || openApiPath === "/api/v1/telemetry/symbolicate" || openApiPath === "/api/v1/storage/presign" || openApiPath === "/api/v1/monitors/heartbeats"))
  ) {
    return [{ BearerWriteOnlyKey: [] }];
  }
  if (openApiPath.startsWith("/api/v1/webhooks/")) {
    return [{ BearerWriteOnlyKey: [] }, { AdminApiKey: [] }];
  }
  return [{ SessionCookie: [] }];
}

function inferDefaultBodySchema(openApiPath: string) {
  if (openApiPath.startsWith("/api/scim/v2/Users")) return ScimUserSchema;
  if (openApiPath.startsWith("/api/scim/v2/Groups")) return ScimGroupSchema;
  return GenericMutationRequestSchema;
}

function extractPathParamNames(openApiPath: string): string[] {
  return [...openApiPath.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
}

function buildOperationId(openApiPath: string, method: HttpMethod): string {
  const clean = openApiPath
    .replace(/^\/api\//, "")
    .replace(/\.svg$/, "_svg")
    .replace(/[{}]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `${method.toLowerCase()}_${clean || "root"}`;
}

function buildErrorResponses(statuses: Array<"400" | "401" | "403" | "404" | "409" | "413" | "429" | "502">) {
  const refMap: Record<string, { $ref: string }> = {
    "400": { $ref: "#/components/responses/BadRequest400" },
    "401": { $ref: "#/components/responses/Unauthorized401" },
    "403": { $ref: "#/components/responses/Forbidden403" },
    "404": { $ref: "#/components/responses/NotFound404" },
    "409": { $ref: "#/components/responses/Conflict409" },
    "413": { $ref: "#/components/responses/PayloadTooLarge413" },
    "429": { $ref: "#/components/responses/RateLimited429" },
    "502": { $ref: "#/components/responses/BadGateway502" },
  };
  const out: Record<string, unknown> = {};
  for (const s of statuses) {
    out[s] = refMap[s];
  }
  return out;
}

export function generateOpenApiDocument(repoRoot: string = process.cwd()) {
  const apiDir = path.join(repoRoot, "src/app/api");
  const discovered = discoverApiRoutes(apiDir);
  const paths: Record<string, Record<string, unknown>> = {};

  for (const { openApiPath, methods } of discovered) {
    const pathOverrides = ENDPOINT_OPERATION_OVERRIDES[openApiPath];
    const pathParams = extractPathParamNames(openApiPath);
    const pathItem: Record<string, unknown> = {};

    for (const method of methods) {
      const override: OperationContractOverride | undefined = pathOverrides?.[method];
      const security = override?.security ?? inferSecurity(openApiPath, method);
      const isPublic = security.length === 0;
      const defaultErrors: Array<"400" | "401" | "403" | "404" | "429"> = isPublic
        ? ["400", "404", "429"]
        : ["400", "401", "403", "404"];

      const parameters: Array<Record<string, unknown>> = [];
      for (const pName of pathParams) {
        parameters.push({
          name: pName,
          in: "path",
          required: true,
          schema: { type: "string", minLength: 1 },
          description: `Path parameter \`${pName}\``,
        });
      }
      if (override?.queryParams) {
        for (const qp of override.queryParams) {
          parameters.push({
            name: qp.name,
            in: "query",
            required: Boolean(qp.required),
            description: qp.description,
            schema: zodToOpenApiSchema(qp.schema),
          });
        }
      } else if (method === "GET" && openApiPath.startsWith("/api/v1/") && pathParams.length === 0) {
        parameters.push({
          name: "projectId",
          in: "query",
          required: false,
          description: "Target project ID (required for tenant-scoped workspace reads)",
          schema: { type: "string" },
        });
      }

      const needsBody = method === "POST" || method === "PUT" || method === "PATCH";
      const bodySchema = override?.requestBodySchema ?? (needsBody ? inferDefaultBodySchema(openApiPath) : undefined);

      const operation: Record<string, unknown> = {
        operationId: buildOperationId(openApiPath, method),
        summary: override?.summary ?? `${method} ${openApiPath}`,
        ...(override?.description ? { description: override.description } : {}),
        tags: override?.tags ?? [inferTag(openApiPath)],
        security,
        ...(parameters.length > 0 ? { parameters } : {}),
        ...(bodySchema
          ? {
              requestBody: {
                required: true,
                content: {
                  [override?.requestContentType || "application/json"]: {
                    schema: zodToOpenApiSchema(bodySchema),
                  },
                },
              },
            }
          : {}),
        responses: {
          [override?.successStatus || "200"]: {
            description: override?.successDescription || "Successful operation response",
            content: {
              [override?.successContentType || "application/json"]: {
                schema: zodToOpenApiSchema(override?.successSchema ?? GenericSuccessResponseSchema),
              },
            },
          },
          ...buildErrorResponses(override?.errorStatuses ?? defaultErrors),
        },
      };

      pathItem[method.toLowerCase()] = operation;
    }

    paths[openApiPath] = pathItem;
  }

  return {
    openapi: "3.1.0",
    jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema",
    info: {
      title: "DevPulse by RitualDev API",
      version: "1.0.0",
      description:
        "Complete OpenAPI 3.1.0 specification generated directly from Zod contracts and Next.js App Router handlers. Covers telemetry ingestion (Crash, OTLP, Loki, Sentry, Unified), NL-to-SQL explorer, Scarf Zero-PII gateway, Defense Suite, SLO release gates, SCIM v2 provisioning, and SVG badge routes.",
      contact: {
        name: "RitualDev-Lab",
        url: "https://ritualdev.in/trust/",
      },
    },
    servers: [
      {
        url: "https://devpulse.ritualdev.in",
        description: "Production Cloud Edge",
      },
    ],
    components: {
      securitySchemes: OPENAPI_SECURITY_SCHEMES,
      schemas: Object.fromEntries(
        Object.entries(OPENAPI_COMPONENT_SCHEMAS).map(([name, schema]) => [
          name,
          zodToOpenApiSchema(schema),
        ])
      ),
      responses: {
        BadRequest400: {
          description: "Malformed request payload or schema validation failure",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
        },
        Unauthorized401: {
          description: "Missing authentication session or telemetry API key",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
        },
        Forbidden403: {
          description:
            "Forbidden — insufficient RBAC role, Turnstile failure, or write-only ingestion key used on read/export/defense endpoint",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
        },
        NotFound404: {
          description: "Requested resource or project slug was not found",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
        },
        Conflict409: {
          description: "Current connection or resource state does not allow this operation",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
        },
        PayloadTooLarge413: {
          description: "Payload exceeds configured byte ceiling or storage quota",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
        },
        RateLimited429: {
          description: "Rate limit or project daily quota exceeded",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
        },
        BadGateway502: {
          description: "An upstream service could not fulfill the request",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
        },
      },
    },
    paths,
  };
}
