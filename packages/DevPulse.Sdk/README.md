# `DevPulse.Sdk` (.NET) — Deprecated

> **Status: DEPRECATED** (Supported until **2027-06-30**, then scheduled for removal.)

This .NET wrapper SDK is superseded by DevPulse's standard ingest endpoints:

- **Errors & Crashes:** Official Sentry .NET SDK (`Sentry` on NuGet) pointing to `/api/v1/sentry/<projectId>/envelope`
- **Traces & Logs:** Official OpenTelemetry .NET SDK (`OpenTelemetry.Exporter.OpenTelemetryProtocol`) pointing to `/api/v1/ingest/otlp/traces` and `/api/v1/loki/api/v1/push`
- **Feature Flags & Feedback:** Standard `HttpClient` requests to `GET /api/v1/flags/evaluate` and `POST /api/v1/feedback`

See [packages/README.md](../README.md) for the full SDK status and migration guide.
