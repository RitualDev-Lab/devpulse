# `devpulse-rb` — Deprecated

> **Status: DEPRECATED** (Supported until **2027-06-30**, then scheduled for removal.)

This Ruby wrapper SDK is superseded by DevPulse's standard ingest endpoints:

- **Errors & Crashes:** Official Sentry Ruby SDK (`sentry-ruby`) pointing to `/api/v1/sentry/<projectId>/envelope`
- **Traces & Logs:** Official OpenTelemetry Ruby SDK (`opentelemetry-exporter-otlp`) pointing to `/api/v1/ingest/otlp/traces` and `/api/v1/loki/api/v1/push`
- **Feature Flags & Feedback:** Standard HTTP calls to `GET /api/v1/flags/evaluate` and `POST /api/v1/feedback`

See [packages/README.md](../README.md) for the full SDK status and migration guide.
