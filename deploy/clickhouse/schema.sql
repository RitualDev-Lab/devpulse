-- DevPulse ClickHouse OLAP Schema (Enterprise `scale` mode)
-- Designed for org-scoped analytical partitioning & 365+ day retention at high volume.

CREATE TABLE IF NOT EXISTS unified_events (
  organization_id String,
  project_id LowCardinality(String),
  event_id String,
  kind LowCardinality(String),
  name String,
  route String DEFAULT '',
  country LowCardinality(FixedString(2)) DEFAULT 'XX',
  duration_ms Float64 DEFAULT 0,
  amount_minor Int64 DEFAULT 0,
  currency LowCardinality(String) DEFAULT '',
  created_at DateTime64(3, 'UTC')
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(created_at)
ORDER BY (organization_id, project_id, kind, created_at, event_id);

CREATE TABLE IF NOT EXISTS error_events (
  organization_id String,
  project_id LowCardinality(String),
  id String,
  error_name String,
  message String,
  runtime LowCardinality(String),
  environment LowCardinality(String),
  version String,
  country_code LowCardinality(String) DEFAULT '',
  impact_score UInt32 DEFAULT 0,
  created_at DateTime64(3, 'UTC')
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(created_at)
ORDER BY (organization_id, project_id, environment, created_at, id);

CREATE TABLE IF NOT EXISTS otel_spans (
  organization_id String,
  project_id LowCardinality(String),
  trace_id String,
  span_id String,
  parent_span_id String DEFAULT '',
  service_name LowCardinality(String),
  operation_name String,
  status_code LowCardinality(String),
  duration_ms Float64,
  start_time DateTime64(3, 'UTC')
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(start_time)
ORDER BY (organization_id, project_id, service_name, start_time, trace_id, span_id);
