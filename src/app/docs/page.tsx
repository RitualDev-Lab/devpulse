import type { Metadata } from "next";
import Link from "next/link";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { ArrowLeft, BookOpen, CheckCircle2, ShieldCheck, Terminal } from "lucide-react";
import {
  VERIFIED_SUPPORT_PLATFORMS,
  PREVIEW_ONLY_PLATFORMS,
  getStandardIngestSnippets,
} from "@/lib/sdk-generator";

export const metadata: Metadata = {
  title: "SDKs, CLI & MCP Quickstarts | DevPulse Docs",
  description:
    "Official SSR quickstarts for @ritualdev-lab/devpulse-cli, @ritualdev-lab/devpulse-js, @ritualdev-lab/devpulse-next, @ritualdev-lab/devpulse-mcp, devpulse-sdk (Python & Rust), Core Web Vitals RUM, and SLSA/Sigstore verification.",
  alternates: {
    canonical: "/docs",
  },
};

interface QuickstartBlock {
  id: string;
  packageName: string;
  registry: string;
  installCmd: string;
  summary: string;
  snippet: string;
  highlights: string[];
}

const QUICKSTARTS: QuickstartBlock[] = [
  {
    id: "devpulse-cli",
    packageName: "@ritualdev-lab/devpulse-cli",
    registry: "npm",
    installCmd: "npx @ritualdev-lab/devpulse-cli doctor --key dp_live_your_key --ping",
    summary:
      "Verify telemetry ingestion, stream live crashes, compile native Mach-O/DWARF SymCache v1 bundles client-side, upload source maps, and gate CI deploys by crash-free rate or SLO burn rate.",
    snippet: `# Verify connectivity & stream live crashes
npx @ritualdev-lab/devpulse-cli doctor --key dp_live_your_key --ping
npx @ritualdev-lab/devpulse-cli crashes --key dp_live_your_key --tail

# Pre-compile DWARF/dSYM locally into devpulse-symcache-v1 (avoids Worker 128 MB OOMs)
npx @ritualdev-lab/devpulse-cli symcache ./build/App.dSYM
npx @ritualdev-lab/devpulse-cli upload-sourcemaps --key dp_live_your_key --release v1.4.2 --dir ./dist

# Enforce SRE Release Gate in GitHub Actions
npx @ritualdev-lab/devpulse-cli release gate --project my-app --min-crash-free 99.5 --max-burn-rate 2.0`,
    highlights: [
      "Runs zero-install via npx @ritualdev-lab/devpulse-cli or global install.",
      "Pre-compiles DWARF/Mach-O symbols into compact SymCache v1 JSON before R2 upload.",
      "Exits non-zero in CI when crash-free sessions fall below SLO thresholds.",
    ],
  },
  {
    id: "devpulse-js",
    packageName: "@ritualdev-lab/devpulse-js",
    registry: "npm",
    installCmd: "npm install @ritualdev-lab/devpulse-js",
    summary:
      "Zero-dependency browser, Node.js, and Cloudflare Workers telemetry SDK with automatic breadcrumbs, PII redaction, bounded offline retry queues, and Core Web Vitals.",
    snippet: `npm install @ritualdev-lab/devpulse-js

import { init, addBreadcrumb, captureException, trackEvent } from "@ritualdev-lab/devpulse-js";

const client = init({
  apiKey: process.env.DEVPULSE_API_KEY!,
  endpoint: "${PUBLIC_APP_URL}",
  release: "v1.4.2",
  scrubPii: true,
  captureWebVitals: true,
});

addBreadcrumb({ category: "http", level: "info", message: "POST /api/checkout" });
await trackEvent("checkout_completed", { path: "/checkout", sourceType: "web" });
await client.trackMetric("active_jobs", 42);`,
    highlights: [
      "Zero external runtime dependencies; Worker, Edge, Browser, and Node safe.",
      "Scrubs emails, Bearer tokens, and dp_live_/sk_live_ keys prior to transmit.",
      `Includes optional <script defer src="${PUBLIC_APP_URL}/tracker.js"> (<2 KB Brotli RUM beacon).`,
    ],
  },
  {
    id: "devpulse-next",
    packageName: "@ritualdev-lab/devpulse-next",
    registry: "npm",
    installCmd: "npm install @ritualdev-lab/devpulse-next @ritualdev-lab/devpulse-js",
    summary:
      "Next.js App Router, Edge Runtime, and Webpack/Turbopack integration providing next.config wrapping (source maps + release injection) and instrumentation.ts request error hooks.",
    snippet: `npm install @ritualdev-lab/devpulse-next @ritualdev-lab/devpulse-js

// next.config.ts
import { withDevPulseConfig } from "@ritualdev-lab/devpulse-next";
export default withDevPulseConfig({ reactStrictMode: true }, { release: process.env.GIT_SHA });

// instrumentation.ts
import { createOnRequestErrorHandler } from "@ritualdev-lab/devpulse-next";
export const onRequestError = createOnRequestErrorHandler({
  apiKey: process.env.DEVPULSE_API_KEY!,
  endpoint: "${PUBLIC_APP_URL}",
});`,
    highlights: [
      "Automatically sets productionBrowserSourceMaps and NEXT_PUBLIC_DEVPULSE_RELEASE.",
      "Captures Next.js App Router and Cloudflare Workers server request exceptions.",
    ],
  },
  {
    id: "devpulse-mcp",
    packageName: "@ritualdev-lab/devpulse-mcp",
    registry: "npm",
    installCmd: "npx -y @ritualdev-lab/devpulse-mcp",
    summary:
      "Model Context Protocol (MCP) server exposing DevPulse crashes, OTLP traces, P95 uptime, feature flags, and MCP tool analytics to Claude Code, Cursor, and Antigravity.",
    snippet: `// claude_desktop_config.json / .cursor/mcp.json
{
  "mcpServers": {
    "devpulse": {
      "command": "npx",
      "args": ["-y", "@ritualdev-lab/devpulse-mcp"],
      "env": {
        "DEVPULSE_HOST": "${PUBLIC_APP_URL}",
        "DEVPULSE_API_KEY": "dp_live_your_key"
      }
    }
  }
}`,
    highlights: [
      "Pure stdio JSON-RPC transport with project allowlist enforcement.",
      "Correlates MCP tool tokens, latency, W3C traceparent spans, and revenue impact.",
    ],
  },
  {
    id: "devpulse-python",
    packageName: "devpulse-sdk",
    registry: "PyPI",
    installCmd: "pip install devpulse-sdk",
    summary:
      "Zero-dependency standard-library Python SDK featuring sys/threading exception hooks, logging.Handler breadcrumbs, disk-backed offline retry queue, and devpulse-upload CLI.",
    snippet: `pip install devpulse-sdk

import devpulse_sdk

devpulse_sdk.init(
    api_key="dp_live_your_key",
    endpoint="${PUBLIC_APP_URL}",
    release="v1.4.2",
    attach_logging=True,
)

devpulse_sdk.add_breadcrumb(category="worker", message="Queue consumer started")`,
    highlights: [
      "Zero third-party Python dependencies (pure urllib + threading + json).",
      "Imports cleanly as devpulse_sdk with CLI entry point devpulse-upload.",
    ],
  },
  {
    id: "devpulse-rust",
    packageName: "devpulse-sdk",
    registry: "Crates.io",
    installCmd: "cargo add devpulse-sdk",
    summary:
      "Lightweight Rust SDK with panic hook capture, client-side PII redaction, bounded persistent offline queue, and DWARF/SymCache pairing.",
    snippet: `cargo add devpulse-sdk

use devpulse_sdk::{DevPulseClient, DevPulseConfig};

fn main() {
    let pulse = DevPulseClient::new(DevPulseConfig {
        api_key: "dp_live_your_key".into(),
        endpoint: "${PUBLIC_APP_URL}".into(),
        release: Some("v1.4.2".into()),
        scrub_pii: true,
        ..Default::default()
    });
    pulse.clone().install_panic_hook();
    pulse.add_breadcrumb("custom", "info", "Worker booted");
    let _ = pulse.track_metric("active_jobs", 42.0);
}`,
    highlights: [
      "Crate package devpulse-sdk exports library module devpulse_sdk.",
      "Pairs panic backtraces with client-side .dwarf.json / SymCache symbols.",
    ],
  },
];

export default function DevPulseDocsPage() {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 py-12 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to DevPulse</span>
          </Link>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <Link href="/dashboard?demo=1" className="text-indigo-400 hover:text-indigo-300 font-semibold">
              Live Demo →
            </Link>
            <Link href="/accessibility" className="text-zinc-400 hover:text-white">
              WCAG 2.2 AA
            </Link>
            <a href="/openapi.json" className="text-zinc-400 hover:text-white">
              OpenAPI 3.1
            </a>
          </div>
        </div>

        <header className="space-y-3 border-b border-zinc-800 pb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 text-xs font-semibold">
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Canonical Package Namespaces &amp; SSR Quickstarts</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            DevPulse SDK, CLI &amp; MCP Documentation
          </h1>
          <p className="text-sm text-zinc-300 max-w-3xl leading-relaxed">
            Every official DevPulse client uses the unified{" "}
            <code className="text-cyan-300">@ritualdev-lab/devpulse-*</code> npm scope or{" "}
            <code className="text-emerald-300">devpulse-sdk</code> on PyPI and Crates.io, built with Sigstore
            Cosign &amp; SLSA Level 3 provenance attestations.
          </p>
          <nav aria-label="SDK quickstart anchors" className="flex flex-wrap gap-2 pt-2">
            {QUICKSTARTS.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-mono text-zinc-200 transition"
              >
                {item.packageName} ({item.registry})
              </a>
            ))}
          </nav>
        </header>

        <main id="main-content" className="space-y-6">
          {/* Standard Protocol Ingest Architecture & Verified Platform Support Matrix */}
          <section
            id="standard-ingest"
            className="rounded-2xl bg-zinc-900/90 border border-cyan-500/30 p-6 space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                  Standard Protocol Architecture
                </span>
                <h2 className="text-xl font-bold text-white">
                  Sentry SDK (Crashes) + OpenTelemetry (Traces &amp; Logs) + DevPulse (Flags &amp; Feedback)
                </h2>
                <p className="text-xs text-zinc-300 max-w-3xl leading-relaxed">
                  Use battle-tested standard SDKs where they already excel: Sentry SDKs post crash envelopes to{" "}
                  <code className="text-cyan-300">/api/v1/sentry/[projectId]/envelope</code>, OpenTelemetry SDKs
                  ship traces &amp; logs to <code className="text-cyan-300">/api/v1/ingest/otlp/traces</code> and{" "}
                  <code className="text-cyan-300">/api/v1/loki/api/v1/push</code>, and the minimal DevPulse SDK
                  handles Feature Flags (<code className="text-emerald-300">/api/v1/flags/evaluate</code>) and Feedback
                  (<code className="text-emerald-300">/api/v1/feedback</code>).
                </p>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950/70">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-950 text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="px-4 py-2.5">Platform</th>
                    <th className="px-4 py-2.5">Errors (Sentry SDK)</th>
                    <th className="px-4 py-2.5">Traces &amp; Logs (OTel)</th>
                    <th className="px-4 py-2.5">Flags &amp; Feedback</th>
                    <th className="px-4 py-2.5">E2E Check Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {VERIFIED_SUPPORT_PLATFORMS.map((plat) => (
                    <tr key={plat.id}>
                      <td className="px-4 py-2.5 font-semibold text-white">{plat.label}</td>
                      <td className="px-4 py-2.5 font-mono text-zinc-300">{plat.sentryPackage}</td>
                      <td className="px-4 py-2.5 font-mono text-zinc-300">{plat.otelPackage}</td>
                      <td className="px-4 py-2.5 font-mono text-emerald-300">{plat.flagsFeedbackSdk}</td>
                      <td className="px-4 py-2.5 font-mono text-emerald-300">
                        Verified ({plat.verificationMethod})
                      </td>
                    </tr>
                  ))}
                  {PREVIEW_ONLY_PLATFORMS.map((plat) => (
                    <tr key={plat.id} className="text-zinc-500">
                      <td className="px-4 py-2">{plat.label}</td>
                      <td className="px-4 py-2 font-mono">{plat.sentryPackage}</td>
                      <td className="px-4 py-2 font-mono">{plat.otelPackage}</td>
                      <td className="px-4 py-2 font-mono">{plat.flagsFeedbackSdk}</td>
                      <td className="px-4 py-2 font-mono text-zinc-400">{plat.verificationMethod}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {VERIFIED_SUPPORT_PLATFORMS.slice(0, 6).map((plat) => {
                const sn = getStandardIngestSnippets(plat.id, {
                  apiKey: "dp_live_your_key",
                  projectId: "my-app",
                });
                return (
                  <div
                    key={plat.id}
                    className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white">{plat.label}</span>
                      <span className="text-[10px] font-mono text-emerald-300">
                        Sentry + OTel + Flags
                      </span>
                    </div>
                    <pre className="text-[11px] font-mono text-cyan-200/90 overflow-x-auto leading-relaxed whitespace-pre-wrap">
                      {`${sn.sentryErrorsSnippet}\n\n${sn.otelTracesLogsSnippet}`}
                    </pre>
                  </div>
                );
              })}
            </div>
          </section>

          {QUICKSTARTS.map((q) => (
            <section
              key={q.id}
              id={q.id}
              className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-6 space-y-4 scroll-mt-16"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-400">
                    {q.registry} Package
                  </span>
                  <h2 className="text-lg font-bold text-white font-mono">{q.packageName}</h2>
                </div>
                <code className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-emerald-300">
                  {q.installCmd}
                </code>
              </div>

              <p className="text-xs text-zinc-300 leading-relaxed">{q.summary}</p>

              <pre
                tabIndex={0}
                aria-label={`${q.packageName} quickstart code snippet`}
                className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-cyan-200 overflow-x-auto leading-relaxed focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400"
              >
                {q.snippet}
              </pre>

              <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-zinc-300">
                {q.highlights.map((h) => (
                  <li key={h} className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          <section
            id="slsa-sigstore"
            className="rounded-2xl bg-zinc-900/90 border border-emerald-500/30 p-6 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              <h2>SLSA Level 3 &amp; Sigstore Provenance Verification</h2>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Release workflows sign npm tarballs with <code>--provenance</code>, generate CycloneDX &amp; SPDX SBOMs
              signed via keyless Sigstore Cosign OIDC, and emit GitHub build provenance attestations for CLI, JS,
              Next.js, MCP, Python, and Rust artifacts.
            </p>
            <pre className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200 overflow-x-auto">
{`# Verify GHCR image signature
cosign verify ghcr.io/ritualdev-lab/devpulse:latest \\
  --certificate-oidc-issuer=https://token.actions.githubusercontent.com \\
  --certificate-identity-regexp="https://github.com/RitualDev-Lab/devpulse/.*"

# Verify GitHub SLSA provenance attestation on release SBOM or SDK artifacts
gh attestation verify devpulse-sbom.cdx.json --repo RitualDev-Lab/devpulse

# Lightweight <2 KB Brotli RUM beacon
<script defer src="${PUBLIC_APP_URL}/tracker.js" data-project="dp_pub_your_key" data-vitals="true"></script>`}
            </pre>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-zinc-400">
              <Link href="/trust" className="text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1">
                <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Trust Center &amp; Subprocessor DPA</span>
              </Link>
              <Link href="/accessibility" className="text-indigo-400 hover:text-indigo-300">
                WCAG 2.2 Level AA VPAT
              </Link>
            </div>
          </section>

          <section
            id="troubleshooting-runbooks"
            className="rounded-2xl bg-zinc-900/90 border border-indigo-500/30 p-6 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-bold text-indigo-300">
              <BookOpen className="w-4 h-4" aria-hidden="true" />
              <h2>Mobile Symbolication, Bundler Edge Cases &amp; Sentry/PostHog Migration</h2>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Migrate alert rules, releases, feature flags, and historical daily baselines in one CLI command,
              and configure hidden source maps across Expo/Hermes, Android ProGuard/R8, NDK <code>.so</code>, Vite, Webpack, and ClickHouse.
            </p>
            <pre className="p-4 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200 overflow-x-auto">
{`# Import baselines & rules from Sentry or PostHog
npx @ritualdev-lab/devpulse-cli import sentry --token "$SENTRY_AUTH_TOKEN" --org my-org --project app --key "$DEVPULSE_API_KEY"
npx @ritualdev-lab/devpulse-cli import posthog --token "$POSTHOG_KEY" --project 12345 --key "$DEVPULSE_API_KEY"

# Upload React Native Hermes maps, Android ProGuard mapping.txt, and NDK .so debug symbols
npx @ritualdev-lab/devpulse-cli upload-sourcemaps --key "$DEVPULSE_API_KEY" --release "$GIT_SHA" --dir android/app/build/outputs/mapping/release`}
            </pre>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-zinc-400 pt-1">
              <li><code>docs/MOBILE_SYMBOLICATION.md</code> — Expo EAS Hermes, R8 <code>mapping.txt</code> &amp; NDK <code>.so</code></li>
              <li><code>docs/BUNDLERS_AND_SOURCEMAPS.md</code> — Vite, Webpack 5, Next.js &amp; bundle-size PR gate</li>
              <li><code>docs/CLICKHOUSE_AND_HOSTMETRICS.md</code> — ClickHouse <code>scale</code> mode &amp; OTel Collector</li>
              <li><code>docs/MIGRATION_SENTRY_POSTHOG.md</code> — CLI importers &amp; <code>triage_crash</code> MCP loop</li>
            </ul>
          </section>
        </main>
      </div>
    </div>
  );
}
