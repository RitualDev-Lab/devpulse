import type { VerifiedProjectRecord } from "@/lib/security/api-keys";
import type { ValidatedEventSchemaResult } from "@/lib/validation/event-ingest";
import type { NormalizedTraceSummary } from "@/lib/traces/otlp-parser";
import type { NormalizedLogEntry } from "@/lib/logs/loki-parser";

export interface CrashEventQueueMessage {
  kind: "crash_event";
  eventId: string;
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
  traces: NormalizedTraceSummary[];
  receivedAt: string;
}

export interface LokiLogsQueueMessage {
  kind: "loki_logs";
  projectId: string;
  entries: NormalizedLogEntry[];
  receivedAt: string;
}

export interface SnapshotRefreshQueueMessage {
  kind: "snapshot_refresh";
  projectId: string;
  userIdForOAuth?: string | null;
  keys?: string[];
  requestedAt: string;
}

export type DevPulseIngestQueueMessage =
  | CrashEventQueueMessage
  | OtlpTracesQueueMessage
  | LokiLogsQueueMessage
  | SnapshotRefreshQueueMessage;
