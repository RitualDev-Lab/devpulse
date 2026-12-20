export type SdkConsolidationStatus = "active" | "kept" | "deprecated";

export interface SdkPackageCatalogEntry {
  directory: string;
  packageName: string;
  ecosystem: string;
  status: SdkConsolidationStatus;
  extraFeatures: string;
  standardSentrySdk: string;
  standardOtelSdk: string;
  supportWindowEnds?: string;
}

export const SDK_DEPRECATION_SUPPORT_WINDOW_END = "2027-06-30";

export const SDK_PACKAGE_CATALOG: readonly SdkPackageCatalogEntry[] = [
  {
    directory: "devpulse-js",
    packageName: "@ritualdev-lab/devpulse-js",
    ecosystem: "npm (Browser / Node / Edge)",
    status: "active",
    extraFeatures: "Feature Flags, User Feedback, <2 KB RUM & Core Web Vitals",
    standardSentrySdk: "@sentry/nextjs / @sentry/node",
    standardOtelSdk: "@opentelemetry/sdk-node + exporter-trace-otlp-http",
  },
  {
    directory: "devpulse-next",
    packageName: "@ritualdev-lab/devpulse-next",
    ecosystem: "npm (Next.js App Router)",
    status: "active",
    extraFeatures: "next.config source-map wrapper, release env injection, instrumentation hooks",
    standardSentrySdk: "@sentry/nextjs",
    standardOtelSdk: "@vercel/otel / @opentelemetry/sdk-node",
  },
  {
    directory: "devpulse-react-native",
    packageName: "@ritualdev-lab/devpulse-react-native",
    ecosystem: "npm (React Native / Expo)",
    status: "active",
    extraFeatures: "Hermes bytecode frames, Expo Config Plugin (app.plugin.js), offline MMKV/AsyncStorage queue",
    standardSentrySdk: "@sentry/react-native",
    standardOtelSdk: "@opentelemetry/sdk-trace-web + exporter-trace-otlp-http",
  },
  {
    directory: "devpulse-mcp",
    packageName: "@ritualdev-lab/devpulse-mcp",
    ecosystem: "npm (Model Context Protocol)",
    status: "active",
    extraFeatures: "AI agent MCP tool server (projects, crashes, logs, analytics, sync)",
    standardSentrySdk: "N/A (MCP server)",
    standardOtelSdk: "POST /api/v1/mcp",
  },
  {
    directory: "devpulse-py",
    packageName: "devpulse-sdk",
    ecosystem: "PyPI (Python)",
    status: "kept",
    extraFeatures: "Feature Flags, Feedback, devpulse-upload symbol CLI, PEP 561 py.typed",
    standardSentrySdk: "sentry-sdk",
    standardOtelSdk: "opentelemetry-sdk + opentelemetry-exporter-otlp-proto-http",
  },
  {
    directory: "devpulse-rs",
    packageName: "devpulse-sdk",
    ecosystem: "Crates.io (Rust)",
    status: "kept",
    extraFeatures: "Release tagging, custom telemetry metrics, and panic-to-release correlation",
    standardSentrySdk: "sentry",
    standardOtelSdk: "opentelemetry-otlp",
  },
  {
    directory: "devpulse-go",
    packageName: "github.com/RitualDev-Lab/devpulse-go",
    ecosystem: "Go Modules",
    status: "deprecated",
    extraFeatures: "Duplicate transport wrapper — superseded by standard SDKs",
    standardSentrySdk: "github.com/getsentry/sentry-go",
    standardOtelSdk: "go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp",
    supportWindowEnds: SDK_DEPRECATION_SUPPORT_WINDOW_END,
  },
  {
    directory: "devpulse-jvm",
    packageName: "in.ritualdev:devpulse-jvm",
    ecosystem: "Maven (JVM / Android)",
    status: "deprecated",
    extraFeatures: "Duplicate transport wrapper — superseded by standard SDKs",
    standardSentrySdk: "io.sentry:sentry / io.sentry:sentry-android",
    standardOtelSdk: "io.opentelemetry:opentelemetry-exporter-otlp",
    supportWindowEnds: SDK_DEPRECATION_SUPPORT_WINDOW_END,
  },
  {
    directory: "devpulse-php",
    packageName: "ritualdev/devpulse",
    ecosystem: "Packagist (PHP)",
    status: "deprecated",
    extraFeatures: "Duplicate transport wrapper — superseded by standard SDKs",
    standardSentrySdk: "sentry/sentry",
    standardOtelSdk: "open-telemetry/exporter-otlp",
    supportWindowEnds: SDK_DEPRECATION_SUPPORT_WINDOW_END,
  },
  {
    directory: "devpulse-rb",
    packageName: "devpulse-rb",
    ecosystem: "RubyGems (Ruby)",
    status: "deprecated",
    extraFeatures: "Duplicate transport wrapper — superseded by standard SDKs",
    standardSentrySdk: "sentry-ruby",
    standardOtelSdk: "opentelemetry-exporter-otlp",
    supportWindowEnds: SDK_DEPRECATION_SUPPORT_WINDOW_END,
  },
  {
    directory: "devpulse-cpp",
    packageName: "devpulse-cpp",
    ecosystem: "Conan / vcpkg (C / C++)",
    status: "deprecated",
    extraFeatures: "Duplicate transport wrapper — superseded by standard SDKs",
    standardSentrySdk: "sentry-native",
    standardOtelSdk: "opentelemetry-cpp",
    supportWindowEnds: SDK_DEPRECATION_SUPPORT_WINDOW_END,
  },
  {
    directory: "devpulse_flutter",
    packageName: "devpulse_flutter",
    ecosystem: "pub.dev (Flutter / Dart)",
    status: "deprecated",
    extraFeatures: "Duplicate transport wrapper — superseded by standard SDKs",
    standardSentrySdk: "sentry_flutter",
    standardOtelSdk: "opentelemetry (Dart OTLP/HTTP)",
    supportWindowEnds: SDK_DEPRECATION_SUPPORT_WINDOW_END,
  },
  {
    directory: "DevPulse.Sdk",
    packageName: "DevPulse.Sdk",
    ecosystem: "NuGet (.NET / C#)",
    status: "deprecated",
    extraFeatures: "Duplicate transport wrapper — superseded by standard SDKs",
    standardSentrySdk: "Sentry",
    standardOtelSdk: "OpenTelemetry.Exporter.OpenTelemetryProtocol",
    supportWindowEnds: SDK_DEPRECATION_SUPPORT_WINDOW_END,
  },
  {
    directory: "DevPulseSwift",
    packageName: "DevPulseSwift",
    ecosystem: "SwiftPM (iOS / macOS)",
    status: "deprecated",
    extraFeatures: "Duplicate transport wrapper — superseded by standard SDKs",
    standardSentrySdk: "sentry-cocoa",
    standardOtelSdk: "opentelemetry-swift",
    supportWindowEnds: SDK_DEPRECATION_SUPPORT_WINDOW_END,
  },
];
