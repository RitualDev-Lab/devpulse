/**
 * DevPulse Platform Observability Helpers:
 * - W3C Trace Context (traceparent) & X-Request-Id correlation propagation
 * - Prometheus text exposition registry
 * - Non-blocking OTLP HTTP/JSON trace exporter
 */

export interface TelemetrySpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: Record<string, string | number | boolean>;
  statusCode: 0 | 1 | 2;
}

function randomHex(byteCount: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function extractOrCreateRequestId(headers?: Headers | null): string {
  const existing = headers?.get("x-request-id") || headers?.get("x-correlation-id");
  if (existing && existing.trim()) {
    return existing.trim().slice(0, 128);
  }
  return `req_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export function parseTraceparent(header?: string | null): {
  traceId: string;
  parentSpanId?: string;
} {
  if (header) {
    const parts = header.trim().split("-");
    if (
      parts.length >= 4 &&
      /^[0-9a-f]{32}$/i.test(parts[1]) &&
      /^[0-9a-f]{16}$/i.test(parts[2])
    ) {
      return { traceId: parts[1].toLowerCase(), parentSpanId: parts[2].toLowerCase() };
    }
  }
  return { traceId: randomHex(16) };
}

export function formatTraceparent(traceId: string, spanId: string): string {
  return `00-${traceId}-${spanId}-01`;
}

const MAX_METRIC_SERIES = 1000;
const MAX_METRIC_LABEL_VALUE_LENGTH = 64;

export class PrometheusRegistry {
  private readonly counters = new Map<string, number>();

  /**
   * Increments a counter. Distinct label sets are capped at MAX_METRIC_SERIES; anything beyond
   * that folds into one overflow series so caller-controlled labels cannot grow memory forever.
   */
  public inc(name: string, labels: Record<string, string> = {}, delta = 1): void {
    const labelStr = Object.entries(labels)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => {
        const value = String(v).slice(0, MAX_METRIC_LABEL_VALUE_LENGTH).replace(/["\\\n]/g, "_");
        return `${k}="${value}"`;
      })
      .join(",");
    let key = labelStr ? `${name}{${labelStr}}` : name;
    if (!this.counters.has(key) && this.counters.size >= MAX_METRIC_SERIES) {
      key = `${name}{overflow="true"}`;
    }
    this.counters.set(key, (this.counters.get(key) || 0) + delta);
  }

  public toPrometheus(): string {
    const lines: string[] = [];
    for (const [k, v] of this.counters.entries()) {
      lines.push(`${k} ${v}`);
    }
    return `${lines.join("\n")}\n`;
  }
}

export class OtlpTraceExporter {
  private readonly serviceName: string;
  private readonly tracesEndpoint?: string;
  private readonly recordedSpans: TelemetrySpanRecord[] = [];

  constructor(options: { serviceName?: string; tracesEndpoint?: string } = {}) {
    this.serviceName = options.serviceName || "devpulse-control-plane";
    this.tracesEndpoint =
      options.tracesEndpoint || process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
  }

  public startSpan(name: string, parentHeader?: string | null) {
    const { traceId, parentSpanId } = parseTraceparent(parentHeader);
    const spanId = randomHex(8);
    const traceparent = formatTraceparent(traceId, spanId);
    const startNs = `${Date.now()}000000`;
    const attributes: Record<string, string | number | boolean> = {};

    return {
      traceId,
      spanId,
      traceparent,
      setAttribute: (k: string, v: string | number | boolean) => {
        attributes[k] = v;
      },
      end: async (statusCode: 0 | 1 | 2 = 1): Promise<TelemetrySpanRecord> => {
        const span: TelemetrySpanRecord = {
          traceId,
          spanId,
          ...(parentSpanId ? { parentSpanId } : {}),
          name,
          startTimeUnixNano: startNs,
          endTimeUnixNano: `${Date.now()}000000`,
          attributes,
          statusCode,
        };
        this.recordedSpans.push(span);
        if (this.recordedSpans.length > 500) this.recordedSpans.shift();
        if (this.tracesEndpoint) {
          await this.exportSpans([span]).catch(() => {});
        }
        return span;
      },
    };
  }

  public getRecordedSpans(): TelemetrySpanRecord[] {
    return [...this.recordedSpans];
  }

  public buildOtlpPayload(spans: TelemetrySpanRecord[]) {
    return {
      resourceSpans: [
        {
          resource: {
            attributes: [{ key: "service.name", value: { stringValue: this.serviceName } }],
          },
          scopeSpans: [
            {
              scope: { name: `${this.serviceName}.otel` },
              spans: spans.map((s) => ({
                traceId: s.traceId,
                spanId: s.spanId,
                ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}),
                name: s.name,
                kind: 2,
                startTimeUnixNano: s.startTimeUnixNano,
                endTimeUnixNano: s.endTimeUnixNano,
                attributes: Object.entries(s.attributes).map(([key, val]) => ({
                  key,
                  value:
                    typeof val === "number"
                      ? { doubleValue: val }
                      : typeof val === "boolean"
                        ? { boolValue: val }
                        : { stringValue: String(val) },
                })),
                status: { code: s.statusCode },
              })),
            },
          ],
        },
      ],
    };
  }

  public async exportSpans(spans: TelemetrySpanRecord[]): Promise<boolean> {
    if (!this.tracesEndpoint || spans.length === 0) return false;
    const res = await fetch(this.tracesEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(this.buildOtlpPayload(spans)),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  }
}

export const devpulseMetrics = new PrometheusRegistry();
export const devpulseOtlp = new OtlpTraceExporter({ serviceName: "devpulse" });
