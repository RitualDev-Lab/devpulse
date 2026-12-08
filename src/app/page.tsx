import { PORTAL_DOMAIN, PUBLIC_APP_URL } from "@/lib/config/app-url";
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
  Lock,
  Layers,
  Scale,
} from "lucide-react";
import { AuthButton } from "@/components/auth/AuthButton";
import { loadPublicShowcasePreview } from "@/lib/dashboard/public-preview";
import { HomeTelemetryShowcase } from "@/components/home/HomeTelemetryShowcase";
import { HomePricingSection } from "@/components/home/HomePricingSection";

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
    a: "DevPulse is an open-source developer headquarters and telemetry engine built by RitualDev-Lab. It consolidates GitHub, GitLab, Bitbucket, and Codeberg repository activity, 23+ package registries (npm, PyPI, Crates.io, Docker, Go, NuGet, Homebrew), runtime crash reporting, OpenTelemetry OTLP traces, Loki logs, cookie-free by default web analytics, SBOM CVE scanning, MCP analytics, and Stripe/Dodo MRR into a single modular dashboard.",
  },
  {
    q: "If I only ship a website, a package, or an MCP server, do I see unused tabs?",
    a: "No. DevPulse adapts its workspace sidebar automatically based on what you connect — or lets you lock a custom focus preset (Website Only, Packages Only, MCP Only, or Full HQ) so unrelated tabs stay hidden.",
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
    q: "How does DevPulse pricing avoid surprise overage bills?",
    a: "Each cloud tier includes a clear monthly metered event envelope (50k Free, 1M Pro, 5M Team, 25M Business). When the envelope is reached, ingestion returns a structured HTTP 429 limit instead of auto-charging credit cards. Add +1M event packs ($10/mo), extra domains ($5/mo), or +25 GB R2 ($3/mo) only when needed — or self-host MIT for $0.",
  },
  {
    q: "How do billing, taxes, cancellations, and refunds work?",
    a: "Subscriptions and add-ons are processed by Dodo Payments (Merchant of Record), handling automated GST/VAT tax calculation and invoices. You can cancel anytime via the billing portal, and first-time paid upgrades include a 14-day refund window under our Terms of Service.",
  },
  {
    q: "Is DevPulse privacy-friendly, compliant with Google API Limited Use, and secure?",
    a: "Yes. /tracker.js runs cookie-free by default using rotating monthly visitor hashes, connector tokens use AES-256-GCM encryption (with optional zero-storage memory-only sync), Google Search Console uses read-only webmasters.readonly tokens under Limited Use rules, and researchers are protected by our Safe Harbor disclosure policy at /security.",
  },
  {
    q: "Can DevPulse be self-hosted or deployed on Cloudflare?",
    a: "Yes. DevPulse is MIT licensed and deployable on Cloudflare Pages/Workers + Turso libSQL + Cloudflare R2 via Wrangler, or self-hosted via Docker (ghcr.io/ritualdev-lab/devpulse) and Kubernetes Helm charts.",
  },
];

const ECOSYSTEM_GROUPS = [
  {
    group: "JavaScript, Web & Edge",
    registries: ["npm", "JSR", "VS Code Marketplace", "WordPress.org", "Firefox Add-ons"],
  },
  {
    group: "Python, Data & Scientific",
    registries: ["PyPI", "Anaconda / Conda", "CRAN (R)", "JuliaHub"],
  },
  {
    group: "Systems & Compiled",
    registries: ["Crates.io (Rust)", "Go Modules", "Conan / vcpkg (C++)", "SwiftPM", "Hackage"],
  },
  {
    group: "JVM, .NET, Mobile & Scripting",
    registries: ["Maven Central", "NuGet (.NET)", "pub.dev (Dart/Flutter)", "RubyGems", "Packagist (PHP)", "Hex.pm", "MetaCPAN", "LuaRocks"],
  },
  {
    group: "Containers & Packaging",
    registries: ["Docker Hub", "Homebrew", "GitHub Releases Assets"],
  },
];

const OFFICIAL_PACKAGES = [
  {
    name: "@ritualdev-lab/devpulse-cli",
    registry: "npm",
    url: "https://www.npmjs.com/package/@ritualdev-lab/devpulse-cli",
    install: "npm i -g @ritualdev-lab/devpulse-cli",
    purpose: "Terminal HQ for stars, downloads, crashes & symbol upload.",
  },
  {
    name: "@ritualdev-lab/devpulse-js",
    registry: "npm",
    url: "https://www.npmjs.com/package/@ritualdev-lab/devpulse-js",
    install: "npm i @ritualdev-lab/devpulse-js",
    purpose: "Zero-bloat Web/Node crash capture, RUM Vitals, flags & events.",
  },
  {
    name: "@ritualdev-lab/devpulse-next",
    registry: "npm",
    url: "https://www.npmjs.com/package/@ritualdev-lab/devpulse-next",
    install: "npm i @ritualdev-lab/devpulse-next",
    purpose: "Drop-in App Router provider, ErrorBoundary & Server error hook.",
  },
  {
    name: "@ritualdev-lab/devpulse-mcp",
    registry: "npm",
    url: "https://www.npmjs.com/package/@ritualdev-lab/devpulse-mcp",
    install: "npx @ritualdev-lab/devpulse-mcp",
    purpose: "Connect Claude/Cursor/IDEs to live project health via MCP.",
  },
  {
    name: "devpulse-sdk",
    registry: "PyPI",
    url: "https://pypi.org/project/devpulse-sdk/",
    install: "pip install devpulse-sdk",
    purpose: "Zero-dependency Python SDK with exception hooks, retry queue & CLI.",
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
      <header className="w-full border-b border-zinc-800/80 bg-zinc-950/75 backdrop-blur-xl sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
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

          <nav className="hidden lg:flex items-center gap-5 text-xs font-medium text-zinc-400">
            <a href="#showcase" className="hover:text-white transition">Visualizations</a>
            <a href="#ecosystems" className="hover:text-white transition">23+ Ecosystems</a>
            <a href="#features" className="hover:text-white transition">Features</a>
            <Link href="/ossinsight-alternative" className="hover:text-white transition">OSSInsight Alt</Link>
            <a href="#pricing" className="hover:text-white transition">Pricing</a>
            <Link href="/security" className="hover:text-white transition">Security</Link>
            <Link href="/trust" className="hover:text-white transition">Trust &amp; Legal</Link>
            <Link href="/docs" className="hover:text-white transition">Docs</Link>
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
        <section className="relative overflow-hidden pt-14 pb-12 sm:pt-20 sm:pb-16">
          <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[640px] h-[360px] bg-indigo-500/15 rounded-full blur-[120px] pointer-events-none" />
          <div className="absolute top-1/3 left-1/3 w-[320px] h-[220px] bg-emerald-500/10 rounded-full blur-[100px] pointer-events-none" />

          <div className="max-w-7xl mx-auto px-4 sm:px-6 relative z-10 text-center space-y-7">
            <div className="inline-flex flex-wrap items-center justify-center gap-2 px-3.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-zinc-300">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="font-semibold text-emerald-400">Zero-Leak Sovereign Telemetry</span>
              <span className="text-zinc-400">&bull;</span>
              <span>3D WebGL Visual Engines, Cookie-Free RUM, 23+ Registries &amp; Self-Hostable MIT</span>
            </div>

            <h1 className="text-4xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight text-white max-w-5xl mx-auto leading-[1.08]">
              Visual Mission Control for Every{" "}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-400 via-cyan-400 to-emerald-400">
                Repo, Package, MCP Tool &amp; Dollar.
              </span>
            </h1>

            <p className="text-base sm:text-lg text-zinc-400 max-w-3xl mx-auto leading-relaxed">
              Stop drowning in walls of text across 8 browser tabs. DevPulse unifies GitHub/GitLab/Bitbucket/Codeberg,
              23+ package registries, OpenTelemetry traces, Loki logs, crash replay, SBOM CVEs, MCP agent telemetry, and
              Stripe/Dodo revenue inside interactive <strong>deck.gl</strong>, <strong>Three.js</strong>,{" "}
              <strong>Apache ECharts GL</strong>, and <strong>Plotly 3D</strong> canvases.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-4 pt-1">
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
                <span>Explore Live Demo Workspace</span>
              </Link>
              <a
                href="#pricing"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-sm font-semibold text-zinc-300 hover:text-white transition"
              >
                <span>Transparent Pricing &amp; Estimator</span>
              </a>
            </div>

            {/* Key Quantitative Platform Highlights */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-4xl mx-auto pt-2 text-left">
              {[
                { label: "Package Registries", value: "23+ Ecosystems", sub: "npm, PyPI, Crates, Docker, Go..." },
                { label: "Visual Engines", value: "4 WebGL Suites", sub: "deck.gl, R3F 3D, ECharts GL, Plotly" },
                { label: "Tracking Footprint", value: "<2 KB Script", sub: "Cookie-free default, rotating hash" },
                { label: "Deployment Model", value: "Cloud or MIT", sub: "Cloudflare Edge, Docker & K8s Helm" },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="p-3.5 rounded-2xl bg-zinc-900/70 border border-zinc-800/90 space-y-0.5"
                >
                  <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                    {stat.label}
                  </div>
                  <div className="text-sm sm:text-base font-extrabold text-white">{stat.value}</div>
                  <div className="text-[11px] text-zinc-400 truncate">{stat.sub}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Visual-First Interactive 3D & 2D Showcase */}
        <HomeTelemetryShowcase preview={preview} />

        {/* Problem -> Solution Pillars */}
        <section id="about" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 border-t border-zinc-900">
          <div className="max-w-3xl mx-auto text-center space-y-3 mb-12">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 text-xs font-semibold">
              Why Graphical Telemetry Beats Scattered Logs
            </div>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
              Built for Maintainers, Platform Teams &amp; AI Builders
            </h2>
            <p className="text-zinc-400 leading-relaxed text-sm sm:text-base">
              GitHub purges clone/traffic history after 14 days, Sentry charges steep seat &amp; replay premiums, and MCP
              agents often run blind without tool latency or token governance. DevPulse keeps lifetime snapshots cleanly visualized.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-6 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center font-bold">
                1
              </div>
              <h3 className="font-bold text-white text-base">Permanent Historical Snapshots</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Continuous daily snapshots store stars, clones, referrer funnels, release assets, and downloads in
                Turso libSQL forever — plus dynamic SVG badges replacing retiring OSSInsight embeds.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/10 text-red-400 flex items-center justify-center font-bold">
                2
              </div>
              <h3 className="font-bold text-white text-base">Instant Crash Pings &amp; Auto-Rollback</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Ingest Sentry v11 or native SDK crashes with source-map/DWARF symbolication, R2 replay timelines,
                Discord/Slack/Telegram/PagerDuty interactive alerts, and flag error auto-rollback.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center font-bold">
                3
              </div>
              <h3 className="font-bold text-white text-base">Revenue, SEO &amp; MCP Governance</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Correlate documentation visitors and Google Search Console keywords with Stripe/Dodo MRR — and enforce
                tool allowlists, token budgets, and latency baselines across MCP agent fleets.
              </p>
            </div>
          </div>
        </section>

        {/* Feature Pillars Deep Dive */}
        <section id="features" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 border-t border-zinc-900">
          <div className="max-w-3xl mx-auto text-center space-y-3 mb-12">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 text-xs font-semibold">
              Explore Every Module Live
            </div>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
              Six Deep Modules, Zero Unwanted Clutter
            </h2>
            <p className="text-zinc-400 leading-relaxed text-sm">
              Click any card below to inspect that live interactive view in demo mode immediately.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            <Link href="/dashboard/packages?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-indigo-500/40 transition space-y-3 block">
              <Package className="w-6 h-6 text-indigo-400" />
              <h4 className="font-bold text-white text-sm">23+ Ecosystem &amp; Multi-Git Tracking</h4>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Unifies npm, PyPI, Crates.io, Docker, NuGet, Go, Packagist &amp; Homebrew alongside GitHub, GitLab, Bitbucket &amp; Codeberg PRs.
              </p>
            </Link>

            <Link href="/dashboard/mcp?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-cyan-500/40 transition space-y-3 block">
              <Cpu className="w-6 h-6 text-cyan-400" />
              <h4 className="font-bold text-white text-sm">OTEL Tracing, Loki Logs &amp; MCP Analytics</h4>
              <p className="text-xs text-zinc-400 leading-relaxed">
                3D span call-graphs, live-tail Loki logs, 3D tool scatter matrices (Latency × Tokens × Cost), and allowlist policy audits.
              </p>
            </Link>

            <Link id="revenue" href="/dashboard/revenue?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-emerald-500/40 transition space-y-3 block">
              <DollarSign className="w-6 h-6 text-emerald-400" />
              <h4 className="font-bold text-white text-sm">Stripe &amp; Dodo Payments Revenue</h4>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Track MRR, 30-day net volume, active subscribers, and first-touch developer attribution with 100% read-only or ephemeral keys.
              </p>
            </Link>

            <Link href="/dashboard/crashes?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-amber-500/40 transition space-y-3 block">
              <Zap className="w-6 h-6 text-amber-400" />
              <h4 className="font-bold text-white text-sm">Crash Replay, RUM &amp; 12 Language SDKs</h4>
              <p className="text-xs text-zinc-400 leading-relaxed">
                R2 session replay timelines, 3D Core Web Vitals (LCP/INP/CLS), source map/DWARF symbolication, and lightweight polyglot SDKs.
              </p>
            </Link>

            <Link href="/dashboard/analytics?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-blue-500/40 transition space-y-3 block">
              <Globe className="w-6 h-6 text-blue-400" />
              <h4 className="font-bold text-white text-sm">3D Geo Analytics, SEO Audits &amp; Flags</h4>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Interactive deck.gl geo globe, Sankey funnel drop-off diagrams, Google Search Console insights, SEO site crawls &amp; A/B rollbacks.
              </p>
            </Link>

            <Link href="/dashboard/security?demo=1" className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-800 hover:border-purple-500/40 transition space-y-3 block">
              <ShieldCheck className="w-6 h-6 text-purple-400" />
              <h4 className="font-bold text-white text-sm">SBOM Sunbursts, OSV Fix PRs &amp; SVG Badges</h4>
              <p className="text-xs text-zinc-400 leading-relaxed">
                OSV.dev advisory scanning, SPDX license matrix, 1-click GitHub Fix PRs, and dynamic shields like <code className="text-zinc-300">/api/badge/downloads/...svg</code>.
              </p>
            </Link>
          </div>
        </section>

        {/* Supported Ecosystems & Official Published Packages */}
        <section id="ecosystems" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 border-t border-zinc-900 space-y-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <span className="text-xs font-bold uppercase tracking-widest text-indigo-400">
                Universal Registry &amp; SDK Coverage
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                23+ Package Registries &amp; Official npm + PyPI Releases
              </h2>
              <p className="text-xs sm:text-sm text-zinc-400">
                Poll package download velocity, version adoption, and OSV CVE exposure natively — and instrument any stack using our published packages on npm and PyPI.
              </p>
            </div>
            <Link
              href="/docs"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-200 transition"
            >
              <span>Browse SDK Docs</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
            {ECOSYSTEM_GROUPS.map((item) => (
              <div
                key={item.group}
                className="p-4 rounded-2xl bg-zinc-900/50 border border-zinc-800 space-y-2.5"
              >
                <div className="text-xs font-bold text-white">{item.group}</div>
                <div className="flex flex-wrap gap-1.5">
                  {item.registries.map((reg) => (
                    <span
                      key={reg}
                      className="px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300"
                    >
                      {reg}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Official Published npm & PyPI Packages */}
          <div id="cli" className="p-6 sm:p-8 rounded-3xl bg-gradient-to-br from-zinc-900 via-zinc-900/90 to-indigo-950/20 border border-zinc-800 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-300">
                  <Terminal className="w-4 h-4" />
                  <span>Live on npm (@ritualdev-lab/*) &amp; PyPI (devpulse-sdk) v1.0.0</span>
                </div>
                <h3 className="text-xl sm:text-2xl font-extrabold text-white">
                  Official CLI, SDKs &amp; MCP Server
                </h3>
              </div>
              <Link
                href="/ossinsight-alternative"
                className="px-4 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-xs font-semibold text-indigo-200 transition"
              >
                Convert README Badges in 60s
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
              {OFFICIAL_PACKAGES.map((pkg) => (
                <a
                  key={pkg.name}
                  href={pkg.url}
                  target="_blank"
                  rel="noreferrer"
                  className="p-4 rounded-2xl bg-zinc-950/90 border border-zinc-800 hover:border-cyan-500/40 space-y-2.5 flex flex-col justify-between transition"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          pkg.registry === "PyPI"
                            ? "bg-amber-500/10 text-amber-300 border-amber-500/30"
                            : "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                        }`}
                      >
                        {pkg.registry}
                      </span>
                      <span className="text-[10px] text-zinc-400 font-mono">v1.0.0</span>
                    </div>
                    <div className="text-xs font-mono font-bold text-cyan-300 truncate">{pkg.name}</div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">{pkg.purpose}</p>
                  </div>
                  <div className="px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 font-mono text-[10px] text-zinc-200 truncate">
                    {pkg.install}
                  </div>
                </a>
              ))}
            </div>
          </div>
        </section>

        {/* Rich Interactive Pricing & Quota Estimator Section */}
        <HomePricingSection />

        {/* Security, Privacy & Governance Snapshot */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 py-16 border-t border-zinc-900 space-y-8">
          <div className="text-center max-w-2xl mx-auto space-y-2">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-400">
              Security, Privacy &amp; Governance Transparency
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Clear Boundaries Between Local CLI &amp; Hosted Cloud
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400">
              Every policy, subprocessor, cookie behavior, refund rule, and coordinated vulnerability contact is published openly.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <Link href="/security" className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 hover:border-indigo-500/40 transition space-y-2 block">
              <div className="flex items-center gap-2 font-bold text-white">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Security &amp; CVD Disclosure</span>
              </div>
              <p className="text-zinc-400 leading-relaxed">
                Safe Harbor for researchers, 24h acknowledgment SLA, AES-256-GCM credentials, SSRF guard &amp; PII redaction.
              </p>
              <span className="text-indigo-300 font-semibold inline-block">Read /security &rarr;</span>
            </Link>

            <Link href="/privacy" className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 hover:border-cyan-500/40 transition space-y-2 block">
              <div className="flex items-center gap-2 font-bold text-white">
                <Lock className="w-4 h-4 text-cyan-400" />
                <span>Privacy &amp; Cookie Policy</span>
              </div>
              <p className="text-zinc-400 leading-relaxed">
                Cookie-free default tracker, 7d–365d retention windows, Google Search Console Limited Use, 72h breach notice &amp; export API.
              </p>
              <span className="text-cyan-300 font-semibold inline-block">Read /privacy &rarr;</span>
            </Link>

            <Link href="/terms" className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 hover:border-amber-500/40 transition space-y-2 block">
              <div className="flex items-center gap-2 font-bold text-white">
                <Scale className="w-4 h-4 text-amber-400" />
                <span>Terms, Quotas &amp; Refunds</span>
              </div>
              <p className="text-zinc-400 leading-relaxed">
                MIT vs SaaS separation, zero surprise overages, Dodo Payments MoR taxes, cancel anytime, 14-day refund window &amp; 99.9% SLA credits.
              </p>
              <span className="text-amber-300 font-semibold inline-block">Read /terms &rarr;</span>
            </Link>

            <Link href="/trust" className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 hover:border-purple-500/40 transition space-y-2 block">
              <div className="flex items-center gap-2 font-bold text-white">
                <Layers className="w-4 h-4 text-purple-400" />
                <span>Trust Center, DPA &amp; DPDP</span>
              </div>
              <p className="text-zinc-400 leading-relaxed">
                Authorized subprocessor registry (Cloudflare, Turso, Supabase, Dodo), SIG-01 local-only separation &amp; India DPDP Act 2023 notice.
              </p>
              <span className="text-purple-300 font-semibold inline-block">Read /trust &rarr;</span>
            </Link>
          </div>
        </section>

        {/* FAQ Section */}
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

      {/* Structured Multi-Column Footer */}
      <footer className="border-t border-zinc-900 bg-zinc-950 py-14 px-4 sm:px-6 text-xs text-zinc-400 mt-auto">
        <div className="max-w-7xl mx-auto space-y-10">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-8">
            <div className="lg:col-span-2 space-y-3">
              <div className="flex items-center gap-2.5">
                <Activity className="w-4 h-4 text-indigo-400" />
                <span className="font-bold text-white text-sm">DevPulse by RitualDev-Lab</span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed max-w-sm">
                Unified developer headquarters for multi-Git repositories, 23+ package registries, 3D WebGL telemetry,
                OTLP traces, Loki logs, crash symbolication, MCP agents, and read-only SaaS revenue.
              </p>
              <p className="text-[11px] text-zinc-400">
                Security: <a href="mailto:security@ritualdev.in" className="text-zinc-300 underline">security@ritualdev.in</a> &bull;{" "}
                Privacy: <a href="mailto:privacy@ritualdev.in" className="text-zinc-300 underline">privacy@ritualdev.in</a> &bull;{" "}
                Legal: <a href="mailto:legal@ritualdev.in" className="text-zinc-300 underline">legal@ritualdev.in</a>
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="font-bold text-white uppercase tracking-wider text-[11px]">
                Product &amp; Demos
              </div>
              <ul className="space-y-2">
                <li><Link href="/dashboard?demo=1" className="hover:text-white transition">Full Mission Control Demo</Link></li>
                <li><Link href="/dashboard/packages?demo=1" className="hover:text-white transition">Packages &amp; SBOM Demo</Link></li>
                <li><Link href="/dashboard/mcp?demo=1" className="hover:text-white transition">MCP Agent Analytics</Link></li>
                <li><Link href="/ossinsight-alternative" className="hover:text-white transition">OSSInsight Badge Converter</Link></li>
                <li><Link href="/report/ritual-core" className="hover:text-white transition">Public Bug Portal</Link></li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <div className="font-bold text-white uppercase tracking-wider text-[11px]">
                Developers &amp; Pricing
              </div>
              <ul className="space-y-2">
                <li><Link href="/docs" className="hover:text-white transition">Documentation &amp; SDKs</Link></li>
                <li><Link href="/docs/devpulse-yaml" className="hover:text-white transition">devpulse.yaml Manifest</Link></li>
                <li><a href="#pricing" className="hover:text-white transition">Plans &amp; Cost Estimator</a></li>
                <li><a href="/openapi.json" className="hover:text-white transition">OpenAPI 3.1 Spec</a></li>
                <li><a href="/llms.txt" className="hover:text-white transition">llms.txt Index</a></li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <div className="font-bold text-white uppercase tracking-wider text-[11px]">
                Legal, Privacy &amp; Security
              </div>
              <ul className="space-y-2">
                <li><Link href="/terms" className="hover:text-white transition">Terms of Service</Link></li>
                <li><Link href="/privacy" className="hover:text-white transition">Privacy &amp; Cookies Policy</Link></li>
                <li><Link href="/security" className="hover:text-white transition">Security &amp; Vulnerability Disclosure</Link></li>
                <li><Link href="/trust" className="hover:text-white transition">Trust Center &amp; DPA</Link></li>
                <li><Link href="/privacy/subprocessors" className="hover:text-white transition">Subprocessor Registry</Link></li>
                <li><Link href="/privacy/dpdp" className="hover:text-white transition">India DPDP Act 2023</Link></li>
                <li><a href="/.well-known/security.txt" className="hover:text-white transition font-mono">/.well-known/security.txt</a></li>
                <li><Link href="/accessibility" className="hover:text-white transition">Accessibility (WCAG 2.2 AA)</Link></li>
              </ul>
            </div>
          </div>

          <div className="pt-6 border-t border-zinc-900 flex flex-wrap items-center justify-between gap-4 text-[11px] text-zinc-400">
            <span>
              &copy; {new Date().getFullYear()} RitualDev Lab &bull; Open-Source Core (MIT) &bull; DevPulse Cloud ({PORTAL_DOMAIN})
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <a href="https://github.com/RitualDev-Lab/devpulse" target="_blank" rel="noreferrer" className="hover:text-zinc-300 transition">
                GitHub Repository
              </a>
              <a href="https://github.com/sponsors/RitualDev-Lab" target="_blank" rel="noreferrer" className="hover:text-pink-300 transition">
                GitHub Sponsors
              </a>
              <iframe
                src="https://github.com/sponsors/RitualDev-Lab/button"
                title="Sponsor RitualDev-Lab"
                height={32}
                width={114}
                style={{ border: 0, borderRadius: "6px" }}
              />
              <Link href="/security" className="hover:text-zinc-300 transition">Safe Harbor</Link>
              <Link href="/terms#billing" className="hover:text-zinc-300 transition">Billing &amp; Refund Policy</Link>
              <a href={PUBLIC_APP_URL} className="hover:text-zinc-300 transition">{PORTAL_DOMAIN}</a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
