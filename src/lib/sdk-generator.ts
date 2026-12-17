/**
 * DevPulse Client SDK Generators
 * Standard Ingest architecture:
 *   1. Errors & Crashes  -> Official Sentry SDK (/api/v1/sentry/[projectId]/envelope)
 *   2. Traces & Logs     -> Official OpenTelemetry SDK (/api/v1/ingest/otlp/traces + Loki push)
 *   3. Flags & Feedback  -> Minimal DevPulse SDK (/api/v1/flags/evaluate + /api/v1/feedback)
 */
import { PUBLIC_APP_URL } from "@/lib/config/app-url";

export type StandardIngestPlatformId =
  | "web"
  | "node"
  | "python"
  | "jvm"
  | "android"
  | "dotnet"
  | "go"
  | "rust"
  | "flutter"
  | "swift"
  | "php"
  | "ruby"
  | "cpp";

export interface StandardPlatformMeta {
  id: StandardIngestPlatformId;
  label: string;
  sentryPackage: string;
  otelPackage: string;
  flagsFeedbackSdk: string;
  e2eVerified: boolean;
  verificationMethod: string;
}

export const VERIFIED_SUPPORT_PLATFORMS: readonly StandardPlatformMeta[] = [
  {
    id: "web",
    label: "Browser / Next.js",
    sentryPackage: "@sentry/nextjs",
    otelPackage: "@opentelemetry/sdk-trace-web + exporter-trace-otlp-http",
    flagsFeedbackSdk: "@ritualdev-lab/devpulse-js (flags & feedback)",
    e2eVerified: true,
    verificationMethod: "Node HTTP + SQLite E2E",
  },
  {
    id: "node",
    label: "Node.js",
    sentryPackage: "@sentry/node",
    otelPackage: "@opentelemetry/sdk-node + exporter-trace-otlp-http",
    flagsFeedbackSdk: "@ritualdev-lab/devpulse-js (flags & feedback)",
    e2eVerified: true,
    verificationMethod: "Node HTTP + SQLite E2E",
  },
  {
    id: "python",
    label: "Python",
    sentryPackage: "sentry-sdk",
    otelPackage: "opentelemetry-sdk + opentelemetry-exporter-otlp-proto-http",
    flagsFeedbackSdk: "devpulse-sdk (flags & feedback)",
    e2eVerified: true,
    verificationMethod: "Python 3 subprocess -> HTTP -> SQLite E2E",
  },
  {
    id: "jvm",
    label: "JVM (Java / Kotlin)",
    sentryPackage: "io.sentry:sentry",
    otelPackage: "io.opentelemetry:opentelemetry-sdk + exporter-otlp",
    flagsFeedbackSdk: "GET /api/v1/flags/evaluate & POST /api/v1/feedback",
    e2eVerified: true,
    verificationMethod: "javac + java HTTP -> SQLite E2E",
  },
  {
    id: "android",
    label: "Android (Kotlin / Java)",
    sentryPackage: "io.sentry:sentry-android",
    otelPackage: "io.opentelemetry.android:android-agent",
    flagsFeedbackSdk: "GET /api/v1/flags/evaluate & POST /api/v1/feedback",
    e2eVerified: true,
    verificationMethod: "Android SDK (android-37.0 + build-tools 36 d8) + HTTP E2E",
  },
  {
    id: "dotnet",
    label: ".NET / C#",
    sentryPackage: "Sentry",
    otelPackage: "OpenTelemetry.Exporter.OpenTelemetryProtocol",
    flagsFeedbackSdk: "GET /api/v1/flags/evaluate & POST /api/v1/feedback",
    e2eVerified: true,
    verificationMethod: "dotnet 11 C# HTTP -> SQLite E2E",
  },
];

export const PREVIEW_ONLY_PLATFORMS: readonly StandardPlatformMeta[] = [
  {
    id: "go",
    label: "Go",
    sentryPackage: "github.com/getsentry/sentry-go",
    otelPackage: "go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp",
    flagsFeedbackSdk: "GET /api/v1/flags/evaluate",
    e2eVerified: false,
    verificationMethod: "Preview snippet (Go toolchain not installed locally)",
  },
  {
    id: "rust",
    label: "Rust",
    sentryPackage: "sentry",
    otelPackage: "opentelemetry-otlp",
    flagsFeedbackSdk: "GET /api/v1/flags/evaluate",
    e2eVerified: false,
    verificationMethod: "Preview snippet (Cargo not installed locally)",
  },
  {
    id: "flutter",
    label: "Flutter / Dart",
    sentryPackage: "sentry_flutter",
    otelPackage: "opentelemetry (Dart OTLP/HTTP)",
    flagsFeedbackSdk: "devpulse_flutter (flags & feedback)",
    e2eVerified: false,
    verificationMethod: "Preview snippet (Flutter toolchain not installed locally)",
  },
  {
    id: "swift",
    label: "Swift (iOS / macOS)",
    sentryPackage: "sentry-cocoa",
    otelPackage: "opentelemetry-swift",
    flagsFeedbackSdk: "GET /api/v1/flags/evaluate",
    e2eVerified: false,
    verificationMethod: "Preview snippet (Swift toolchain not installed locally)",
  },
  {
    id: "php",
    label: "PHP",
    sentryPackage: "sentry/sentry",
    otelPackage: "open-telemetry/exporter-otlp",
    flagsFeedbackSdk: "GET /api/v1/flags/evaluate",
    e2eVerified: false,
    verificationMethod: "Preview snippet (PHP not installed locally)",
  },
  {
    id: "ruby",
    label: "Ruby",
    sentryPackage: "sentry-ruby",
    otelPackage: "opentelemetry-exporter-otlp",
    flagsFeedbackSdk: "GET /api/v1/flags/evaluate",
    e2eVerified: false,
    verificationMethod: "Preview snippet (Ruby not installed locally)",
  },
  {
    id: "cpp",
    label: "C / C++",
    sentryPackage: "sentry-native",
    otelPackage: "opentelemetry-cpp (otlp_http_exporter)",
    flagsFeedbackSdk: "libcurl -> /api/v1/flags/evaluate",
    e2eVerified: false,
    verificationMethod: "Preview snippet (C++ compiler not installed locally)",
  },
];

export const ALL_STANDARD_PLATFORMS: readonly StandardPlatformMeta[] = [
  ...VERIFIED_SUPPORT_PLATFORMS,
  ...PREVIEW_ONLY_PLATFORMS,
];

export interface StandardIngestSnippets {
  platform: StandardIngestPlatformId;
  label: string;
  e2eVerified: boolean;
  verificationMethod: string;
  sentryEnvelopeUrl: string;
  otlpTracesUrl: string;
  lokiLogsUrl: string;
  sentryErrorsSnippet: string;
  otelTracesLogsSnippet: string;
  devpulseFlagsFeedbackSnippet: string;
}

export function getStandardIngestSnippets(
  platform: StandardIngestPlatformId | string,
  options: {
    apiKey: string;
    projectId?: string;
    endpoint?: string;
  }
): StandardIngestSnippets {
  const endpoint = (options.endpoint || PUBLIC_APP_URL).replace(/\/+$/, "");
  const projectId = (options.projectId || "YOUR_PROJECT_ID").trim() || "YOUR_PROJECT_ID";
  const apiKey = options.apiKey;
  const parsedUrl = (() => {
    try {
      return new URL(endpoint);
    } catch {
      return new URL("https://devpulse.ritualdev.in");
    }
  })();

  const sentryEnvelopeUrl = `${endpoint}/api/v1/sentry/${projectId}/envelope`;
  const sentryDsn = `${parsedUrl.protocol}//${apiKey}@${parsedUrl.host}/${projectId}`;
  const otlpTracesUrl = `${endpoint}/api/v1/ingest/otlp/traces`;
  const lokiLogsUrl = `${endpoint}/api/v1/loki/api/v1/push`;

  const resolvedId = (
    ALL_STANDARD_PLATFORMS.some((p) => p.id === platform) ? platform : "node"
  ) as StandardIngestPlatformId;
  const meta =
    ALL_STANDARD_PLATFORMS.find((p) => p.id === resolvedId) || VERIFIED_SUPPORT_PLATFORMS[0];

  const devpulseJsFlags = `// DevPulse SDK kept strictly for Feature Flags & Feedback
// npm install @ritualdev-lab/devpulse-js
const res = await fetch("${endpoint}/api/v1/flags/evaluate?userId=usr_123", {
  headers: { Authorization: "Bearer ${apiKey}" },
});
const { flags, variants } = await res.json();

await fetch("${endpoint}/api/v1/feedback", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: "Bearer ${apiKey}" },
  body: JSON.stringify({
    projectSlug: "${projectId}",
    title: "Dark mode contrast feedback",
    description: "Captured via lightweight feedback trigger",
    category: "improvement",
  }),
});`;

  const devpulseHttpFlags = `# Feature Flags & Feedback (DevPulse endpoints only — use Sentry & OTel for errors/traces/logs)
curl -H "Authorization: Bearer ${apiKey}" \\
  "${endpoint}/api/v1/flags/evaluate?userId=usr_123"

curl -X POST "${endpoint}/api/v1/feedback" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${apiKey}" \\
  -d '{"projectSlug":"${projectId}","title":"Feature request","description":"Details...","category":"feature"}'`;

  switch (resolvedId) {
    case "web":
      return {
        platform: resolvedId,
        label: meta.label,
        e2eVerified: meta.e2eVerified,
        verificationMethod: meta.verificationMethod,
        sentryEnvelopeUrl,
        otlpTracesUrl,
        lokiLogsUrl,
        sentryErrorsSnippet: `// 1. Standard Sentry Browser / Next.js SDK -> DevPulse Sentry Envelope Endpoint
// npm install @sentry/nextjs
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: "${sentryDsn}",
  tunnel: "${sentryEnvelopeUrl}",
  tracesSampleRate: 0.1,
  release: "v1.0.2",
});`,
        otelTracesLogsSnippet: `// 2. OpenTelemetry OTLP Web Tracer + Loki Logs
// npm install @opentelemetry/sdk-trace-web @opentelemetry/exporter-trace-otlp-http
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { WebTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-web";

const provider = new WebTracerProvider();
provider.addSpanProcessor(
  new BatchSpanProcessor(
    new OTLPTraceExporter({
      url: "${otlpTracesUrl}",
      headers: { Authorization: "Bearer ${apiKey}" },
    })
  )
);
provider.register();
// Ship logs directly -> POST ${lokiLogsUrl}`,
        devpulseFlagsFeedbackSnippet: devpulseJsFlags,
      };

    case "node":
      return {
        platform: resolvedId,
        label: meta.label,
        e2eVerified: meta.e2eVerified,
        verificationMethod: meta.verificationMethod,
        sentryEnvelopeUrl,
        otlpTracesUrl,
        lokiLogsUrl,
        sentryErrorsSnippet: `// 1. Official Sentry Node SDK (routes envelopes to DevPulse)
// npm install @sentry/node
import * as Sentry from "@sentry/node";

Sentry.init({
  dsn: "${sentryDsn}",
  release: "v1.0.2",
  transport: (opts) =>
    Sentry.makeNodeTransport({ ...opts, url: "${sentryEnvelopeUrl}" }),
});`,
        otelTracesLogsSnippet: `// 2. Official OpenTelemetry Node SDK (Traces -> OTLP, Logs -> Loki Push)
// npm install @opentelemetry/sdk-node @opentelemetry/exporter-trace-otlp-http
import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";

const sdk = new NodeSDK({
  serviceName: "${projectId}",
  traceExporter: new OTLPTraceExporter({
    url: "${otlpTracesUrl}",
    headers: { Authorization: "Bearer ${apiKey}" },
  }),
});
sdk.start();
// Ship logs directly to ${lokiLogsUrl}`,
        devpulseFlagsFeedbackSnippet: devpulseJsFlags,
      };

    case "python":
      return {
        platform: resolvedId,
        label: meta.label,
        e2eVerified: meta.e2eVerified,
        verificationMethod: meta.verificationMethod,
        sentryEnvelopeUrl,
        otlpTracesUrl,
        lokiLogsUrl,
        sentryErrorsSnippet: `# 1. Official Sentry Python SDK -> DevPulse Envelope Endpoint
# pip install sentry-sdk
import sentry_sdk

sentry_sdk.init(
    dsn="${sentryDsn}",
    release="v1.0.2",
    # For DevPulse custom path, forward envelopes via HTTP transport to:
    # ${sentryEnvelopeUrl}
)`,
        otelTracesLogsSnippet: `# 2. Official OpenTelemetry Python SDK -> DevPulse OTLP
# pip install opentelemetry-sdk opentelemetry-exporter-otlp-proto-http
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

provider = TracerProvider()
provider.add_span_processor(
    BatchSpanProcessor(
        OTLPSpanExporter(
            endpoint="${otlpTracesUrl}",
            headers={"Authorization": "Bearer ${apiKey}"},
        )
    )
)
trace.set_tracer_provider(provider)
# Ship structured logs -> POST ${lokiLogsUrl}`,
        devpulseFlagsFeedbackSnippet: `# 3. DevPulse SDK — Feature Flags & Feedback ONLY
# pip install httpx
import httpx

flags = httpx.get(
    "${endpoint}/api/v1/flags/evaluate",
    params={"userId": "usr_123"},
    headers={"Authorization": "Bearer ${apiKey}"},
).json()`,
      };

    case "jvm":
      return {
        platform: resolvedId,
        label: meta.label,
        e2eVerified: meta.e2eVerified,
        verificationMethod: meta.verificationMethod,
        sentryEnvelopeUrl,
        otlpTracesUrl,
        lokiLogsUrl,
        sentryErrorsSnippet: `// 1. Official Sentry Java SDK -> DevPulse Envelope Endpoint
// Maven: io.sentry:sentry:7+
import io.sentry.Sentry;

Sentry.init(options -> {
  options.setDsn("${sentryDsn}");
  options.setRelease("v1.0.2");
});
// Envelope ingest target: ${sentryEnvelopeUrl}`,
        otelTracesLogsSnippet: `// 2. Official OpenTelemetry Java SDK -> DevPulse OTLP HTTP
// Maven: io.opentelemetry:opentelemetry-exporter-otlp
import io.opentelemetry.exporter.otlp.http.trace.OtlpHttpSpanExporter;

OtlpHttpSpanExporter exporter = OtlpHttpSpanExporter.builder()
  .setEndpoint("${otlpTracesUrl}")
  .addHeader("Authorization", "Bearer ${apiKey}")
  .build();
// Ship logs -> POST ${lokiLogsUrl}`,
        devpulseFlagsFeedbackSnippet: devpulseHttpFlags,
      };

    case "android":
      return {
        platform: resolvedId,
        label: meta.label,
        e2eVerified: meta.e2eVerified,
        verificationMethod: meta.verificationMethod,
        sentryEnvelopeUrl,
        otlpTracesUrl,
        lokiLogsUrl,
        sentryErrorsSnippet: `// 1. Official Sentry Android SDK (build.gradle.kts: io.sentry:sentry-android:7.+)
import io.sentry.android.core.SentryAndroid

SentryAndroid.init(applicationContext) { options ->
  options.dsn = "${sentryDsn}"
  options.release = "android@1.0.2"
  options.isEnableNdk = true
}
// Target envelope endpoint: ${sentryEnvelopeUrl}`,
        otelTracesLogsSnippet: `// 2. Official OpenTelemetry Android Agent -> DevPulse OTLP
// implementation("io.opentelemetry.android:android-agent:0.10.0-alpha")
// Configure OTLP HTTP span exporter endpoint:
//   ${otlpTracesUrl}
// Header: Authorization: Bearer ${apiKey}
// Structured Android logs -> POST ${lokiLogsUrl}`,
        devpulseFlagsFeedbackSnippet: `// 3. Feature Flags & In-App Feedback on Android -> DevPulse REST
val req = okhttp3.Request.Builder()
  .url("${endpoint}/api/v1/flags/evaluate?userId=" + androidId)
  .header("Authorization", "Bearer ${apiKey}")
  .build()`,
      };

    case "dotnet":
      return {
        platform: resolvedId,
        label: meta.label,
        e2eVerified: meta.e2eVerified,
        verificationMethod: meta.verificationMethod,
        sentryEnvelopeUrl,
        otlpTracesUrl,
        lokiLogsUrl,
        sentryErrorsSnippet: `// 1. Official Sentry .NET SDK (dotnet add package Sentry)
using Sentry;

SentrySdk.Init(options => {
  options.Dsn = "${sentryDsn}";
  options.Release = "v1.0.2";
});
// Envelope ingest endpoint: ${sentryEnvelopeUrl}`,
        otelTracesLogsSnippet: `// 2. Official OpenTelemetry .NET SDK (dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol)
using OpenTelemetry;
using OpenTelemetry.Trace;

using var tracerProvider = Sdk.CreateTracerProviderBuilder()
  .AddOtlpExporter(opt => {
    opt.Endpoint = new Uri("${otlpTracesUrl}");
    opt.Headers = "Authorization=Bearer ${apiKey}";
    opt.Protocol = OpenTelemetry.Exporter.OtlpExportProtocol.HttpProtobuf;
  })
  .Build();
// Ship structured logs -> POST ${lokiLogsUrl}`,
        devpulseFlagsFeedbackSnippet: devpulseHttpFlags,
      };

    default:
      return {
        platform: resolvedId,
        label: meta.label,
        e2eVerified: meta.e2eVerified,
        verificationMethod: meta.verificationMethod,
        sentryEnvelopeUrl,
        otlpTracesUrl,
        lokiLogsUrl,
        sentryErrorsSnippet: `# Official ${meta.sentryPackage} (Errors & Crashes -> DevPulse Sentry Envelope)
# DSN: ${sentryDsn}
# Envelope endpoint: ${sentryEnvelopeUrl}`,
        otelTracesLogsSnippet: `# Official ${meta.otelPackage} (Traces & Logs -> DevPulse OTLP / Loki)
export OTEL_EXPORTER_OTLP_TRACES_ENDPOINT="${otlpTracesUrl}"
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer ${apiKey}"
# Logs endpoint: ${lokiLogsUrl}`,
        devpulseFlagsFeedbackSnippet: devpulseHttpFlags,
      };
  }
}

export function getPythonSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `# Install official zero-dependency SDK:
// pip install devpulse-sdk

import devpulse_sdk

devpulse_sdk.init(
    api_key="${apiKey}",
    endpoint="${hostUrl}",
    release="v1.0.0",
    attach_logging=True,  # Captures breadcrumbs + offline retries
)

devpulse_sdk.add_breadcrumb(category="custom", message="Worker booted")
`;
}

export function getNodeSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `// Install official SDK: npm install @ritualdev-lab/devpulse-js
import { init, addBreadcrumb, trackEvent } from "@ritualdev-lab/devpulse-js";

init({
  apiKey: "${apiKey}",
  endpoint: "${hostUrl}",
  release: "v1.0.0",
  commitSha: process.env.GIT_COMMIT_SHA,
});

addBreadcrumb({ category: "custom", level: "info", message: "Service ready" });
trackEvent("app_launch");
`;
}

export function getRustSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `// Official Rust crate: cargo add devpulse-sdk
use devpulse_sdk::{DevPulseClient, DevPulseConfig};

pub fn init_devpulse() -> DevPulseClient {
    let pulse = DevPulseClient::new(DevPulseConfig {
        api_key: "${apiKey}".into(),
        endpoint: "${hostUrl}".into(),
        release: Some("v1.0.0".into()),
        scrub_pii: true,
        ..Default::default()
    });
    pulse.clone().install_panic_hook();
    pulse.add_breadcrumb("custom", "info", "Worker booted");
    pulse
}
`;
}

export function getCliSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `# Send a runtime crash or heavy terminal dump from any CLI / CI script
curl -X POST "${hostUrl}/api/v1/event" \\
  -H "Content-Type: application/json" \\
  -d '{
    "apiKey": "${apiKey}",
    "errorName": "CLIFatalExit",
    "message": "Command exited with non-zero status",
    "runtime": "cli",
    "os": "'$(uname -s)' '$(uname -m)'",
    "stackTrace": "Full stderr/stack trace payload (>4KB auto-offloads to Cloudflare R2)"
  }'
`;
}

export function getWebAppSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `// npm install @ritualdev-lab/devpulse-js
// Captures HTTP/DOM breadcrumbs, offline retries, release sessions & source maps
import { init } from "@ritualdev-lab/devpulse-js";

init({
  apiKey: "${apiKey}",
  endpoint: "${hostUrl}",
  release: "v1.0.0",
});

// CI Source Map & SymCache upload:
// npx @ritualdev-lab/devpulse-cli upload-sourcemaps --key ${apiKey} --release v1.0.0 --dir ./dist
`;
}

export function getGoSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `// go get github.com/RitualDev-Lab/devpulse-go
import devpulse "github.com/RitualDev-Lab/devpulse-go"

pulse := devpulse.New(devpulse.Config{
    APIKey:   "${apiKey}",
    Endpoint: "${hostUrl}",
    Release:  "v1.0.0",
    ScrubPII: true,
})
// Use pulse.RecoverMiddleware(mux), pulse.TrackMetric("active_jobs", 42), pulse.SendOTLPSpan(...)
`;
}

export function getDotnetSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `// dotnet add package DevPulse.Sdk
using DevPulse;

var pulse = new DevPulseClient(new DevPulseOptions("${apiKey}", "${hostUrl}", Release: "1.0.0"));
pulse.AttachGlobalHandlers();
pulse.AddBreadcrumb("http", "info", "ASP.NET Core booted");
`;
}

export function getJvmSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `// Maven: in.ritualdev:devpulse-jvm:1.0.0 (Spring Boot / Ktor / Android)
import in.ritualdev.devpulse.DevPulseClient;

var pulse = new DevPulseClient("${apiKey}", "${hostUrl}", "1.0.0", "proguard-v1", true);
pulse.installUncaughtHandler();
pulse.addBreadcrumb("lifecycle", "info", "JVM service started");
`;
}

export function getPhpSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `<?php
// composer require ritualdev/devpulse
$pulse = new \\DevPulse\\Client('${apiKey}', '${hostUrl}', '1.0.0');
$pulse->registerHandlers();
$pulse->addBreadcrumb('http', 'info', 'Laravel / Symfony booted');
`;
}

export function getSwiftSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `// Swift Package Manager: DevPulseSwift (iOS / macOS / tvOS / Vapor)
import DevPulseSwift

DevPulseSwift.shared.configure(apiKey: "${apiKey}", endpoint: "${hostUrl}", release: "1.0.0")
DevPulseSwift.shared.addBreadcrumb(category: "app", message: "Launched")
`;
}

export function getCppSnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `// Conan / vcpkg: devpulse-cpp (packages/devpulse-cpp/include/devpulse.hpp)
#include "devpulse.hpp"

devpulse::Client pulse({ "${apiKey}", "${hostUrl}", "1.0.0", true });
pulse.add_breadcrumb("engine", "info", "Worker initialized");
`;
}

export function getRubySnippet(apiKey: string, hostUrl = `${PUBLIC_APP_URL}`): string {
  return `# gem install devpulse-rb (Rails / Sinatra / Sidekiq / Rack)
require "devpulse"

pulse = DevPulse::Client.new(api_key: "${apiKey}", endpoint: "${hostUrl}", release: "1.0.0")
# Rails: config.middleware.use DevPulse::RackMiddleware, pulse
pulse.track_metric("active_jobs", 42)
`;
}
