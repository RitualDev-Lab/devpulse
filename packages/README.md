# DevPulse SDK Packages (`packages/`)

DevPulse standardizes runtime observability onto two industry-standard protocols:
- **Errors & Crashes:** Official **Sentry SDKs** → `POST /api/v1/sentry/<projectId>/envelope`
- **Traces & Logs:** Official **OpenTelemetry SDKs** → `POST /api/v1/ingest/otlp/traces` and `POST /api/v1/loki/api/v1/push`
- **Feature Flags & Feedback:** DevPulse REST API (`GET /api/v1/flags/evaluate`, `POST /api/v1/feedback`) and our active/kept packages where extra platform capabilities live.

*(For CI source-map uploads, DWARF `SymCache`, and SLO release gates, see `../cli` (`@ritualdev-lab/devpulse-cli`), which remains **active**.)*

---

## Package Status Matrix (14 Packages)

| Directory | Package Name | Ecosystem | Status | Scope / Standard Migration Target | Support Window |
| --- | --- | --- | --- | --- | --- |
| [`devpulse-js`](./devpulse-js) | `@ritualdev-lab/devpulse-js` | npm (Browser / Node / Edge) | **active** | Feature Flags, Feedback, `<2 KB` RUM & Web Vitals | Ongoing |
| [`devpulse-next`](./devpulse-next) | `@ritualdev-lab/devpulse-next` | npm (Next.js App Router) | **active** | `withDevPulseConfig` source-map wrapper & instrumentation hooks | Ongoing |
| [`devpulse-react-native`](./devpulse-react-native) | `@ritualdev-lab/devpulse-react-native` | npm (React Native / Expo) | **active** | Hermes bytecode stacks, Expo Config Plugin (`app.plugin.js`), offline MMKV/AsyncStorage queue | Ongoing |
| [`devpulse-mcp`](./devpulse-mcp) | `@ritualdev-lab/devpulse-mcp` | npm (MCP Server) | **active** | AI agent MCP tool bridge for projects, crashes, logs & sync | Ongoing |
| [`devpulse-py`](./devpulse-py) | `devpulse-sdk` | PyPI (Python) | **kept** | Feature Flags, Feedback, `devpulse-upload` CLI, PEP 561 `py.typed` *(use `sentry-sdk` + `opentelemetry-sdk` for new crash/trace pipelines)* | Ongoing |
| [`devpulse-rs`](./devpulse-rs) | `devpulse-sdk` | Crates.io (Rust) | **kept** | Release health, custom metrics & DWARF correlation *(use `sentry` + `opentelemetry-otlp` for standard crashes/traces)* | Ongoing |
| [`devpulse-go`](./devpulse-go) | `github.com/RitualDev-Lab/devpulse-go` | Go Modules | **deprecated** | Migrate to `github.com/getsentry/sentry-go` + OpenTelemetry Go SDK | Until **2027-06-30** |
| [`devpulse-jvm`](./devpulse-jvm) | `in.ritualdev:devpulse-jvm` | Maven (Java / Kotlin / Android) | **deprecated** | Migrate to `io.sentry:sentry` / `io.sentry:sentry-android` + OpenTelemetry Java/Android SDK | Until **2027-06-30** |
| [`devpulse-php`](./devpulse-php) | `ritualdev/devpulse` | Packagist (PHP) | **deprecated** | Migrate to `sentry/sentry` + `open-telemetry/exporter-otlp` | Until **2027-06-30** |
| [`devpulse-rb`](./devpulse-rb) | `devpulse-rb` | RubyGems (Ruby) | **deprecated** | Migrate to `sentry-ruby` + `opentelemetry-exporter-otlp` | Until **2027-06-30** |
| [`devpulse-cpp`](./devpulse-cpp) | `devpulse-cpp` | Conan / vcpkg (C / C++) | **deprecated** | Migrate to `sentry-native` + `opentelemetry-cpp` | Until **2027-06-30** |
| [`devpulse_flutter`](./devpulse_flutter) | `devpulse_flutter` | pub.dev (Flutter / Dart) | **deprecated** | Migrate to `sentry_flutter` + OpenTelemetry Dart | Until **2027-06-30** |
| [`DevPulse.Sdk`](./DevPulse.Sdk) | `DevPulse.Sdk` | NuGet (.NET / C#) | **deprecated** | Migrate to `Sentry` + `OpenTelemetry.Exporter.OpenTelemetryProtocol` | Until **2027-06-30** |
| [`DevPulseSwift`](./DevPulseSwift) | `DevPulseSwift` | SwiftPM (iOS / macOS) | **deprecated** | Migrate to `sentry-cocoa` + `opentelemetry-swift` | Until **2027-06-30** |

---

## Deprecation & Removal Policy

- Deprecated packages are **not removed immediately**; existing consumers remain supported and security-patched through **2027-06-30**.
- After **2027-06-30**, deprecated wrapper directories may be archived/removed from `packages/`.
- For **Feature Flags** and **User Feedback**, call DevPulse's HTTP endpoints directly from any language:
  - `GET /api/v1/flags/evaluate?userId=<id>` with `Authorization: Bearer <DEVPULSE_API_KEY>`
  - `POST /api/v1/feedback` with `Authorization: Bearer <DEVPULSE_API_KEY>`
- See [Setup Docs (`/docs`)](../src/app/docs/page.tsx) and [Standard Ingest Snippets](../src/lib/sdk-generator.ts) for copy-paste migration configurations.
