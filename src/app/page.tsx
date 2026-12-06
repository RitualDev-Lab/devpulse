import { PORTAL_DOMAIN } from "@/lib/config/app-url";
import React from "react";
import Link from "next/link";
import { headers } from "next/headers";
import {
  Activity,
  ArrowRight,
  ShieldCheck,
  Terminal,
  Zap,
  DollarSign,
  Package,
  Cpu,
  Globe,
  Check,
} from "lucide-react";
import { AuthButton } from "@/components/auth/AuthButton";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { loadPublicShowcasePreview } from "@/lib/dashboard/public-preview";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "DevPulse — Unified Developer Headquarters & Multi-Registry Telemetry Engine",
  description:
    "One mission control for every star, download, crash, and dollar. Unify GitHub, GitLab, Bitbucket & Codeberg PRs, 23+ package registries, OpenTelemetry traces, Loki logs, crash symbolication, SBOM CVEs, MCP analytics, and Stripe/Dodo revenue.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "DevPulse — Unified Developer Headquarters & Telemetry Engine",
    description:
      "Replace fragmented dashboards with one open-source mission control: Multi-Git PRs, 23+ registries, OTLP traces, Loki logs, crash replay, SBOM CVEs & MRR.",
    url: "/",
    images: [
      {
        url: "/api/og?mode=home",
        width: 1200,
        height: 630,
        alt: "DevPulse — Unified Developer Headquarters & Telemetry Engine",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "DevPulse — Unified Developer Headquarters & Telemetry Engine",
    description:
      "Multi-Git PRs, 23+ package registries, OpenTelemetry traces, Loki logs, crash symbolication, SBOM CVEs & Stripe/Dodo MRR.",
    images: ["/api/og?mode=home"],
  },
};

const HOME_FAQ_ITEMS = [
  {
    q: "What is DevPulse and what problem does it solve?",
    a: "DevPulse is an open-source developer headquarters and telemetry engine built by RitualDev-Lab. It consolidates GitHub, GitLab, Bitbucket, and Codeberg repository activity, 23+ package registries (npm, PyPI, Crates.io, Docker, Go, NuGet, Homebrew), runtime crash reporting, OpenTelemetry OTLP traces, Loki logs, cookie-free by default web analytics, SBOM CVE scanning, and Stripe/Dodo MRR into a single modular dashboard.",
  },
  {
    q: "How does DevPulse replace OSSInsight README badges and GitHub traffic history?",
    a: "GitHub deletes clone and visitor traffic after 14 days and OSSInsight embeds are retiring. DevPulse snapshots daily traffic continuously and serves live, edge-cached SVG badges (/api/badge/downloads, /api/badge/stars, /api/badge/health, /api/badge/security) with a 60-second converter at /ossinsight-alternative.",
  },
  {
    q: "Can I use DevPulse as a lightweight Sentry or PostHog alternative?",
    a: "Yes. DevPulse supports Sentry v11 envelope ingestion, 12 zero-bloat language SDKs, source map and Rust DWARF symbolication, R2 payload offloading, <2KB web analytics (no cookies by default) with Core Web Vitals RUM, and A/B feature flags with crash-triggered auto-rollback.",
  },
  {
    q: "Can DevPulse be self-hosted or deployed on Cloudflare?",
    a: "Yes. DevPulse is MIT licensed and deployable on Cloudflare Pages/Workers + Turso libSQL + Cloudflare R2 via Wrangler, or self-hosted via Docker (ghcr.io/ritualdev-lab/devpulse) and Kubernetes Helm charts.",
  },
  {
    q: "How do DevPulse SEO site audits, Google Search Console insights, and cross-signal anomalies work?",
    a: "DevPulse crawls sitemaps, meta tags, canonicals, broken links, and duplicate titles via its edge queue, joins findings with cookieless traffic and Google Search Console query rankings, and runs daily 28-day z-score anomaly detection across errors, traffic, downloads, and gross revenue.",
  },
  {
    q: "Is DevPulse privacy-friendly and free from tracking cookies?",
    a: "Yes. /tracker.js is under 2 KB Brotli and operates cookie-free by default using rotating monthly visitor hashes, while Business workspaces add Turso DB-per-tenant isolation, SAML SSO, SCIM provisioning, and Vanta/SIEM audit exports.",
  },
];

export default async function HomePage() {
  const preview = await loadPublicShowcasePreview();
  const nonce = (await headers()).get("x-nonce") || undefined;
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${PUBLIC_APP_URL}/#organization`,
        name: "RitualDev-Lab",
        url: PUBLIC_APP_URL,
        sameAs: [
          "https://github.com/RitualDev-Lab",
          "https://github.com/RitualDev-Lab/devpulse",
        ],
      },
      {
        "@type": "WebSite",
        "@id": `${PUBLIC_APP_URL}/#website`,
        name: "DevPulse",
        url: PUBLIC_APP_URL,
        publisher: { "@id": `${PUBLIC_APP_URL}/#organization` },
      },
      {
        "@type": "SoftwareApplication",
        name: "DevPulse",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Web, Linux, macOS, Windows, Cloudflare Edge",
        url: PUBLIC_APP_URL,
        downloadUrl: "https://github.com/RitualDev-Lab/devpulse/releases",
        license: "https://opensource.org/licenses/MIT",
        termsOfService: `${PUBLIC_APP_URL}/terms`,
        privacyPolicy: `${PUBLIC_APP_URL}/privacy`,
        softwareVersion: "1.0.0",
        description:
          "Open-source developer headquarters and multi-registry telemetry engine for GitHub/GitLab/Bitbucket/Codeberg PRs, 23+ package registries, OTLP traces, Loki logs, crash diagnostics, SBOM CVEs, SEO audits & Search Console, MCP analytics, and Stripe/Dodo MRR.",
        offers: [
          { "@type": "Offer", name: "Free (OSS Solo)", price: "0", priceCurrency: "USD" },
          { "@type": "Offer", name: "Developer Pro", price: "14", priceCurrency: "USD" },
          { "@type": "Offer", name: "Team / Studio", price: "49", priceCurrency: "USD" },
          { "@type": "Offer", name: "Business Enterprise", price: "199", priceCurrency: "USD" },
        ],
        author: { "@id": `${PUBLIC_APP_URL}/#organization` },
      },
      {
        "@type": "FAQPage",
        mainEntity: HOME_FAQ_ITEMS.map((item) => ({
          "@type": "Question",
          name: item.q,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.a,
          },
        })),
      },
    ],
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col overflow-x-hidden selection:bg-indigo-500/30 selection:text-white">
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      {/* Navigation Bar */}
      <header className="w-full border-b border-zinc-800/80 bg-zinc-950/70 backdrop-blur-xl sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-cyan-400 p-[1px] shadow-lg shadow-indigo-500/20">
              <div className="w-full h-full bg-zinc-950 rounded-[11px] flex items-center justify-center">
                <Activity className="w-5 h-5 text-indigo-400" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-white text-base tracking-tight">DevPulse</span>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                  ritualdev-lab
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 font-medium">Developer Mission Control</p>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-zinc-400">
            <a href="#about" className="hover:text-white transition">About</a>
            <a href="#features" className="hover:text-white transition">Features</a>
            <a href="/ossinsight-alternative" className="hover:text-white transition">OSSInsight Alt</a>
            <a href="#revenue" className="hover:text-white transition">Revenue Engine</a>
            <a href="#pricing" className="hover:text-white transition">Pricing</a>
            <a href="#cli" className="hover:text-white transition">Terminal CLI</a>
            <Link href="/docs" className="hover:text-white transition">Docs</Link>
            <a
              href="https://github.com/ritualdev-lab/devpulse"
              target="_blank"
              rel="noreferrer"
              className="hover:text-white transition"
            >
              GitHub
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white shadow-md shadow-indigo-600/20 transition"
            >
              <span>Open Dashboard</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <div className="pl-1 border-l border-zinc-800">
              <AuthButton />
            </div>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="focus:outline-none">
      {/* Hero Section */}
      <section className="relative overflow-hidden pt-16 pb-20 sm:pt-24 sm:pb-28">
        {/* Ambient Gradient Glows */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[350px] bg-indigo-500/15 rounded-full blur-[120px] pointer-events-none" />
        <div className="absolute top-1/3 left-1/3 w-[300px] h-[200px] bg-emerald-500/10 rounded-full blur-[100px] pointer-events-none" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 relative z-10 text-center space-y-8">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-zinc-300">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-semibold text-emerald-400">Zero-Leak Sovereign Telemetry</span>
            <span className="text-zinc-400">&bull;</span>
            <span>Cookie-Free by Default Analytics, Edge PII Scrubbing &amp; Self-Hostable HQ</span>
          </div>

          <h1 className="text-4xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight text-white max-w-4xl mx-auto leading-[1.1]">
            One Mission Control for Every{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-400 via-cyan-400 to-emerald-400">
              Star, Download, Crash & Dollar.
            </span>
          </h1>

          <p className="text-base sm:text-lg text-zinc-400 max-w-2xl mx-auto leading-relaxed">
            Stop juggling 8 different tabs. DevPulse brings GitHub, GitLab, Bitbucket &amp; Codeberg PR telemetry,
            23+ package registries, OpenTelemetry traces, Loki logs, Core Web Vitals RUM, SBOM security, and Stripe &amp; Dodo Payments
            revenue into one real-time developer headquarters.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white shadow-xl shadow-indigo-600/30 transition transform hover:-translate-y-0.5"
            >
              <span>Launch Mission Control</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/dashboard?demo=1"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/40 text-sm font-semibold text-emerald-200 hover:text-white transition"
            >
              <span>Explore Live Demo</span>
            </Link>
            <a
              href="#about"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-sm font-semibold text-zinc-300 hover:text-white transition"
            >
              <span>Learn How It Works</span>
            </a>
          </div>

          {/* Quick CLI Box */}
          <div className="pt-4 max-w-md mx-auto">
            <div className="px-4 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-800 flex items-center justify-between text-xs font-mono text-zinc-400">
              <div className="flex items-center gap-2">
                <Terminal className="w-3.5 h-3.5 text-indigo-400" aria-hidden="true" />
                <span className="text-zinc-200">npm i -g @ritualdev-lab/devpulse-cli</span>
              </div>
              <span className="text-[10px] text-zinc-400 uppercase font-semibold">CLI Ready</span>
            </div>
          </div>
        </div>
      </section>

      {/* Live Interactive UI Showcase Preview */}
      <section className="max-w-7xl w-full mx-auto px-4 sm:px-6 pb-20 relative z-10 min-w-0">
        <div className="p-1 rounded-3xl bg-gradient-to-b from-zinc-700/50 via-zinc-800/20 to-zinc-900/50 shadow-2xl overflow-hidden">
          <div className="rounded-[22px] bg-zinc-950 p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-800/80">
              <div className="flex items-center gap-2.5">
                <div className="w-3 h-3 rounded-full bg-red-500/80" />
                <div className="w-3 h-3 rounded-full bg-yellow-500/80" />
                <div className="w-3 h-3 rounded-full bg-emerald-500/80" />
                <span className="ml-2 font-mono text-xs text-zinc-400">{PORTAL_DOMAIN}/dashboard</span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  data-preview-mode={preview.mode}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                    preview.mode === "live_demo"
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                      : "bg-amber-500/10 text-amber-300 border-amber-500/20"
                  }`}
                >
                  {preview.mode === "live_demo" ? "● " : ""}
                  {preview.badgeLabel}
                </span>
                <span className="text-xs font-semibold text-zinc-400">{preview.workspaceName}</span>
              </div>
            </div>

            {/* Demo / Illustrative Workspace Grid Preview */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {/* GitHub Card Preview */}
              <div className="p-5 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">GitHub Repository</span>
                  <span className="text-xs text-indigo-400 font-mono">{preview.repoSlug}</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold text-white tabular-nums">
                    {preview.stars.toLocaleString("en-US")}
                  </span>
                  <span className="text-xs font-semibold text-amber-400">★ Stars</span>
                </div>
                <p className="text-xs text-zinc-400 tabular-nums">
                  {preview.forks.toLocaleString("en-US")} forks &bull; {preview.openIssues.toLocaleString("en-US")} open issues
                </p>
              </div>

              {/* Package Downloads Card Preview */}
              <div className="p-5 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Multi-Registry Downloads</span>
                  <span className="text-xs text-cyan-400 font-mono">npm &bull; PyPI &bull; Docker</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold text-white tabular-nums">
                    {preview.monthlyDownloads.toLocaleString("en-US")}
                  </span>
                  <span className="text-xs font-semibold text-emerald-400">30d installs</span>
                </div>
                <p className="text-xs text-zinc-400 tabular-nums">
                  {preview.npmMonthly.toLocaleString("en-US")} npm &bull; {preview.pypiMonthly.toLocaleString("en-US")} PyPI &bull; {preview.dockerPulls.toLocaleString("en-US")} Docker pulls
                </p>
              </div>

              {/* Revenue Card Preview */}
              <div id="revenue" className="p-5 rounded-2xl bg-zinc-900/80 border border-emerald-500/30 space-y-3 bg-gradient-to-br from-emerald-950/20 via-zinc-900/80 to-zinc-900/80">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-emerald-400 uppercase tracking-wider">MRR &amp; Monetization</span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    Stripe + Dodo
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold text-emerald-400 tabular-nums">
                    ${preview.mrrDollars.toLocaleString("en-US")}
                  </span>
                  <span className="text-xs text-zinc-400 font-medium">
                    {preview.mrrDollars > 0 ? "Monthly Recurring" : "Demo Sandbox Ready"}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 tabular-nums">
                  {preview.activeSubscribers.toLocaleString("en-US")} active subscribers &bull; ${preview.revenue30dDollars.toLocaleString("en-US")} 30d volume
                </p>
              </div>

              {/* Crash Stream Preview (2 cols) */}
              <div className="p-5 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-3 md:col-span-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-red-400 animate-pulse" />
                    <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Live Crash Telemetry &amp; Alerts</span>
                  </div>
                  <span className="text-xs text-zinc-400 font-mono">Discord &bull; Telegram &bull; Slack</span>
                </div>
                <div className="p-3 rounded-xl bg-zinc-950 border border-red-500/20 flex items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <span className="font-semibold text-red-400 block truncate">{preview.recentCrashTitle}</span>
                    <p className="text-zinc-400 text-[11px] truncate">{preview.recentCrashSubtext}</p>
                  </div>
                  <span className="px-2 py-1 rounded-lg bg-zinc-900 text-zinc-400 text-[11px] font-mono shrink-0">
                    {preview.mode === "live_demo" ? "Demo Feed" : "Sample"}
                  </span>
                </div>
              </div>

              {/* Web Analytics Preview */}
              <div className="p-5 rounded-2xl bg-zinc-900/80 border border-zinc-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Cookie-Free by Default Web Analytics</span>
                  <span className="text-xs text-indigo-400 font-mono">&lt;2KB script</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold text-white tabular-nums">
                    {preview.pageviewsCount.toLocaleString("en-US")}
                  </span>
                  <span className="text-xs text-zinc-400 font-medium">Recorded Events</span>
                </div>
                <p className="text-xs text-zinc-400">Zero cookies by default &bull; HMAC monthly visitor rotation</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* About Section: The Problem We Solve */}
      <section id="about" className="max-w-7xl mx-auto px-4 sm:px-6 py-20 border-t border-zinc-900">
        <div className="max-w-3xl mx-auto text-center space-y-4 mb-16">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 text-xs font-semibold">
            About DevPulse
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
            Built for Developers Who Ship Fast
          </h2>
          <p className="text-zinc-400 leading-relaxed text-sm sm:text-base">
            Modern software creators build packages on npm and PyPI, extensions for VS Code, MCP servers
            for LLMs, and documentation sites. But monitoring them is painful: traffic charts expire in
            14 days on GitHub, Sentry is heavyweight and expensive, and revenue sits locked away in separate
            billing portals.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-6 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center font-bold">
              1
            </div>
            <h3 className="font-bold text-white text-base">Historical Memory Forever</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              GitHub deletes your clone and visitor traffic after 14 days. DevPulse syncs your metrics twice
              daily into Turso libSQL so you have lifetime trends from Day 1 to Day 1,000.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-red-500/10 text-red-400 flex items-center justify-center font-bold">
              2
            </div>
            <h3 className="font-bold text-white text-base">Instant Fatal Crash Pings</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Don’t wait for users to open a GitHub issue. When an unhandled exception or crash occurs in your
              CLI or SDK, DevPulse pings your Discord, Slack, or Telegram channel within seconds.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center font-bold">
              3
            </div>
            <h3 className="font-bold text-white text-base">Integrated Revenue & MRR</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Connect read-only API keys for Stripe or Dodo Payments. Track monthly recurring revenue, net
              volume, active subscribers, and recent transactions directly in your dev dashboard.
            </p>
          </div>
        </div>
      </section>

      {/* Feature Pillars Grid */}
      <section id="features" className="max-w-7xl mx-auto px-4 sm:px-6 py-20 border-t border-zinc-900">
        <div className="max-w-3xl mx-auto text-center space-y-4 mb-16">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 text-xs font-semibold">
            Feature Deep Dive
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
            Everything You Need in One Single Place
          </h2>
          <p className="text-zinc-400 leading-relaxed text-sm">
            Modular, drag-and-drop widgets designed for modern open-source and commercial developers.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {/* Card 1 */}
          <Link href="/dashboard/packages?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-indigo-500/40 transition space-y-3 block">
            <Package className="w-6 h-6 text-indigo-400" />
            <h4 className="font-bold text-white text-sm">23+ Ecosystem &amp; Multi-Git Tracking</h4>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Unifies npm, PyPI, Crates.io, Docker, NuGet, Go, Packagist &amp; Homebrew alongside GitHub, GitLab, Bitbucket &amp; Codeberg PRs.
            </p>
          </Link>

          {/* Card 2 */}
          <Link href="/dashboard/traces?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-cyan-500/40 transition space-y-3 block">
            <Cpu className="w-6 h-6 text-cyan-400" />
            <h4 className="font-bold text-white text-sm">OTEL Tracing, Loki Logs &amp; MCP Analytics</h4>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Flame graph span waterfalls linked directly to crashes, 3s live-tail Loki logs, and per-tool MCP token cost &amp; allowlist governance.
            </p>
          </Link>

          {/* Card 3 */}
          <Link href="/dashboard/revenue?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-emerald-500/40 transition space-y-3 block">
            <DollarSign className="w-6 h-6 text-emerald-400" />
            <h4 className="font-bold text-white text-sm">Stripe &amp; Dodo Payments Revenue</h4>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Track MRR, 30-day net volume, active subscribers, and transaction velocity with 100% read-only secure keys.
            </p>
          </Link>

          {/* Card 4 */}
          <Link href="/dashboard/crashes?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-amber-500/40 transition space-y-3 block">
            <Zap className="w-6 h-6 text-amber-400" />
            <h4 className="font-bold text-white text-sm">Crash Replay, RUM &amp; 12 Language SDKs</h4>
            <p className="text-xs text-zinc-400 leading-relaxed">
              R2 session replay timelines, p75 Core Web Vitals (LCP/INP/CLS), source map/DWARF symbolication, and lightweight SDKs for Web, Mobile, Go, Rust, JVM, .NET, PHP, Swift &amp; C++.
            </p>
          </Link>

          {/* Card 5 */}
          <Link href="/dashboard/analytics?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-blue-500/40 transition space-y-3 block">
            <Globe className="w-6 h-6 text-blue-400" />
            <h4 className="font-bold text-white text-sm">Analytics, Flags &amp; Maintenance Timelines</h4>
            <p className="text-xs text-zinc-400 leading-relaxed">
              GDPR &lt;2KB visitor analytics, A/B feature flags with crash-triggered auto-rollback, cron heartbeats, and scheduled maintenance suppression windows.
            </p>
          </Link>

          {/* Card 6 */}
          <Link href="/dashboard/security?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-purple-500/40 transition space-y-3 block">
            <ShieldCheck className="w-6 h-6 text-purple-400" />
            <h4 className="font-bold text-white text-sm">SBOM CVEs, OSV Fix PRs &amp; SVG Badges</h4>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Live OSV.dev advisory scanning, SPDX license matrix, 1-click GitHub Fix PRs, and dynamic shields like <code className="text-zinc-300">/api/badge/downloads/...svg</code>.
            </p>
          </Link>
        </div>
      </section>

      {/* Commercial SaaS Pricing Section */}
      <section id="pricing" className="max-w-7xl mx-auto px-4 sm:px-6 py-20 border-t border-zinc-900 space-y-10">
        <div className="text-center max-w-2xl mx-auto space-y-3">
          <span className="text-xs font-bold uppercase tracking-widest text-emerald-400">
            Transparent Developer Pricing
          </span>
          <h3 className="text-3xl sm:text-4xl font-extrabold text-white">
            Start Free. Scale With Your Ecosystem.
          </h3>
          <p className="text-sm text-zinc-400">
            Powered by Dodo Payments with instant tier provisioning, modular domain/storage add-ons, and automated SSL.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {/* Free */}
          <div className="p-7 rounded-3xl bg-zinc-900/50 border border-zinc-800 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-lg font-bold text-white">Free</span>
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                  OSS Solo
                </span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="text-4xl font-extrabold text-white">$0</span>
                <span className="text-xs text-zinc-400">/month</span>
              </div>
              <ul className="space-y-2.5 text-xs text-zinc-300">
                {[
                  "50k monthly metered events envelope",
                  "5 GitHub Repositories / Workspaces",
                  `1 Free *.${PORTAL_DOMAIN} subdomain`,
                  "100 MB Cloudflare R2 storage (7d lifecycle)",
                  "7-day analytics & telemetry history",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <Link
              href="/dashboard"
              className="w-full py-3 rounded-2xl bg-zinc-800 hover:bg-zinc-700 text-center text-xs font-bold text-white transition"
            >
              Get Started Free
            </Link>
          </div>

          {/* Developer Pro */}
          <div className="p-7 rounded-3xl bg-indigo-950/30 border border-indigo-500/60 shadow-2xl shadow-indigo-950/30 flex flex-col justify-between space-y-6 relative">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-lg font-bold text-white">Developer Pro</span>
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/40">
                  Popular
                </span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="text-4xl font-extrabold text-white">$14</span>
                <span className="text-xs text-zinc-400">/month</span>
              </div>
              <ul className="space-y-2.5 text-xs text-zinc-200">
                {[
                  "1M monthly metered events envelope",
                  "25 Workspaces + 1-Click GitHub Import",
                  "1 Custom Domain with automatic SSL",
                  "5 GB Cloudflare R2 storage (90d lifecycle)",
                  "Discord & Telegram alerts + Custom CSS",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <Link
              href="/dashboard?upgrade=pro"
              className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-center text-xs font-bold text-white shadow-lg shadow-indigo-600/30 transition"
            >
              Upgrade to Pro
            </Link>
          </div>

          {/* Team / Studio */}
          <div className="p-7 rounded-3xl bg-zinc-900/50 border border-zinc-800 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-lg font-bold text-white">Team / Studio</span>
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  BYOS + Ops
                </span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="text-4xl font-extrabold text-white">$49</span>
                <span className="text-xs text-zinc-400">/month</span>
              </div>
              <ul className="space-y-2.5 text-xs text-zinc-300">
                {[
                  "5M monthly metered events envelope",
                  "Up to 50 Projects & Workspaces",
                  "5 Custom Domains + 50 GB R2 / BYOS S3",
                  "Interactive Slack & PagerDuty Ack/Mute",
                  "Linear/Jira sync + RBAC/ABAC controls",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <Link
              href="/dashboard?upgrade=team"
              className="w-full py-3 rounded-2xl bg-zinc-800 hover:bg-zinc-700 text-center text-xs font-bold text-white transition"
            >
              Launch Team Workspace
            </Link>
          </div>

          {/* Business */}
          <div className="p-7 rounded-3xl bg-cyan-950/20 border border-cyan-500/40 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-lg font-bold text-white">Business</span>
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  SSO / SLA
                </span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="text-4xl font-extrabold text-white">$199</span>
                <span className="text-xs text-zinc-400">/month</span>
              </div>
              <ul className="space-y-2.5 text-xs text-zinc-200">
                {[
                  "25M monthly metered events envelope",
                  "Up to 250 Workspaces + DB-per-tenant Turso",
                  "SAML 2.0 / OIDC SSO + SCIM v2 provisioning",
                  "25 Custom Domains + 250 GB R2 / BYOS S3",
                  "99.9% SLA + Vanta/SIEM immutable audit",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <Link
              href="/dashboard?upgrade=business"
              className="w-full py-3 rounded-2xl bg-cyan-700 hover:bg-cyan-600 text-center text-xs font-bold text-white transition"
            >
              Launch Business Org
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-zinc-400">
          <div className="px-4 py-2 rounded-full bg-zinc-900 border border-zinc-800">
            Add-on: <span className="text-white font-semibold">Extra Event Envelope</span> (+$10/mo per 1M events)
          </div>
          <div className="px-4 py-2 rounded-full bg-zinc-900 border border-zinc-800">
            Add-on: <span className="text-white font-semibold">Extra Custom Domain</span> (+$5/mo per domain)
          </div>
          <div className="px-4 py-2 rounded-full bg-zinc-900 border border-zinc-800">
            Add-on: <span className="text-white font-semibold">Extra R2 Storage</span> (+$3/mo per 25 GB)
          </div>
        </div>
      </section>

      {/* Maintainer CLI Section */}
      <section id="cli" className="max-w-7xl mx-auto px-4 sm:px-6 py-20 border-t border-zinc-900">
        <div className="p-8 sm:p-12 rounded-3xl bg-gradient-to-r from-zinc-900 via-zinc-900/90 to-zinc-900 border border-zinc-800 flex flex-col lg:flex-row items-center justify-between gap-8">
          <div className="space-y-4 max-w-xl">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 text-xs font-semibold">
              <Terminal className="w-3.5 h-3.5" />
              <span>Companion CLI</span>
            </div>
            <h3 className="text-2xl sm:text-3xl font-extrabold text-white">
              Control DevPulse From Your Terminal
            </h3>
            <p className="text-zinc-400 text-sm leading-relaxed">
              Check downloads, stars, and crash logs without leaving tmux or VS Code. Install globally via npm or pip:
            </p>
            <div className="space-y-2 font-mono text-xs text-zinc-300">
              <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-between">
                <span>devpulse status</span>
                <span className="text-zinc-400"># Prints stars, downloads & MRR</span>
              </div>
              <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-between">
                <span>devpulse crashes</span>
                <span className="text-zinc-400"># Streams latest unhandled errors</span>
              </div>
            </div>
          </div>

          <div className="w-full lg:w-auto">
            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center gap-2 px-8 py-4 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white shadow-xl shadow-indigo-600/30 transition w-full lg:w-auto"
            >
              <span>Go To Headquarters</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* FAQ & Technical Answers (SEO + AI Answer Engines) */}
      <section id="faq" className="max-w-5xl mx-auto w-full px-4 sm:px-6 py-16 border-t border-zinc-900 space-y-8">
        <div className="text-center space-y-2">
          <span className="text-xs font-bold uppercase tracking-widest text-indigo-400">
            Frequently Asked Questions
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            Built for Open-Source Maintainers &amp; Engineering Teams
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {HOME_FAQ_ITEMS.map((item) => (
            <article
              key={item.q}
              className="p-5 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-2"
            >
              <h3 className="text-sm font-bold text-white">{item.q}</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">{item.a}</p>
            </article>
          ))}
        </div>
      </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-900 bg-zinc-950 py-10 px-4 sm:px-6 text-xs text-zinc-400 mt-auto">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-indigo-400" />
            <span className="font-bold text-zinc-300">DevPulse</span>
            <span>&bull;</span>
            <span>Unified Developer Headquarters &amp; Mission Control</span>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-zinc-400">
            <Link href="/dashboard?demo=1" className="hover:text-white transition">Live Demo</Link>
            <Link href="/ossinsight-alternative" className="hover:text-white transition">OSSInsight Alt</Link>
            <Link href="/report/ritual-core" className="hover:text-white transition">Bug Portal</Link>
            <Link href="/docs" className="hover:text-white transition">Docs</Link>
            <Link href="/accessibility" className="hover:text-white transition">Accessibility</Link>
            <Link href="/trust" className="hover:text-white transition">Trust &amp; DPA</Link>
            <Link href="/privacy" className="hover:text-white transition">Privacy</Link>
            <Link href="/terms" className="hover:text-white transition">Terms</Link>
            <a href="/openapi.json" className="hover:text-white transition">OpenAPI</a>
            <a href="/llms.txt" className="hover:text-white transition">llms.txt</a>
            <a href="https://github.com/RitualDev-Lab/devpulse" target="_blank" rel="noreferrer" className="hover:text-white transition">
              GitHub
            </a>
            <a href={`${PUBLIC_APP_URL}`} className="hover:text-white transition">
              {PORTAL_DOMAIN}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
