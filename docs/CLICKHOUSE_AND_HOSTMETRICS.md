# ClickHouse Scale Mode, Postgres RLS & OTel `hostmetrics`

## 1. Selecting Runtime Storage (`edge` vs `lean` vs `scale`)
- **`edge` (Default):** `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` for Cloudflare Workers & single-node Docker Compose.
- **`lean` (Single-VPC Enterprise):** `DEVPULSE_STORAGE_MODE=lean` + `POSTGRES_DATABASE_URL`. Boots natively on PostgreSQL 16 via `src/db/postgres-oltp.ts` with automatic `FORCE ROW LEVEL SECURITY` (`app.current_org_id`).
- **`scale` (High-Volume OLAP):** `DEVPULSE_STORAGE_MODE=scale` + `POSTGRES_DATABASE_URL` + `CLICKHOUSE_URL`. Dual-writes `unified_events`, `error_events`, and `otel_spans` to ClickHouse and routes trace, log, engagement, and `readonly=1` SQL Explorer reads to ClickHouse.

```bash
DEVPULSE_STORAGE_MODE=scale docker compose --profile scale up -d
```

## 2. OpenTelemetry Collector `hostmetrics` Receiver
Send infrastructure CPU, memory, disk, and container metrics to `POST /api/v1/ingest/otlp/metrics`:
```yaml
receivers:
  hostmetrics:
    collection_interval: 30s
    scrapers: { cpu: {}, memory: {}, disk: {}, network: {} }

exporters:
  otlphttp/devpulse:
    metrics_endpoint: https://devpulse.ritualdev.in/api/v1/ingest/otlp/metrics
    headers:
      Authorization: "Bearer ${DEVPULSE_API_KEY}"

service:
  pipelines:
    metrics:
      receivers: [hostmetrics]
      exporters: [otlphttp/devpulse]
```
View node utilization in **Traces → Infrastructure (hostmetrics)**.
