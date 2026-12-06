import type { VerifiedProjectRecord } from "@/lib/security/api-keys";
import type { ValidatedEventSchemaResult } from "@/lib/validation/event-ingest";
import type { NormalizedTraceSummary } from "@/lib/traces/otlp-parser";
import type { NormalizedLogEntry } from "@/lib/logs/loki-parser";

export interface CrashEventQueueMessage {
  kind: "crash_event";
  eventId: string;
  idempotencyKey?: string;
  project: VerifiedProjectRecord;
  body: Record<string, unknown>;
  validated: ValidatedEventSchemaResult;
  countryCode: string | null;
  attachmentUrl: string | null;
  receivedAt: string;
}

export interface OtlpTracesQueueMessage {
  kind: "otlp_traces";
  projectId: string;
  idempotencyKey?: string;
  traces: NormalizedTraceSummary[];
  receivedAt: string;
}

export interface LokiLogsQueueMessage {
  kind: "loki_logs";
  projectId: string;
  idempotencyKey?: string;
  entries: NormalizedLogEntry[];
  receivedAt: string;
}

export interface SeoAuditQueueMessage {
  kind: "seo_audit";
  runId: string;
  projectId: string;
  requestedAt: string;
}

export interface SnapshotRefreshQueueMessage {
  kind: "snapshot_refresh";
  projectId: string;
  userIdForOAuth?: string | null;
  keys?: string[];
  requestedAt: string;
}

export interface R2ClaimCheckQueueMessage {
  kind: "r2_claim_check";
  claimId: string;
  idempotencyKey?: string;
  originalKind: "crash_event" | "otlp_traces" | "loki_logs";
  projectId: string;
  r2Key: string;
  payloadBytes: number;
  receivedAt: string;
}

export interface ResymbolicateReleaseQueueMessage {
  kind: "resymbolicate_release";
  projectId: string;
  version: string;
  requestedAt: string;
}

export interface RegistrySyncShardQueueMessage {
  kind: "registry_sync_shard";
  shardIndex: number;
  totalShards: number;
  projectIds: string[];
  todayStr: string;
  requestedAt: string;
}

export type DevPulseIngestQueueMessage =
  | CrashEventQueueMessage
  | OtlpTracesQueueMessage
  | LokiLogsQueueMessage
  | SnapshotRefreshQueueMessage
  | R2ClaimCheckQueueMessage
  | ResymbolicateReleaseQueueMessage
  | RegistrySyncShardQueueMessage
  | SeoAuditQueueMessage;
