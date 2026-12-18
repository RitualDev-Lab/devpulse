import { getCloudflareEnv, writeAnalyticsEngineBatch, type AnalyticsEnginePointInput } from "@/lib/cloudflare/env";
import { putR2Object, getR2ObjectText } from "@/lib/storage/r2";
import { queryClickHouse, sendRedisCommand } from "@/db/enterprise-adapter";
import { checkOpenFgaPermission } from "@/lib/security/openfga";
import { roleAllowsWrite, roleAllowsSecurityAdmin, type OrgRole } from "@/lib/security/org-roles";
import type { DevPulseIngestQueueMessage } from "@/lib/ingest/types";

export type DevPulseRuntimeTarget = "cloudflare" | "kubernetes";

export interface StorageAdapter {
  readonly backend: "cloudflare_r2" | "k8s_s3";
  putObject(key: string, body: string, contentType?: string): Promise<boolean>;
  getObjectText(key: string): Promise<string | null>;
}

export interface QueueAdapter {
  readonly backend: "cloudflare_queues" | "k8s_redis_inline";
  enqueue(msg: DevPulseIngestQueueMessage): Promise<boolean>;
}

export interface AnalyticsAdapter {
  readonly backend: "cloudflare_wae" | "k8s_clickhouse";
  writePoints(points: AnalyticsEnginePointInput[]): number;
  querySql<T = Record<string, unknown>>(sql: string): Promise<T[]>;
}

export interface AuthzAdapter {
  readonly backend: "rbac" | "openfga";
  can(params: {
    userId: string;
    role: OrgRole;
    relation: "viewer" | "developer" | "admin" | "owner";
    projectId: string;
  }): Promise<boolean>;
}

export interface RuntimeAdaptersBundle {
  runtime: DevPulseRuntimeTarget;
  storage: StorageAdapter;
  queue: QueueAdapter;
  analytics: AnalyticsAdapter;
  authz: AuthzAdapter;
}

export function resolveRuntimeTarget(
  explicit?: string | null
): DevPulseRuntimeTarget {
  const raw = (explicit ?? process.env.DEVPULSE_RUNTIME ?? "").trim().toLowerCase();
  if (raw === "kubernetes" || raw === "k8s" || raw === "onprem" || raw === "vpc") {
    return "kubernetes";
  }
  return "cloudflare";
}

export function getRuntimeAdapterStatus() {
  const runtime = resolveRuntimeTarget();
  return {
    runtime,
    storageMode: process.env.DEVPULSE_STORAGE_MODE || (runtime === "kubernetes" ? "lean" : "edge"),
    airgapped: process.env.DEVPULSE_AIRGAPPED === "true",
    openfgaEnabled: Boolean(process.env.OPENFGA_API_URL?.trim()),
    postgresRlsConfigured: Boolean(process.env.POSTGRES_DATABASE_URL?.trim()),
    clickhouseEnabled: Boolean(process.env.CLICKHOUSE_URL?.trim()),
    redisEnabled: Boolean(process.env.REDIS_URL?.trim()),
  };
}

/**
 * Resolves unified Storage, Queue, Analytics & Authz adapters switched via DEVPULSE_RUNTIME=cloudflare|kubernetes.
 */
export function getRuntimeAdapters(
  explicitRuntime?: string | null
): RuntimeAdaptersBundle {
  const runtime = resolveRuntimeTarget(explicitRuntime);
  const cfEnv = runtime === "cloudflare" ? getCloudflareEnv() : null;

  const storage: StorageAdapter =
    runtime === "kubernetes"
      ? {
          backend: "k8s_s3",
          async putObject(key, body, contentType = "application/json") {
            const endpoint = process.env.DEVPULSE_S3_ENDPOINT?.trim();
            const bucket = process.env.R2_BUCKET_NAME?.trim() || "devpulse-telemetry";
            const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
            const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
            if (!endpoint || !accessKeyId || !secretAccessKey) return false;
            const res = await putR2Object(
              { endpoint, bucketName: bucket, accessKeyId, secretAccessKey },
              key,
              body,
              contentType
            );
            return res.ok;
          },
          async getObjectText(key) {
            const endpoint = process.env.DEVPULSE_S3_ENDPOINT?.trim();
            const bucket = process.env.R2_BUCKET_NAME?.trim() || "devpulse-telemetry";
            const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
            const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
            if (!endpoint || !accessKeyId || !secretAccessKey) return null;
            return getR2ObjectText(
              { endpoint, bucketName: bucket, accessKeyId, secretAccessKey },
              key
            );
          },
        }
      : {
          backend: "cloudflare_r2",
          async putObject(key, body, contentType = "application/json") {
            const r2Binding = cfEnv?.DEVPULSE_R2;
            if (!r2Binding) return false;
            await r2Binding.put(key, body, { httpMetadata: { contentType } });
            return true;
          },
          async getObjectText(key) {
            const r2Binding = cfEnv?.DEVPULSE_R2;
            if (!r2Binding) return null;
            const obj = await r2Binding.get(key);
            return obj ? await obj.text() : null;
          },
        };

  const queue: QueueAdapter =
    runtime === "kubernetes"
      ? {
          backend: "k8s_redis_inline",
          async enqueue(msg) {
            const redisUrl = process.env.REDIS_URL?.trim();
            if (redisUrl) {
              const pushed = await sendRedisCommand(redisUrl, [
                "LPUSH",
                "devpulse:ingest_queue",
                JSON.stringify(msg),
              ]).catch(() => null);
              return pushed !== null;
            }
            return true;
          },
        }
      : {
          backend: "cloudflare_queues",
          async enqueue(msg) {
            if (!cfEnv?.DEVPULSE_INGEST_QUEUE) return false;
            await cfEnv.DEVPULSE_INGEST_QUEUE.send(msg, { contentType: "json" });
            return true;
          },
        };

  const analytics: AnalyticsAdapter =
    runtime === "kubernetes"
      ? {
          backend: "k8s_clickhouse",
          writePoints(points) {
            return points.length;
          },
          async querySql<T = Record<string, unknown>>(sql: string) {
            const rawUrl = process.env.CLICKHOUSE_URL?.trim();
            if (!rawUrl) return [];
            const chUrlObj = new URL(rawUrl);
            if (!chUrlObj.username && process.env.CLICKHOUSE_USER?.trim()) {
              chUrlObj.username = process.env.CLICKHOUSE_USER.trim();
            }
            if (!chUrlObj.password && process.env.CLICKHOUSE_PASSWORD?.trim()) {
              chUrlObj.password = process.env.CLICKHOUSE_PASSWORD.trim();
            }
            const res = await queryClickHouse(chUrlObj.toString(), sql);
            return (res?.data as T[]) || [];
          },
        }
      : {
          backend: "cloudflare_wae",
          writePoints(points) {
            return writeAnalyticsEngineBatch(points, cfEnv);
          },
          async querySql<T = Record<string, unknown>>(sql: string) {
            const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
            const cfToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
            if (!cfAccount || !cfToken) return [];
            const res = await fetch(
              `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/analytics_engine/sql`,
              {
                method: "POST",
                headers: { Authorization: `Bearer ${cfToken}`, "Content-Type": "text/plain" },
                body: sql,
              }
            );
            if (!res.ok) return [];
            const json = (await res.json()) as { data?: T[] };
            return json.data || [];
          },
        };

  const authz: AuthzAdapter = process.env.OPENFGA_API_URL?.trim()
    ? {
        backend: "openfga",
        async can({ userId, role, relation, projectId }) {
          const fgaRelation =
            relation === "owner" || relation === "admin"
              ? "admin"
              : relation === "developer"
              ? "maintainer"
              : "viewer";
          const allowed = await checkOpenFgaPermission({
            userId,
            requiredRelation: fgaRelation,
            object: `project:${projectId}`,
          });
          if (allowed) return true;
          // Fail safe to workspace RBAC check when OpenFGA tuple isn't synced yet
          if (relation === "admin" || relation === "owner") return roleAllowsSecurityAdmin(role);
          if (relation === "developer") return roleAllowsWrite(role);
          return true;
        },
      }
    : {
        backend: "rbac",
        async can({ role, relation }) {
          if (relation === "admin" || relation === "owner") return roleAllowsSecurityAdmin(role);
          if (relation === "developer") return roleAllowsWrite(role);
          return true;
        },
      };

  return { runtime, storage, queue, analytics, authz };
}
