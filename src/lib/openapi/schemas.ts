import { z, type ZodType } from "zod";

export const ExploreRequestSchema = z
  .object({
    projectId: z.string().min(1).max(120).optional().default("demo"),
    prompt: z.string().max(500).optional(),
    sql: z.string().max(2000).optional(),
    template: z.enum(["retention_matrix", "behavioral_cohorts"]).optional(),
    isDemo: z.boolean().optional(),
  })
  .refine((d) => Boolean(d.prompt?.trim() || d.sql?.trim() || d.template), {
    message: "Provide a 'prompt', read-only 'sql', or 'template'",
  });

export const EventIngestRequestSchema = z.object({
  apiKey: z.string().min(8).max(200).optional(),
  errorName: z.string().min(1).max(255).optional(),
  message: z.string().max(4000).optional(),
  stackTrace: z.string().max(64000).optional(),
  runtime: z.string().max(50).optional(),
  environment: z.string().max(40).optional(),
  version: z.string().max(64).optional(),
  routePath: z.string().max(500).optional(),
  traceId: z.string().max(64).optional(),
  fingerprint: z.string().max(128).optional(),
  affectedUsersCount: z.number().int().min(1).max(1000000).optional(),
  isTest: z.boolean().optional(),
  breadcrumbs: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
  replayTimeline: z
    .array(
      z.object({
        t: z.union([z.number(), z.string()]),
        kind: z.string().max(40),
        label: z.string().max(300),
        detail: z.string().max(1000).optional(),
        offsetMs: z.number().optional(),
      })
    )
    .max(200)
    .optional(),
});

export const AnalyticsBeaconRequestSchema = z.object({
  projectSlug: z.string().min(1).max(120).optional(),
  projectId: z.string().min(1).max(120).optional(),
  path: z.string().max(1000).default("/"),
  referrer: z.string().max(1000).optional(),
  eventName: z.string().max(120).optional(),
  sourceType: z.enum(["web", "app", "desktop", "cli"]).optional(),
  sessionId: z.string().max(120).optional(),
  appVersion: z.string().max(48).optional(),
  os: z.string().max(40).optional(),
  traceId: z.string().max(64).optional(),
  utm: z
    .object({
      source: z.string().max(80).optional(),
      medium: z.string().max(80).optional(),
      campaign: z.string().max(120).optional(),
    })
    .optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

export const DefenseFindingRequestSchema = z.object({
  projectId: z.string().min(1).max(120).optional(),
  engine: z.enum(["agentshield", "dbshield", "skillprism", "promptshield", "web-sec-auditor"]),
  severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"]).optional(),
  ruleId: z.string().min(1).max(64).optional(),
  summary: z.string().min(1).max(300).optional(),
  blocked: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const OtlpTraceIngestRequestSchema = z.object({
  resourceSpans: z
    .array(
      z.object({
        resource: z.record(z.string(), z.unknown()).optional(),
        scopeSpans: z.array(z.record(z.string(), z.unknown())).optional(),
      })
    )
    .min(1)
    .max(200),
});

export const UnifiedIngestRequestSchema = z.union([
  z.object({
    source: z.enum(["agentshield", "dbshield", "poly"]),
    eventType: z.string().min(1).max(120),
    severity: z.enum(["critical", "high", "medium", "low", "info"]).optional(),
    action: z.string().min(1).max(120),
    actor: z.string().max(120).optional(),
    target: z.string().max(500).optional(),
    framework: z.string().max(80).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    timestamp: z.string().optional(),
  }),
  z.object({
    events: z.array(z.record(z.string(), z.unknown())).min(1).max(100),
  }),
]);

export const LokiPushRequestSchema = z.object({
  streams: z
    .array(
      z.object({
        stream: z.record(z.string(), z.string()),
        values: z.array(z.tuple([z.string(), z.string()])).min(1),
      })
    )
    .min(1),
});

export const BugReportRequestSchema = z.object({
  projectSlug: z.string().min(1).max(120),
  turnstileToken: z.string().min(1),
  errorName: z.string().max(255).optional(),
  message: z.string().min(1).max(2000),
  stackTrace: z.string().max(64000).optional(),
  runtime: z.string().max(50).optional(),
  attachmentKey: z.string().max(512).optional(),
});

export const McpActionRequestSchema = z.object({
  action: z.enum(["authorize", "complete", "configure"]),
  projectId: z.string().optional(),
  toolName: z.string().max(120).optional(),
  allowedTools: z.array(z.string()).optional(),
  outcome: z.enum(["allowed", "denied", "error"]).optional(),
  durationMs: z.number().min(0).max(600000).optional(),
  traceId: z.string().max(64).optional(),
  model: z.string().max(120).optional(),
  inputTokens: z.number().int().min(0).optional(),
  outputTokens: z.number().int().min(0).optional(),
  costMicroUsd: z.number().int().min(0).optional(),
  attributedRevenueUsd: z.number().min(0).optional(),
});

export const FeatureFlagCreateSchema = z.object({
  projectId: z.string().min(1),
  key: z.string().min(1).max(100),
  name: z.string().max(120).optional(),
  rolloutPercent: z.number().min(0).max(100).optional(),
  enabled: z.boolean().optional(),
  variants: z
    .array(z.object({ name: z.string(), weight: z.number().min(0).max(100) }))
    .optional(),
});

export const FlagExposureRequestSchema = z.object({
  flagKey: z.string().min(1).max(120),
  variant: z.string().max(80).default("control"),
  userId: z.string().max(200).optional(),
  converted: z.boolean().optional(),
});

export const ReleaseGateRequestSchema = z.object({
  projectId: z.string().optional(),
  release: z.string().max(80).optional(),
  minCrashFree: z.number().min(0).max(100).default(99.5),
  maxBurnRate: z.number().min(0.1).max(1000).default(14.4),
});

export const ApiKeyManageRequestSchema = z.object({
  projectId: z.string().min(1),
  action: z.enum(["generate", "rotate", "revoke"]),
  keyId: z.string().optional(),
  name: z.string().max(60).optional(),
  scope: z.enum(["ingest_only", "read_write", "defense_write", "admin"]).optional(),
});

export const TenantDbRequestSchema = z.object({
  organizationId: z.string().min(1),
  isolationMode: z.enum(["shared", "dedicated_turso", "postgres_rls"]).default("shared"),
  tursoDatabaseUrl: z.string().url().optional(),
  tursoAuthToken: z.string().min(1).optional(),
  tursoRegion: z.string().max(24).optional(),
});

export const ScimUserSchema = z.object({
  schemas: z.array(z.string()).optional(),
  userName: z.string().min(1),
  active: z.boolean().optional(),
  displayName: z.string().optional(),
  emails: z.array(z.object({ value: z.string().email(), primary: z.boolean().optional() })).optional(),
});

export const ScimGroupSchema = z.object({
  schemas: z.array(z.string()).optional(),
  displayName: z.string().min(1),
  members: z.array(z.object({ value: z.string(), display: z.string().optional() })).optional(),
});

export const ApiErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  capability: z.string().optional(),
  retryAfterSeconds: z.number().int().optional(),
});

export const HealthzResponseSchema = z.object({
  status: z.literal("healthy"),
  service: z.literal("devpulse"),
  requestId: z.string(),
  timestamp: z.string(),
});

export const ReadyzResponseSchema = z.object({
  status: z.enum(["ready", "not_ready"]),
  service: z.literal("devpulse"),
  requestId: z.string(),
  dependencies: z.object({
    database: z.boolean(),
    encryptionKeyConfigured: z.boolean(),
  }),
  error: z.string().optional(),
  timestamp: z.string(),
});

export const GenericMutationRequestSchema = z.object({
  projectId: z.string().optional(),
  organizationId: z.string().optional(),
}).passthrough();

export const GenericSuccessResponseSchema = z.object({
  ok: z.boolean().optional(),
  success: z.boolean().optional(),
}).passthrough();

export type JsonSchemaObject = Record<string, unknown>;

/** Converts any Zod v4 schema to an OpenAPI 3.1-compatible JSON Schema object (stripping top-level `$schema`). */
export function zodToOpenApiSchema(schema: ZodType): JsonSchemaObject {
  const jsonSchema = z.toJSONSchema(schema, { unrepresentable: "any" }) as Record<string, unknown>;
  const { $schema: _omitted, ...rest } = jsonSchema;
  void _omitted;
  return rest;
}

export const OPENAPI_SECURITY_SCHEMES = {
  BearerWriteOnlyKey: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "dp_live_<hex>",
    description:
      "Write-only project telemetry ingestion & evaluation Bearer key (`dp_live_*` or `x-devpulse-key`). Accepted by ingestion endpoints (`/api/v1/event`, `/api/v1/ingest/*`, `/api/v1/loki/*`, `/api/v1/sentry/*`, `/api/v1/flags/evaluate`) and explicitly rejected with HTTP 403 on read, export, NL-explorer, and Defense Suite endpoints.",
  },
  SessionCookie: {
    type: "apiKey",
    in: "cookie",
    name: "sb-access-token",
    description:
      "Authenticated workspace user session cookie (GitHub OAuth, Supabase Auth, SAML 2.0 SSO, or OIDC) protected by project/organization RBAC.",
  },
  ReadProjectKey: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "dp_rw_<hex> | dp_adm_<hex>",
    description:
      "Project-scoped read Bearer key. Requires `read_write` or `admin` scope; ingestion-only keys are rejected.",
  },
  AdminApiKey: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "dp_adm_<hex> | SCIM / Cron Secret",
    description:
      "Privileged administrative Bearer secret (SCIM v2 provisioning, Cron sync, Defense write `dp_def_*`, or Owner-scoped `dp_rw_*`/`dp_adm_*` token).",
  },
} as const;

export type SecuritySchemeName = keyof typeof OPENAPI_SECURITY_SCHEMES;

export interface OperationContractOverride {
  summary: string;
  description?: string;
  tags: string[];
  security: Array<Partial<Record<SecuritySchemeName, string[]>>>;
  queryParams?: Array<{
    name: string;
    required?: boolean;
    description: string;
    schema: ZodType;
  }>;
  requestBodySchema?: ZodType;
  requestContentType?: string;
  successStatus?: string;
  successDescription?: string;
  successContentType?: string;
  successSchema?: ZodType;
  errorStatuses?: Array<"400" | "401" | "403" | "404" | "409" | "413" | "429" | "502">;
}

export const OPENAPI_COMPONENT_SCHEMAS = {
  ApiError: ApiErrorSchema,
  ExploreRequest: ExploreRequestSchema,
  EventIngestRequest: EventIngestRequestSchema,
  AnalyticsBeaconRequest: AnalyticsBeaconRequestSchema,
  OtlpTraceIngestRequest: OtlpTraceIngestRequestSchema,
  LokiPushRequest: LokiPushRequestSchema,
  BugReportRequest: BugReportRequestSchema,
  DefenseFindingRequest: DefenseFindingRequestSchema,
  ReleaseGateRequest: ReleaseGateRequestSchema,
  ApiKeyManageRequest: ApiKeyManageRequestSchema,
  TenantDbRequest: TenantDbRequestSchema,
} as const;

export const ENDPOINT_OPERATION_OVERRIDES: Readonly<
  Record<string, Partial<Record<"GET" | "POST" | "PUT" | "PATCH" | "DELETE", OperationContractOverride>>>
> = {
  "/api/healthz": {
    GET: {
      summary: "Liveness probe",
      description: "Returns worker/node liveness state with W3C traceparent propagation.",
      tags: ["System Health & Metrics"],
      security: [],
      successSchema: HealthzResponseSchema,
      errorStatuses: ["429"],
    },
  },
  "/api/readyz": {
    GET: {
      summary: "Readiness probe (DB & KMS config check)",
      tags: ["System Health & Metrics"],
      security: [],
      successSchema: ReadyzResponseSchema,
      errorStatuses: ["429"],
    },
  },
  "/api/metrics": {
    GET: {
      summary: "Prometheus exposition telemetry scrape",
      tags: ["System Health & Metrics"],
      security: [],
      successContentType: "text/plain; version=0.0.4; charset=utf-8",
      successSchema: z.string(),
      errorStatuses: ["429"],
    },
  },
  "/api/badge/{type}/{slug}": {
    GET: {
      summary: "Dynamic project telemetry SVG badge",
      description:
        "Serves cached Shields-compatible SVG badges for downloads, stars, health, uptime, security, or MCP posture.",
      tags: ["Public Badges & Gateway"],
      security: [],
      successContentType: "image/svg+xml; charset=utf-8",
      successSchema: z.string(),
      errorStatuses: ["400", "404"],
    },
  },
  "/api/badge/{type}/{slug}.svg": {
    GET: {
      summary: "Dynamic project telemetry SVG badge (.svg suffix)",
      tags: ["Public Badges & Gateway"],
      security: [],
      successContentType: "image/svg+xml; charset=utf-8",
      successSchema: z.string(),
      errorStatuses: ["400", "404"],
    },
  },
  "/api/v1/badge/{type}/{slug}.svg": {
    GET: {
      summary: "Versioned v1 edge-cached SVG badge (.svg)",
      tags: ["Public Badges & Gateway"],
      security: [],
      successContentType: "image/svg+xml; charset=utf-8",
      successSchema: z.string(),
      errorStatuses: ["400", "404"],
    },
  },
  "/api/v1/projects/release-timeline": {
    GET: {
      summary: "Get release-level daily downloads and crash impact",
      description: "Authenticated project reader. Returns per-version registry snapshots, release-tagged daily crashes, lifetime session crash-free rate, and data caveats. Missing download days are unknown, not zero.",
      tags: ["Feature Flags & Releases"],
      security: [{ SessionCookie: [] }],
      queryParams: [
        { name: "projectId", required: true, description: "Project ID", schema: z.string().min(1) },
        { name: "version", required: true, description: "Recorded SDK release version", schema: z.string().min(1).max(64) },
        { name: "days", description: "Release window from 1 to 90 days", schema: z.number().int().min(1).max(90) },
      ],
      errorStatuses: ["400", "401", "403", "404", "429"],
    },
  },
  "/api/v1/projects/intelligence/anomalies": {
    GET: {
      summary: "Get cross-signal project anomaly indicators",
      description: "Compares yesterday's completed UTC-day error, pageview, package-download, and gross-revenue totals with a bounded 14–90-day baseline. Requires a workspace session or a project-scoped read-capable API key. Download signals are omitted when snapshot coverage is incomplete; revenue is separated by currency. Indicators are not forecasts.",
      tags: ["Projects & Storage"],
      security: [{ SessionCookie: [] }, { ReadProjectKey: [] }],
      queryParams: [
        { name: "projectId", description: "Project ID; required for session authentication and inferred from a project-scoped Bearer key", schema: z.string().min(1) },
        { name: "baselineDays", description: "Completed-day baseline from 14 to 90 days; defaults to 28", schema: z.number().int().min(14).max(90) },
      ],
      successSchema: z.object({
        projectId: z.string(),
        baselineDays: z.number().int(),
        currentDate: z.string(),
        generatedAt: z.string(),
        anomalies: z.array(z.object({
          key: z.string(),
          kind: z.enum(["errors", "traffic", "downloads", "revenue"]),
          label: z.string(),
          direction: z.enum(["increase", "decrease"]),
          currentDate: z.string(),
          currentValue: z.number(),
          baselineMean: z.number(),
          baselineStdDev: z.number(),
          zScore: z.number(),
          severity: z.enum(["warning", "critical"]),
        })),
        sources: z.object({ errors: z.boolean(), traffic: z.boolean(), downloads: z.boolean(), revenue: z.boolean() }),
        caveats: z.array(z.string()),
      }),
      errorStatuses: ["400", "401", "403", "404", "429"],
    },
  },
  "/api/v1/projects/revenue/metrics": {
    GET: {
      summary: "Get project revenue and first-touch acquisition attribution metrics",
      description: "Returns payment ledger metrics, source attribution, and per-landing-path signups, conversions, and gross revenue grouped by currency. Landing attribution is opt-in and pathname-only.",
      tags: ["Projects & Storage"],
      security: [{ SessionCookie: [] }],
      queryParams: [
        { name: "projectId", required: true, description: "Project ID", schema: z.string().min(1) },
        { name: "days", description: "Lookback from 1 to 365 days", schema: z.number().int().min(1).max(365) },
      ],
      errorStatuses: ["400", "401", "403", "404", "429"],
    },
  },
  "/api/v1/projects/search-console": {
    GET: {
      summary: "Get Search Console connection status and verified properties",
      tags: ["SEO & Search Console"],
      queryParams: [{ name: "projectId", required: true, description: "Project ID", schema: z.string().min(1) }],
      security: [{ SessionCookie: [] }],
      errorStatuses: ["400", "401", "403", "404"],
    },
    PUT: {
      summary: "Select a verified Search Console property",
      tags: ["SEO & Search Console"],
      requestBodySchema: z.object({ projectId: z.string().min(1), siteUrl: z.string().url().max(2048) }),
      security: [{ SessionCookie: [] }],
      errorStatuses: ["400", "401", "403", "404"],
    },
    DELETE: {
      summary: "Disconnect Search Console",
      tags: ["SEO & Search Console"],
      queryParams: [{ name: "projectId", required: true, description: "Project ID", schema: z.string().min(1) }],
      security: [{ SessionCookie: [] }],
      errorStatuses: ["400", "401", "403", "404"],
    },
  },
  "/api/v1/projects/search-console/connect": {
    POST: {
      summary: "Prepare the browser-initiated Google Search Console link",
      tags: ["SEO & Search Console"],
      requestBodySchema: z.object({ projectId: z.string().min(1) }),
      security: [{ SessionCookie: [] }],
      errorStatuses: ["400", "401", "403", "429"],
    },
  },
  "/api/v1/projects/search-console/rankings": {
    GET: {
      summary: "Query free Google Search Console ranking metrics",
      description: "Returns query-level clicks, impressions, CTR, and average position for a verified property. The date window and dimensions are aggregated in Search Console. Covers only Search Console impressions; not competitor rankings.",
      tags: ["SEO & Search Console"],
      security: [{ SessionCookie: [] }],
      queryParams: [
        { name: "projectId", required: true, description: "Project ID", schema: z.string().min(1) },
        { name: "days", description: "Lookback from 1 to 90 days; the two newest days are excluded", schema: z.number().int().min(1).max(90) },
      ],
      errorStatuses: ["400", "401", "403", "404", "409", "429", "502"],
    },
  },
  "/api/v1/projects/search-console/backlinks": {
    GET: {
      summary: "Get the latest imported Search Console Links export",
      tags: ["SEO & Search Console"],
      queryParams: [{ name: "projectId", required: true, description: "Project ID", schema: z.string().min(1) }],
      security: [{ SessionCookie: [] }],
      errorStatuses: ["400", "401", "403", "404"],
    },
    POST: {
      summary: "Import a Search Console Links CSV export",
      description: "Uploads a CSV in multipart form field `file` (maximum 2 MB), exported from the Search Console Links report. Accepts Linking page and optional Target URL columns. Google does not expose a Links API.",
      tags: ["SEO & Search Console"],
      requestContentType: "multipart/form-data",
      security: [{ SessionCookie: [] }],
      requestBodySchema: z.object({ file: z.string().describe("CSV file upload from Search Console Links report") }),
      errorStatuses: ["400", "401", "403", "404", "413", "429"],
    },
  },
  "/api/v1/event": {
    GET: {
      summary: "List or tail crash events (requires read_write key or session)",
      tags: ["Telemetry Ingestion & Crashes"],
      security: [{ SessionCookie: [] }, { AdminApiKey: [] }],
      queryParams: [
        { name: "project", required: true, description: "Project ID or slug", schema: z.string() },
        {
          name: "status",
          description: "Filter crash status",
          schema: z.enum(["all", "unresolved", "resolved", "ignored", "pending_release"]),
        },
        { name: "limit", description: "Max events (1-100)", schema: z.number().int().min(1).max(100) },
        { name: "since", description: "ISO timestamp cursor", schema: z.string() },
      ],
      errorStatuses: ["400", "401", "403", "404"],
    },
    POST: {
      summary: "Ingest runtime crash or telemetry event",
      description:
        "Accepts write-only Bearer telemetry API key, enforces byte caps & sharded DO rate limits, scrubs PII/secrets, and queues R2/Turso persistence.",
      tags: ["Telemetry Ingestion & Crashes"],
      security: [{ BearerWriteOnlyKey: [] }],
      requestBodySchema: EventIngestRequestSchema,
      successStatus: "201",
      successDescription: "Event accepted and ingested",
      errorStatuses: ["400", "401", "403", "413", "429"],
    },
    PATCH: {
      summary: "Update crash status, assignee, or fingerprint link",
      tags: ["Telemetry Ingestion & Crashes"],
      security: [{ SessionCookie: [] }],
      requestBodySchema: GenericMutationRequestSchema,
      errorStatuses: ["400", "401", "403", "404"],
    },
  },
  "/api/v1/ingest/otlp/traces": {
    POST: {
      summary: "OpenTelemetry OTLP/HTTP JSON trace ingestion",
      tags: ["Telemetry Ingestion & Crashes"],
      security: [{ BearerWriteOnlyKey: [] }],
      requestBodySchema: OtlpTraceIngestRequestSchema,
      errorStatuses: ["400", "401", "403", "413", "429"],
    },
  },
  "/api/v1/ingest/unified": {
    POST: {
      summary: "Unified security telemetry ingest (AgentShield, DBShield, Poly)",
      tags: ["Telemetry Ingestion & Crashes"],
      security: [{ BearerWriteOnlyKey: [] }],
      requestBodySchema: UnifiedIngestRequestSchema,
      errorStatuses: ["400", "401", "403", "413", "429"],
    },
  },
  "/api/v1/loki/api/v1/push": {
    POST: {
      summary: "Grafana Loki Push API (JSON, gzip, or Snappy Protobuf with BigInt nanosecond timestamps)",
      tags: ["Telemetry Ingestion & Crashes"],
      security: [{ BearerWriteOnlyKey: [] }],
      requestBodySchema: LokiPushRequestSchema,
      requestContentType: "application/json",
      successStatus: "204",
      successDescription: "Loki streams queued or persisted",
      errorStatuses: ["400", "401", "403", "413", "429"],
    },
  },
  "/api/v1/sentry/{projectId}/envelope": {
    POST: {
      summary: "Sentry SDK streaming exception/transaction envelope ingest",
      tags: ["Telemetry Ingestion & Crashes"],
      security: [{ BearerWriteOnlyKey: [] }],
      requestContentType: "application/x-sentry-envelope",
      requestBodySchema: z.string(),
      errorStatuses: ["400", "401", "403", "413", "429"],
    },
  },
  "/api/v1/analytics": {
    GET: {
      summary: "Query session DAU, funnel conversion, and retention analytics",
      tags: ["Analytics & Explorer"],
      security: [{ SessionCookie: [] }, { AdminApiKey: [] }],
      queryParams: [
        { name: "projectId", required: true, description: "Target project ID", schema: z.string() },
        { name: "days", description: "Lookback window (1-90 days)", schema: z.number().int().min(1).max(90) },
        { name: "funnel", description: "Comma-separated ordered funnel event names", schema: z.string() },
      ],
      errorStatuses: ["400", "401", "403"],
    },
    POST: {
      summary: "Ingest Zero-PII web, app, or CLI RUM telemetry beacon",
      tags: ["Analytics & Explorer"],
      security: [{ BearerWriteOnlyKey: [] }, {}],
      requestBodySchema: AnalyticsBeaconRequestSchema,
      errorStatuses: ["400", "403", "404", "429"],
    },
  },
  "/api/v1/explore": {
    POST: {
      summary: "Run natural-language analytics or cross-signal anomaly analysis",
      description:
        "Runs either a cross-signal anomaly report (errors, traffic, downloads, currency-separated revenue) or compiles a prompt to AST-validated tenant-scoped read-only SQL. Anomaly prompts may specify a 14–90-day baseline; omitted/invalid requested values use the 28-day default. Rejects raw custom SQL and write-only ingestion keys. Requires authenticated workspace session (or demo mode).",
      tags: ["Analytics & Explorer"],
      security: [{ SessionCookie: [] }],
      requestBodySchema: ExploreRequestSchema,
      errorStatuses: ["400", "401", "403"],
    },
  },
  "/api/v1/defense": {
    GET: {
      summary: "Retrieve RitualDev Defense Suite posture & guardrail events",
      description: "Rejects write-only ingestion keys (HTTP 403). Requires session RBAC or demo mode.",
      tags: ["Security & Privacy"],
      security: [{ SessionCookie: [] }],
      queryParams: [
        { name: "projectId", description: "Project ID", schema: z.string() },
        { name: "demo", description: "Public demo toggle (`1`)", schema: z.enum(["1", "0"]) },
      ],
      errorStatuses: ["400", "401", "403"],
    },
    POST: {
      summary: "Record RitualDev Defense Suite finding (requires session or defense_write token)",
      description: "Browser/SDK write-only `dp_live_*` ingestion keys are rejected with HTTP 403.",
      tags: ["Security & Privacy"],
      security: [{ SessionCookie: [] }, { AdminApiKey: [] }],
      requestBodySchema: DefenseFindingRequestSchema,
      errorStatuses: ["400", "401", "403"],
    },
  },
  "/api/v1/privacy/export": {
    GET: {
      summary: "DPDP Act 2023 / GDPR Art. 20 tenant telemetry portability export (Owner/Admin session)",
      description: "Rejects Bearer telemetry API keys with HTTP 403.",
      tags: ["Security & Privacy"],
      security: [{ SessionCookie: [] }],
      queryParams: [
        { name: "projectId", required: true, description: "Target project ID", schema: z.string() },
      ],
      errorStatuses: ["400", "401", "403"],
    },
    DELETE: {
      summary: "Owner-only right-to-erasure purge preserving immutable audit logs",
      tags: ["Security & Privacy"],
      security: [{ SessionCookie: [] }],
      queryParams: [
        { name: "projectId", required: true, description: "Target project ID", schema: z.string() },
        { name: "confirm", required: true, description: "Must equal ERASE_TELEMETRY", schema: z.literal("ERASE_TELEMETRY") },
      ],
      errorStatuses: ["400", "401", "403"],
    },
  },
  "/api/v1/gateway/{slug}": {
    GET: {
      summary: "Zero-PII Package & Release Adoption Gateway redirect or JSON check",
      tags: ["Public Badges & Gateway"],
      security: [],
      queryParams: [
        {
          name: "target",
          description: "Registry/repository target",
          schema: z.enum(["github", "npm", "pypi", "crates", "go", "docker"]),
        },
        { name: "ver", description: "Release version tag", schema: z.string() },
        { name: "format", description: "`redirect` (302) or `json` (200)", schema: z.enum(["redirect", "json"]) },
      ],
      successStatus: "302",
      successDescription: "Redirect to allowlisted public HTTPS registry URL",
      errorStatuses: ["400", "404"],
    },
  },
  "/api/v1/report": {
    POST: {
      summary: "Public Turnstile-protected bug & crash report portal submission",
      description:
        "Requires Turnstile verification bound to client remoteip, enforces per-IP + per-slug daily quotas, and scrubs PII/secrets before storage.",
      tags: ["Public Badges & Gateway"],
      security: [],
      requestBodySchema: BugReportRequestSchema,
      successStatus: "201",
      errorStatuses: ["400", "403", "404", "413", "429"],
    },
  },
  "/api/v1/mcp": {
    GET: {
      summary: "MCP AI agent tool analytics, latency percentiles, tokens, cost & revenue",
      tags: ["AI, MCP & Tracing"],
      security: [{ SessionCookie: [] }, { AdminApiKey: [] }],
      queryParams: [
        { name: "projectId", description: "Project ID", schema: z.string() },
      ],
      errorStatuses: ["400", "401", "403", "404"],
    },
    POST: {
      summary: "Authorize, complete, or configure MCP tool policy and trace telemetry",
      tags: ["AI, MCP & Tracing"],
      security: [{ BearerWriteOnlyKey: [] }, { SessionCookie: [] }],
      requestBodySchema: McpActionRequestSchema,
      errorStatuses: ["400", "401", "403", "404"],
    },
  },
  "/api/v1/flags": {
    GET: {
      summary: "List project feature flags and Bayesian A/B experiment readouts",
      tags: ["Feature Flags & Releases"],
      security: [{ SessionCookie: [] }],
      queryParams: [{ name: "projectId", required: true, description: "Project ID", schema: z.string() }],
      errorStatuses: ["400", "401", "403"],
    },
    POST: {
      summary: "Create, toggle, or rollback a feature flag rule",
      tags: ["Feature Flags & Releases"],
      security: [{ SessionCookie: [] }],
      requestBodySchema: FeatureFlagCreateSchema,
      errorStatuses: ["400", "401", "403"],
    },
  },
  "/api/v1/flags/evaluate": {
    GET: {
      summary: "Evaluate feature flag booleans & experiment variants for an SDK user",
      tags: ["Feature Flags & Releases"],
      security: [{ BearerWriteOnlyKey: [] }],
      queryParams: [
        { name: "userId", description: "Deterministic bucket user identifier", schema: z.string() },
        { name: "key", description: "Optional single flag key", schema: z.string() },
      ],
      errorStatuses: ["401", "403"],
    },
    POST: {
      summary: "Record feature flag exposure or conversion event",
      tags: ["Feature Flags & Releases"],
      security: [{ BearerWriteOnlyKey: [] }],
      requestBodySchema: FlagExposureRequestSchema,
      errorStatuses: ["400", "403", "404"],
    },
  },
  "/api/v1/slo": {
    GET: {
      summary: "Evaluate multi-window SRE error-budget burn-rate SLO posture (5m/1h/6h)",
      tags: ["Feature Flags & Releases"],
      security: [{ SessionCookie: [] }],
      queryParams: [
        { name: "projectId", required: true, description: "Project ID", schema: z.string() },
        { name: "target", description: "Crash-free target percent (default 99.9)", schema: z.number() },
      ],
      errorStatuses: ["400", "401", "403"],
    },
  },
  "/api/v1/releases/gate": {
    GET: {
      summary: "CI/CD release gate evaluation against min crash-free % and burn rate",
      tags: ["Feature Flags & Releases"],
      security: [{ SessionCookie: [] }, { BearerWriteOnlyKey: [] }],
      queryParams: [
        { name: "projectId", description: "Project ID", schema: z.string() },
        { name: "release", description: "Target release version", schema: z.string() },
        { name: "minCrashFree", description: "Minimum crash-free %", schema: z.number() },
        { name: "maxBurnRate", description: "Maximum allowed burn rate", schema: z.number() },
      ],
      errorStatuses: ["400", "401", "403"],
    },
    POST: {
      summary: "CI/CD release gate evaluation (JSON body)",
      tags: ["Feature Flags & Releases"],
      security: [{ SessionCookie: [] }, { BearerWriteOnlyKey: [] }],
      requestBodySchema: ReleaseGateRequestSchema,
      errorStatuses: ["400", "401", "403"],
    },
  },
  "/api/v1/traces/{traceId}": {
    GET: {
      summary: "Full W3C traceparent correlation graph across RUM, OTLP spans, Loki logs, MCP & PRs",
      tags: ["AI, MCP & Tracing"],
      security: [{ SessionCookie: [] }],
      queryParams: [{ name: "projectId", required: true, description: "Project ID", schema: z.string() }],
      errorStatuses: ["400", "401", "403"],
    },
  },
  "/api/v1/security/keys": {
    GET: {
      summary: "List project scoped API key metadata (prefixes, hashes, scopes)",
      tags: ["Security & Privacy"],
      security: [{ SessionCookie: [] }],
      queryParams: [{ name: "projectId", required: true, description: "Project ID", schema: z.string() }],
      errorStatuses: ["400", "401", "403"],
    },
    POST: {
      summary: "Generate, rotate, or revoke scoped project API keys (Owner only)",
      tags: ["Security & Privacy"],
      security: [{ SessionCookie: [] }],
      requestBodySchema: ApiKeyManageRequestSchema,
      errorStatuses: ["400", "401", "403", "404"],
    },
  },
  "/api/v1/admin/tenant-db": {
    GET: {
      summary: "Inspect B2B dedicated Turso tenant database isolation descriptor",
      tags: ["Enterprise Admin & SCIM"],
      security: [{ SessionCookie: [] }, { AdminApiKey: [] }],
      queryParams: [{ name: "organizationId", required: true, description: "Organization ID", schema: z.string() }],
      errorStatuses: ["400", "401", "403"],
    },
    POST: {
      summary: "Provision or configure dedicated per-tenant Turso DB (Org Owner/Admin)",
      tags: ["Enterprise Admin & SCIM"],
      security: [{ SessionCookie: [] }, { AdminApiKey: [] }],
      requestBodySchema: TenantDbRequestSchema,
      errorStatuses: ["400", "401", "403", "404"],
    },
  },
  "/api/v1/alerts/interactive": {
    GET: {
      summary: "Execute HMAC-signed Slack/PagerDuty alert Acknowledge, Mute (1h/24h), or Resolve action",
      tags: ["Security & Privacy"],
      security: [],
      queryParams: [
        { name: "incidentId", required: true, description: "Alert incident ID", schema: z.string() },
        { name: "projectId", required: true, description: "Project ID", schema: z.string() },
        { name: "action", required: true, description: "ack | mute_1h | mute_24h | resolve", schema: z.string() },
        { name: "token", required: true, description: "Signed HMAC action token", schema: z.string() },
      ],
      errorStatuses: ["400", "401", "404"],
    },
    POST: {
      summary: "Process Slack Block Kit interactive payload, signed webhook JSON, or session Ack/Mute",
      tags: ["Security & Privacy"],
      security: [{ SessionCookie: [] }],
      requestBodySchema: GenericMutationRequestSchema,
      errorStatuses: ["400", "401", "403", "404"],
    },
  },
  "/api/v1/idp/topology": {
    GET: {
      summary: "Index Backstage catalog-info.yaml & CODEOWNERS topology with DORA & AgentShield/DBShield telemetry",
      tags: ["Feature Flags & Releases"],
      security: [{ SessionCookie: [] }],
      queryParams: [
        { name: "projectId", required: true, description: "Project ID", schema: z.string() },
        { name: "demo", description: "Optional demo snapshot flag (1)", schema: z.string() },
      ],
      errorStatuses: ["400", "401", "403"],
    },
  },
  "/api/v1/crashes/issues": {
    POST: {
      summary: "Create bi-directional Linear/Jira bug tickets or receive signed issue-tracker webhook updates",
      tags: ["Telemetry Ingestion & Crashes"],
      security: [{ SessionCookie: [] }],
      requestBodySchema: GenericMutationRequestSchema,
      errorStatuses: ["400", "401", "403", "404"],
    },
  },
};
