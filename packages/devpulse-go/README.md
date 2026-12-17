# `devpulse-go` — Deprecated

> **Status: DEPRECATED** (Supported until **2027-06-30**, then scheduled for removal.)

This wrapper SDK is superseded by DevPulse's standard ingest endpoints so Go services only rely on battle-tested upstream SDKs:

- **Errors & Crashes:** Official Sentry Go SDK (`github.com/getsentry/sentry-go`) pointing to `/api/v1/sentry/<projectId>/envelope`
- **Traces & Logs:** Official OpenTelemetry Go SDK (`go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp`) pointing to `/api/v1/ingest/otlp/traces` and `/api/v1/loki/api/v1/push`
- **Feature Flags & Feedback:** Standard HTTP calls to `GET /api/v1/flags/evaluate` and `POST /api/v1/feedback`

See [packages/README.md](../README.md) for the full SDK status and migration guide.
