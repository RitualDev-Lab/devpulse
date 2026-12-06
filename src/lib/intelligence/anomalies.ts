import type { Client } from "@libsql/client";
import { minorToMajor } from "@/lib/revenue/transaction-rules";

export const DEFAULT_ANOMALY_BASELINE_DAYS = 28;
export const MIN_ANOMALY_BASELINE_DAYS = 14;
export const MAX_ANOMALY_BASELINE_DAYS = 90;
export const ANOMALY_Z_THRESHOLD = 2.5;
const DAY_MS = 86_400_000;

export type AnomalyDirection = "increase" | "decrease";
export type AnomalySeverity = "warning" | "critical";
export type AnomalyKind = "errors" | "traffic" | "downloads" | "revenue";

export interface AnomalySignal {
  key: string;
  kind: AnomalyKind;
  label: string;
  direction: AnomalyDirection;
  currentDate: string;
  currentValue: number;
  baselineMean: number;
  baselineStdDev: number;
  zScore: number;
  severity: AnomalySeverity;
}

export interface IntelligenceAnomalyReport {
  projectId: string;
  baselineDays: number;
  currentDate: string;
  generatedAt: string;
  anomalies: AnomalySignal[];
  sources: { errors: boolean; traffic: boolean; downloads: boolean; revenue: boolean };
  caveats: string[];
}

export interface DailyMetricPoint {
  date: string;
  value: number;
}

export interface AnomalySeriesInput {
  key: string;
  kind: AnomalyKind;
  label: string;
  direction: "increase" | "both";
  /** Baseline buckets from oldest to newest, followed by the completed current-day bucket. */
  values: number[];
  baselineDays: number;
  minimumCurrentValue: number;
}

/** A bounded, two-sided population z-score over completed daily buckets. */
export function detectSeriesAnomaly(input: AnomalySeriesInput): AnomalySignal | null {
  if (input.values.length !== input.baselineDays + 1 || input.baselineDays < MIN_ANOMALY_BASELINE_DAYS) return null;
  const values = input.values;
  if (values.some((value) => !Number.isFinite(value) || value < 0)) return null;
  const baseline = values.slice(0, -1);
  const currentValue = values.at(-1) ?? 0;
  const baselineMean = baseline.reduce((sum, value) => sum + value, 0) / baseline.length;
  const variance = baseline.reduce((sum, value) => sum + (value - baselineMean) ** 2, 0) / baseline.length;
  const rawStdDev = Math.sqrt(variance);
  // Avoid a zero-variance divide while retaining sensitivity for stable, nonzero baselines.
  const scale = Math.max(1, rawStdDev, baselineMean * 0.1);
  const zScore = (currentValue - baselineMean) / scale;
  const isIncrease = zScore >= ANOMALY_Z_THRESHOLD && currentValue >= input.minimumCurrentValue;
  const isDecrease = input.direction === "both" && zScore <= -ANOMALY_Z_THRESHOLD && baselineMean >= input.minimumCurrentValue;
  if (!isIncrease && !isDecrease) return null;
  const direction: AnomalyDirection = isIncrease ? "increase" : "decrease";
  return {
    key: input.key,
    kind: input.kind,
    label: input.label,
    direction,
    currentDate: "",
    currentValue,
    baselineMean: roundMetric(baselineMean),
    baselineStdDev: roundMetric(rawStdDev),
    zScore: roundMetric(zScore),
    severity: Math.abs(zScore) >= 4 ? "critical" : "warning",
  };
}

function roundMetric(value: number): number {
  return Math.round(value * 100) / 100;
}

function dateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function datesEndingAt(endDate: string, count: number): string[] {
  const end = Date.parse(`${endDate}T00:00:00.000Z`);
  return Array.from({ length: count }, (_, index) => dateKey(end - (count - index - 1) * DAY_MS));
}

function valuesForDates(dates: string[], rows: Array<{ date: string; value: number }>): number[] {
  const byDate = new Map<string, number>();
  for (const row of rows) byDate.set(row.date, (byDate.get(row.date) ?? 0) + row.value);
  return dates.map((date) => byDate.get(date) ?? 0);
}

type QueryRows = { rows: Array<Record<string, unknown>>; available: boolean };

async function safeQuery(client: Client, sql: string, args: Array<string | number>): Promise<QueryRows> {
  try {
    const result = await client.execute({ sql, args });
    return { rows: result.rows as Array<Record<string, unknown>>, available: true };
  } catch (error) {
    if (/no such (column|table)/i.test(String((error as Error)?.message ?? error))) {
      return { rows: [], available: false };
    }
    throw error;
  }
}

function mapDailyRows(rows: Array<Record<string, unknown>>, dateKeyName: string, valueKeyName: string): DailyMetricPoint[] {
  return rows.map((row) => ({ date: String(row[dateKeyName]), value: Number(row[valueKeyName] ?? 0) }));
}

/**
 * Compares yesterday with the preceding completed daily buckets. Reads existing project-scoped
 * telemetry/payment/version snapshot tables only; never runs DDL or returns event-level data.
 */
export async function loadProjectAnomalies(
  client: Client,
  projectId: string,
  baselineDays = DEFAULT_ANOMALY_BASELINE_DAYS,
  now = Date.now()
): Promise<IntelligenceAnomalyReport> {
  if (!Number.isInteger(baselineDays) || baselineDays < MIN_ANOMALY_BASELINE_DAYS || baselineDays > MAX_ANOMALY_BASELINE_DAYS) {
    throw new RangeError(`baselineDays must be an integer from ${MIN_ANOMALY_BASELINE_DAYS} to ${MAX_ANOMALY_BASELINE_DAYS}`);
  }
  const currentDate = dateKey(now - DAY_MS);
  const dates = datesEndingAt(currentDate, baselineDays + 1);
  const startDate = dates[0];
  const revenueKinds = ["subscription_payment", "one_time_payment"];

  const [errors, traffic, revenue, downloads] = await Promise.all([
    safeQuery(client, `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS value
      FROM error_events WHERE project_id = ? AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?
      GROUP BY day`, [projectId, startDate, currentDate]),
    safeQuery(client, `SELECT day, SUM(value) AS value FROM (
        SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS value FROM pageviews
        WHERE project_id = ? AND event_name = 'pageview' AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ? GROUP BY day
        UNION ALL
        SELECT substr(u.occurred_at, 1, 10) AS day, COUNT(*) AS value FROM unified_events u
        WHERE u.project_id = ? AND u.kind = 'pageview' AND substr(u.occurred_at, 1, 10) >= ? AND substr(u.occurred_at, 1, 10) <= ?
          AND NOT EXISTS (SELECT 1 FROM pageviews p WHERE p.id = u.id) GROUP BY day
      ) GROUP BY day`, [projectId, startDate, currentDate, projectId, startDate, currentDate]),
    safeQuery(client, `SELECT substr(created_at, 1, 10) AS day, currency, SUM(amount_cents) AS value
      FROM billing_events WHERE project_id = ? AND status = 'succeeded' AND event_kind IN (?, ?)
        AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?
      GROUP BY day, currency`, [projectId, ...revenueKinds, startDate, currentDate]),
    safeQuery(client, `SELECT snapshot_date AS day, source, SUM(downloads_day) AS value
      FROM package_version_snapshots WHERE project_id = ? AND snapshot_date >= ? AND snapshot_date <= ?
      GROUP BY day, source HAVING COUNT(downloads_day) = COUNT(*) AND COUNT(*) > 0`, [projectId, startDate, currentDate]),
  ]);

  const makeSignal = (input: Omit<AnomalySeriesInput, "baselineDays">): AnomalySignal | null => {
    const signal = detectSeriesAnomaly({ ...input, baselineDays });
    return signal ? { ...signal, currentDate } : null;
  };
  const anomalies: AnomalySignal[] = [];
  const errorRows = mapDailyRows(errors.rows, "day", "value");
  const errorSignal = makeSignal({
    key: "errors",
    kind: "errors",
    label: "Runtime errors",
    direction: "increase",
    values: valuesForDates(dates, errorRows),
    minimumCurrentValue: 3,
  });
  if (errorSignal) anomalies.push(errorSignal);

  const trafficRows = mapDailyRows(traffic.rows, "day", "value");
  const trafficSignal = makeSignal({
    key: "traffic",
    kind: "traffic",
    label: "Pageview traffic",
    direction: "both",
    values: valuesForDates(dates, trafficRows),
    minimumCurrentValue: 10,
  });
  if (trafficSignal) anomalies.push(trafficSignal);

  const currencies = new Set(revenue.rows.map((row) => String(row.currency || "")).filter(Boolean));
  for (const currency of currencies) {
    const rows = revenue.rows
      .filter((row) => String(row.currency) === currency)
      .map((row) => ({ date: String(row.day), value: minorToMajor(Number(row.value ?? 0), currency) }));
    const signal = makeSignal({
      key: `revenue:${currency}`,
      kind: "revenue",
      label: `Gross revenue (${currency})`,
      direction: "both",
      values: valuesForDates(dates, rows),
      minimumCurrentValue: 1,
    });
    if (signal) anomalies.push(signal);
  }

  const sources = new Set(downloads.rows.map((row) => String(row.source || "")).filter(Boolean));
  for (const source of sources) {
    const sourceRows = downloads.rows.filter((row) => String(row.source) === source);
    const rows = sourceRows.map((row) => ({ date: String(row.day), value: Number(row.value ?? 0) }));
    const coveredDates = new Set(rows.map((row) => row.date));
    // Snapshot absence means unknown, not zero. Require a fully observed baseline/current window.
    if (!dates.every((date) => coveredDates.has(date))) continue;
    const signal = makeSignal({
      key: `downloads:${source}`,
      kind: "downloads",
      label: `Package downloads (${source})`,
      direction: "both",
      values: valuesForDates(dates, rows),
      minimumCurrentValue: 10,
    });
    if (signal) anomalies.push(signal);
  }

  anomalies.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
  return {
    projectId,
    baselineDays,
    currentDate,
    generatedAt: new Date(now).toISOString(),
    anomalies: anomalies.slice(0, 25),
    sources: { errors: errors.available, traffic: traffic.available, downloads: downloads.available, revenue: revenue.available },
    caveats: [
      `Yesterday is compared with the preceding ${baselineDays} completed UTC days; today's partial data is excluded.`,
      "Signals use z-scores with a 2.5σ threshold and minimum-volume guardrails. They are indicators, not forecasts.",
      "Revenue stays separated by currency. Download totals combine tracked versions within each registry source.",
      "Download anomalies are suppressed unless the selected source has a snapshot for every baseline and current day; missing snapshots are unknown, not zero.",
    ],
  };
}
