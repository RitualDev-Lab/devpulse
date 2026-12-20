export interface NormalizedHostMetricSample {
  hostName: string;
  containerName: string | null;
  osType: string;
  metricName: string;
  value: number;
  unit: string;
  timestampIso: string;
}

export interface HostInfraNodeSummary {
  hostName: string;
  osType: string;
  cpuPct: number;
  memoryUsedMb: number;
  memoryTotalMb: number | null;
  memoryPct: number;
  diskIoBytes: number;
  networkIoBytes: number;
  containerCount: number;
  containers: string[];
  status: "healthy" | "warning" | "critical";
  lastSeen: string;
}

const SUPPORTED_HOSTMETRIC_PREFIXES = [
  "system.cpu.",
  "system.memory.",
  "system.disk.",
  "system.network.",
  "container.cpu.",
  "container.memory.",
  "container.disk.",
  "container.network.",
];

function decodeAttrValue(val: unknown): string | number | boolean | null {
  if (val == null || typeof val !== "object") {
    return typeof val === "string" || typeof val === "number" || typeof val === "boolean" ? val : null;
  }
  const obj = val as Record<string, unknown>;
  if ("stringValue" in obj) return String(obj.stringValue);
  if ("intValue" in obj) return Number(obj.intValue);
  if ("doubleValue" in obj) return Number(obj.doubleValue);
  if ("boolValue" in obj) return Boolean(obj.boolValue);
  return null;
}

function attrsToRecord(attrs: unknown): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (Array.isArray(attrs)) {
    for (const item of attrs) {
      if (item && typeof item === "object" && typeof (item as { key?: unknown }).key === "string") {
        const v = decodeAttrValue((item as { value?: unknown }).value);
        if (v !== null) out[(item as { key: string }).key] = v;
      }
    }
  } else if (attrs && typeof attrs === "object") {
    for (const [k, v] of Object.entries(attrs as Record<string, unknown>)) {
      const dec = decodeAttrValue(v);
      if (dec !== null) out[k] = dec;
    }
  }
  return out;
}

function nanoTimeToIso(raw: unknown, fallbackIso: string): string {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e15 ? Math.round(raw / 1_000_000) : Math.round(raw);
    return new Date(ms).toISOString();
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const big = BigInt(raw.trim());
    const ms = big > BigInt(1e15) ? Number(big / BigInt(1_000_000)) : Number(big);
    if (Number.isFinite(ms) && ms > 0) return new Date(ms).toISOString();
  }
  return fallbackIso;
}

/**
 * Parses standard OTLP/HTTP JSON ExportMetricsServiceRequest payloads (`resourceMetrics -> scopeMetrics -> metrics`)
 * targeting OpenTelemetry `system.*` and `container.*` hostmetrics.
 */
export function parseOtlpHostMetricsPayload(payload: unknown): NormalizedHostMetricSample[] {
  if (!payload || typeof payload !== "object") return [];
  const root = payload as { resourceMetrics?: unknown[] };
  if (!Array.isArray(root.resourceMetrics)) return [];

  const nowIso = new Date().toISOString();
  const samples: NormalizedHostMetricSample[] = [];

  for (const rm of root.resourceMetrics) {
    if (!rm || typeof rm !== "object") continue;
    const rmObj = rm as { resource?: { attributes?: unknown }; scopeMetrics?: unknown[] };
    const resAttrs = attrsToRecord(rmObj.resource?.attributes);
    const hostName = String(
      resAttrs["host.name"] || resAttrs["k8s.node.name"] || resAttrs["service.instance.id"] || "unknown-host",
    ).slice(0, 120);
    const containerName = resAttrs["container.name"]
      ? String(resAttrs["container.name"]).slice(0, 120)
      : resAttrs["k8s.pod.name"]
        ? String(resAttrs["k8s.pod.name"]).slice(0, 120)
        : null;
    const osType = String(resAttrs["os.type"] || resAttrs["host.arch"] || "linux").slice(0, 40);

    for (const sm of Array.isArray(rmObj.scopeMetrics) ? rmObj.scopeMetrics : []) {
      if (!sm || typeof sm !== "object") continue;
      const metrics = (sm as { metrics?: unknown[] }).metrics;
      if (!Array.isArray(metrics)) continue;

      for (const m of metrics) {
        if (!m || typeof m !== "object") continue;
        const mObj = m as {
          name?: unknown;
          unit?: unknown;
          gauge?: { dataPoints?: unknown[] };
          sum?: { dataPoints?: unknown[] };
        };
        const metricName = String(mObj.name || "").trim();
        if (!SUPPORTED_HOSTMETRIC_PREFIXES.some((p) => metricName.startsWith(p))) continue;
        const unit = String(mObj.unit || "");
        const points = [
          ...(Array.isArray(mObj.gauge?.dataPoints) ? mObj.gauge!.dataPoints : []),
          ...(Array.isArray(mObj.sum?.dataPoints) ? mObj.sum!.dataPoints : []),
        ];

        for (const dp of points) {
          if (!dp || typeof dp !== "object") continue;
          const dpObj = dp as { asDouble?: unknown; asInt?: unknown; timeUnixNano?: unknown; attributes?: unknown };
          const rawVal = dpObj.asDouble ?? dpObj.asInt;
          const val = Number(rawVal);
          if (!Number.isFinite(val)) continue;
          const dpAttrs = attrsToRecord(dpObj.attributes);
          samples.push({
            hostName,
            containerName: dpAttrs["container.name"] ? String(dpAttrs["container.name"]) : containerName,
            osType,
            metricName,
            value: val,
            unit,
            timestampIso: nanoTimeToIso(dpObj.timeUnixNano, nowIso),
          });
        }
      }
    }
  }

  return samples;
}

/**
 * Aggregates hostmetric samples into per-host / container CPU, memory, disk, and health summaries.
 */
export function aggregateHostMetricsToNodes(samples: NormalizedHostMetricSample[]): HostInfraNodeSummary[] {
  const byHost = new Map<
    string,
    {
      osType: string;
      cpuPct: number;
      memoryUsedMb: number;
      memoryTotalMb: number | null;
      memoryPct: number;
      diskIoBytes: number;
      networkIoBytes: number;
      containers: Set<string>;
      lastSeen: string;
    }
  >();

  for (const s of samples) {
    const cur = byHost.get(s.hostName) ?? {
      osType: s.osType,
      cpuPct: 0,
      memoryUsedMb: 0,
      memoryTotalMb: null,
      memoryPct: 0,
      diskIoBytes: 0,
      networkIoBytes: 0,
      containers: new Set<string>(),
      lastSeen: s.timestampIso,
    };

    if (s.containerName) cur.containers.add(s.containerName);
    if (s.timestampIso > cur.lastSeen) cur.lastSeen = s.timestampIso;

    if (s.metricName === "system.cpu.utilization" || s.metricName === "container.cpu.utilization") {
      cur.cpuPct = Number((s.value <= 1.5 ? s.value * 100 : s.value).toFixed(1));
    } else if (s.metricName === "system.memory.usage" || s.metricName === "container.memory.usage") {
      cur.memoryUsedMb = Math.round(s.value > 10_000_000 ? s.value / (1024 * 1024) : s.value);
    } else if (s.metricName === "system.memory.limit" || s.metricName === "container.memory.limit") {
      cur.memoryTotalMb = Math.round(s.value > 10_000_000 ? s.value / (1024 * 1024) : s.value);
    } else if (s.metricName === "system.memory.utilization") {
      cur.memoryPct = Number((s.value <= 1.5 ? s.value * 100 : s.value).toFixed(1));
    } else if (s.metricName.startsWith("system.disk.") || s.metricName.startsWith("container.disk.")) {
      cur.diskIoBytes += Math.max(0, Math.round(s.value));
    } else if (s.metricName.startsWith("system.network.") || s.metricName.startsWith("container.network.")) {
      cur.networkIoBytes += Math.max(0, Math.round(s.value));
    }

    byHost.set(s.hostName, cur);
  }

  return Array.from(byHost.entries())
    .map(([hostName, h]) => {
      const memPct =
        h.memoryPct > 0
          ? h.memoryPct
          : h.memoryTotalMb && h.memoryTotalMb > 0
            ? Number(Math.min(100, (h.memoryUsedMb / h.memoryTotalMb) * 100).toFixed(1))
            : 0;
      const status: HostInfraNodeSummary["status"] =
        h.cpuPct >= 90 || memPct >= 90
          ? "critical"
          : h.cpuPct >= 75 || memPct >= 75
            ? "warning"
            : "healthy";

      return {
        hostName,
        osType: h.osType,
        cpuPct: h.cpuPct,
        memoryUsedMb: h.memoryUsedMb,
        memoryTotalMb: h.memoryTotalMb,
        memoryPct: memPct,
        diskIoBytes: h.diskIoBytes,
        networkIoBytes: h.networkIoBytes,
        containerCount: h.containers.size,
        containers: Array.from(h.containers),
        status,
        lastSeen: h.lastSeen,
      };
    })
    .sort((a, b) => b.cpuPct - a.cpuPct);
}

export function buildDemoInfraNodes(nowMs = Date.now()): HostInfraNodeSummary[] {
  const iso = new Date(nowMs - 45_000).toISOString();
  return [
    {
      hostName: "prod-iad-k8s-node-01",
      osType: "linux",
      cpuPct: 42.6,
      memoryUsedMb: 5120,
      memoryTotalMb: 16384,
      memoryPct: 31.3,
      diskIoBytes: 48_200_000,
      networkIoBytes: 192_400_000,
      containerCount: 4,
      containers: ["devpulse-api", "ingest-worker", "clickhouse-shard-1", "openfga-sidecar"],
      status: "healthy",
      lastSeen: iso,
    },
    {
      hostName: "prod-fra-k8s-node-02",
      osType: "linux",
      cpuPct: 81.4,
      memoryUsedMb: 13200,
      memoryTotalMb: 16384,
      memoryPct: 80.6,
      diskIoBytes: 112_900_000,
      networkIoBytes: 340_100_000,
      containerCount: 3,
      containers: ["devpulse-api", "postgres-primary", "valkey-cache"],
      status: "warning",
      lastSeen: iso,
    },
  ];
}
