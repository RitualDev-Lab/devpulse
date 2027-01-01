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
  Package,
  Lock,
  Layers,
  Scale,
  SlidersHorizontal,
} from "lucide-react";
import { AuthButton } from "@/components/auth/AuthButton";
import { loadPublicShowcasePreview } from "@/lib/dashboard/public-preview";
import { HomeTelemetryShowcase } from "@/components/home/HomeTelemetryShowcase";
import { HomePricingSection } from "@/components/home/HomePricingSection";
import { HomeQuickProofWedge } from "@/components/home/HomeQuickProofWedge";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "DevPulse — All-in-One Modular Telemetry for Packages, Repos & Apps",
  description:
    "Why open npmjs, PyPI, Sentry, Socket.dev, and GA4 separately? Track daily package downloads, repo traffic past GitHub's 14-day limit, Sentry/OTel crashes, and CVEs in one modular workspace.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "DevPulse — All-in-One Modular Developer Headquarters",
    description:
      "Daily npm/PyPI downloads, permanent Git traffic, Sentry + OTel crashes & traces, and Socket-grade CVE alerts in one modular dashboard.",
    url: "/",
    images: [
      {
        url: "/api/og?mode=home",
        width: 1200,
        height: 630,
        alt: "DevPulse — All-in-One Modular Developer Headquarters",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "DevPulse — All-in-One Modular Developer Headquarters",
    description:
      "Daily npm/PyPI downloads, Sentry + OTel crash ingest, CVE scanning & modular Settings ON/OFF controls.",
    images: ["/api/og?mode=home"],
  },
};

const WHY_ONE_PLACE = [
  {
    replaces: "npmjs.com & PyPI.org",
    question: "Why check npmjs or PyPI if they hide daily analysis?",
    answer:
      "Registries show static totals without clear daily curves, release spikes, or cross-ecosystem rollups. DevPulse tracks daily download trends across 23+ registries in one view.",
    icon: Package,
    accent: "text-cyan-400 bg-cyan-500/10 border-cyan-500/20",
  },
  {
    replaces: "Expensive Sentry Seats",
    question: "Why pay steep per-seat Sentry bills?",
    answer:
      "Point any official Sentry SDK or OpenTelemetry client straight to DevPulse. Get crash grouping, source maps, OTLP traces, and Loki logs with predictable free & flat event caps.",
    icon: Zap,
    accent: "text-amber-400 bg-amber-500/10 border-amber-500/20",
  },
  {
    replaces: "Socket.dev & 14-day Git Logs",
    question: "Why open Socket.dev or re-check GitHub every week?",
    answer:
      "GitHub deletes clone & view stats after 14 days, and security scanners live in separate tabs. DevPulse stores permanent traffic history alongside OSV CVE scans and CycloneDX SBOMs.",
    icon: ShieldCheck,
    accent: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
  },
  {
    replaces: "Bloated Multi-Tool Dashboards",
    question: "Only ship a Web App, or only Git + npm?",
    answer:
      "Flip any module ON or OFF in Settings. Keep only Web/App SDKs + crashes when you have no Git repo — or only Git + npm daily downloads with zero Web Audit clutter.",
    icon: SlidersHorizontal,
    accent: "text-indigo-400 bg-indigo-500/10 border-indigo-500/20",
  },
];

const HOME_FAQ_ITEMS = [
  {
    q: "If I only have a Website or Mobile App (no Git, no npm), do I see package tabs?",
    a: "No. Pick 'Web / App SDK Only' in Onboarding or Settings → Modules (On / Off) to turn off Git, Packages, Security SBOM, and MCP so you only see Web/App SDKs, Daily Users, Crashes, and Uptime.",
  },
  {
    q: "If I only maintain a Git repo + npm/PyPI package, can I turn off Web Audit and SEO?",
    a: "Yes. Choosing the Packages preset or flipping off Analytics turns off Web Audit, Google Search Console, Feature Flags, and Revenue — keeping only daily package downloads, Git traffic history, CVEs, and optional crash reports.",
  },
  {
    q: "Can I keep using standard Sentry and OpenTelemetry SDKs without vendor lock-in?",
    a: "Yes. DevPulse ingests standard Sentry envelopes and OpenTelemetry OTLP/Loki payloads directly, while devpulse-sdk (PyPI/Crates) and @ritualdev-lab/devpulse-js stay tiny for flags, feedback, and CLI uploads.",
  },
  {
    q: "How does pricing avoid surprise overages, and can I self-host?",
    a: "Every cloud plan has a strict monthly event cap (50k Free, 1M Pro, 5M Team, 25M Business) and returns HTTP 429 cleanly instead of surprise auto-charges — or self-host the MIT core for $0.",
  },
];

const OFFICIAL_PACKAGES = [
  {
    name: "@ritualdev-lab/devpulse-js",
    registry: "npm",
    url: "https://www.npmjs.com/package/@ritualdev-lab/devpulse-js",
    install: "npm i @ritualdev-lab/devpulse-js",
    purpose: "Lightweight Web/Node RUM, flags & feedback (<2 KB).",
  },
  {
    name: "@ritualdev-lab/devpulse-next",
    registry: "npm",
    url: "https://www.npmjs.com/package/@ritualdev-lab/devpulse-next",
    install: "npm i @ritualdev-lab/devpulse-next",
    purpose: "Next.js App Router error boundary & source-map config.",
  },
  {
    name: "@ritualdev-lab/devpulse-cli",
    registry: "npm",
    url: "https://www.npmjs.com/package/@ritualdev-lab/devpulse-cli",
    install: "npm i -g @ritualdev-lab/devpulse-cli",
    purpose: "Terminal stars, daily downloads, crashes & symbol uploads.",
  },
  {
    name: "@ritualdev-lab/devpulse-mcp",
    registry: "npm",
    url: "https://www.npmjs.com/package/@ritualdev-lab/devpulse-mcp",
    install: "npx @ritualdev-lab/devpulse-mcp",
    purpose: "MCP bridge for Claude, Cursor & coding agents.",
  },
  {
    name: "@ritualdev-lab/devpulse-react-native",
    registry: "npm",
    url: "https://www.npmjs.com/package/@ritualdev-lab/devpulse-react-native",
    install: "npx expo install @ritualdev-lab/devpulse-react-native",
    purpose: "Expo/Hermes crash capture, source maps & offline MMKV queue.",
  },
  {
    name: "devpulse-sdk",
    registry: "PyPI",
    url: "https://pypi.org/project/devpulse-sdk/",
    install: "pip install devpulse-sdk",
    purpose: "Python flags, feedback & symbol-map CLI helper.",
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
          "https://www.npmjs.com/org/ritualdev-lab",
          "https://pypi.org/project/devpulse-sdk/",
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
        softwareVersion: "1.0.2",
        description:
          "Modular all-in-one developer headquarters: daily downloads across 23+ package registries, permanent Git traffic snapshots, Sentry + OTel crash/trace/log ingest, and OSV CVE scanning.",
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

      {/* Clean Sticky Navigation */}
      <header className="w-full border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur-xl sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-cyan-400 p-[1px]">
              <div className="w-full h-full bg-zinc-950 rounded-[11px] flex items-center justify-center">
                <Activity className="w-4 h-4 text-indigo-400" />
              </div>
            </div>
            <span className="font-extrabold text-white text-base tracking-tight">DevPulse</span>
            <span className="hidden sm:inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              Modular HQ
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-5 text-xs font-medium text-zinc-400">
            <a href="#why" className="hover:text-white transition">Why One Place</a>
            <a href="#showcase" className="hover:text-white transition">Live Preview</a>
            <a href="#pricing" className="hover:text-white transition">Pricing</a>
            <Link href="/docs" className="hover:text-white transition">Docs</Link>
            <Link href="/security" className="hover:text-white transition">Security</Link>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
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
        {/* Crisp, Goal-Driven Hero */}
        <section className="relative overflow-hidden pt-14 pb-12 sm:pt-20 sm:pb-14">
          <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] h-[300px] bg-indigo-500/12 rounded-full blur-[120px] pointer-events-none" />

          <div className="max-w-5xl mx-auto px-4 sm:px-6 relative z-10 text-center space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-zinc-300">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>Modular by Default &bull; Turn Every Feature ON or OFF</span>
            </div>

            <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white leading-[1.1]">
              Why open npmjs, Sentry, Socket.dev &amp; GitHub{" "}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-emerald-400">
                in 5 separate tabs?
              </span>
            </h1>

            <p className="text-sm sm:text-base text-zinc-400 max-w-2xl mx-auto leading-relaxed">
              Get daily package downloads across 23+ registries, permanent Git traffic past GitHub&apos;s
              14-day limit, standard Sentry + OTel crash/trace monitoring, and OSV CVE checks in one
              lightweight workspace. Turn off everything you don&apos;t use.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-bold text-white shadow-lg shadow-indigo-600/25 transition"
              >
                <span>Connect Your Stack Free</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/dashboard?demo=1"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-sm font-semibold text-zinc-200 transition"
              >
                <span>Try Interactive Demo</span>
              </Link>
              <Link
                href="/ossinsight-alternative"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-xs font-semibold text-cyan-300 transition"
              >
                <span>OSSInsight Badge Alternative →</span>
              </Link>
            </div>

            <HomeQuickProofWedge />
          </div>
        </section>

        {/* Core Value: Why Put Everything in One Modular Place */}
        <section id="why" className="max-w-7xl mx-auto px-4 sm:px-6 pb-14">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {WHY_ONE_PLACE.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.replaces}
                  className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className={`w-9 h-9 rounded-xl border flex items-center justify-center ${item.accent}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-400">
                      {item.replaces}
                    </span>
                  </div>
                  <h2 className="text-sm font-bold text-white leading-snug">{item.question}</h2>
                  <p className="text-xs text-zinc-400 leading-relaxed">{item.answer}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Interactive Stack Switcher + Live Preview Showcase */}
        <HomeTelemetryShowcase preview={preview} />

        {/* Compact Published Packages & Open Registry Coverage */}
        <section id="ecosystems" className="max-w-7xl mx-auto px-4 sm:px-6 py-12 border-t border-zinc-900 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-widest text-cyan-400">
                Standard SDKs &amp; Package CLI
              </span>
              <h2 className="text-xl sm:text-2xl font-extrabold text-white mt-0.5">
                Official Packages on npm &amp; PyPI + 23 Tracked Registries
              </h2>
            </div>
            <Link
              href="/docs"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-200 transition"
            >
              <Terminal className="w-3.5 h-3.5 text-cyan-400" />
              <span>SDK Docs</span>
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {OFFICIAL_PACKAGES.map((pkg) => (
              <a
                key={pkg.name}
                href={pkg.url}
                target="_blank"
                rel="noreferrer"
                className="p-3.5 rounded-xl bg-zinc-900/60 border border-zinc-800 hover:border-cyan-500/40 space-y-2 flex flex-col justify-between transition"
              >
                <div className="space-y-1">
                  <span
                    className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      pkg.registry === "PyPI"
                        ? "bg-amber-500/10 text-amber-300 border-amber-500/30"
                        : "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                    }`}
                  >
                    {pkg.registry}
                  </span>
                  <div className="text-xs font-mono font-bold text-cyan-300 truncate">{pkg.name}</div>
                  <p className="text-[11px] text-zinc-400 leading-snug">{pkg.purpose}</p>
                </div>
                <div className="px-2 py-1 rounded bg-zinc-950 border border-zinc-800 font-mono text-[10px] text-zinc-300 truncate">
                  {pkg.install}
                </div>
              </a>
            ))}
          </div>
        </section>

        {/* Interactive Pricing & Cost Estimator */}
        <HomePricingSection />

        {/* Compact Security, Privacy & Legal Bar */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 py-12 border-t border-zinc-900 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-extrabold text-white">
              Security, Privacy &amp; Governance Transparency
            </h2>
            <span className="text-xs text-zinc-400">Published policies, zero dark patterns</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <Link href="/security" className="p-4 rounded-xl bg-zinc-900/50 border border-zinc-800 hover:border-indigo-500/40 transition space-y-1.5 block">
              <div className="flex items-center gap-2 font-bold text-white">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Security &amp; Safe Harbor</span>
              </div>
              <p className="text-zinc-400">AES-256-GCM secrets, SSRF guard &amp; CVD policy.</p>
            </Link>
            <Link href="/privacy" className="p-4 rounded-xl bg-zinc-900/50 border border-zinc-800 hover:border-cyan-500/40 transition space-y-1.5 block">
              <div className="flex items-center gap-2 font-bold text-white">
                <Lock className="w-4 h-4 text-cyan-400" />
                <span>Privacy &amp; Cookies</span>
              </div>
              <p className="text-zinc-400">Cookie-free default tracker &amp; Google Limited Use.</p>
            </Link>
            <Link href="/terms" className="p-4 rounded-xl bg-zinc-900/50 border border-zinc-800 hover:border-amber-500/40 transition space-y-1.5 block">
              <div className="flex items-center gap-2 font-bold text-white">
                <Scale className="w-4 h-4 text-amber-400" />
                <span>Terms &amp; Fair Quotas</span>
              </div>
              <p className="text-zinc-400">Hard event caps, cancel anytime &amp; 14-day refunds.</p>
            </Link>
            <Link href="/trust" className="p-4 rounded-xl bg-zinc-900/50 border border-zinc-800 hover:border-purple-500/40 transition space-y-1.5 block">
              <div className="flex items-center gap-2 font-bold text-white">
                <Layers className="w-4 h-4 text-purple-400" />
                <span>Trust Center &amp; DPA</span>
              </div>
              <p className="text-zinc-400">Subprocessors, SOC telemetry &amp; India DPDP Act.</p>
            </Link>
          </div>
        </section>

        {/* Focused 4-Item FAQ */}
        <section id="faq" className="max-w-5xl mx-auto w-full px-4 sm:px-6 py-12 border-t border-zinc-900 space-y-6">
          <h2 className="text-xl font-extrabold text-white text-center">Quick Questions</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {HOME_FAQ_ITEMS.map((item) => (
              <article
                key={item.q}
                className="p-4 rounded-xl bg-zinc-900/50 border border-zinc-800 space-y-1.5"
              >
                <h3 className="text-xs font-bold text-white">{item.q}</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">{item.a}</p>
              </article>
            ))}
          </div>
        </section>
      </main>

      {/* Clean Footer */}
      <footer className="border-t border-zinc-900 bg-zinc-950 py-10 px-4 sm:px-6 text-xs text-zinc-400 mt-auto">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-indigo-400" />
              <span className="font-bold text-white">DevPulse by RitualDev Lab</span>
              <span className="text-zinc-400">&bull;</span>
              <span>MIT Core &amp; {PORTAL_DOMAIN}</span>
            </div>
            <p className="text-[11px] text-zinc-400">
              Security: <a href="mailto:security@ritualdev.in" className="underline">security@ritualdev.in</a> &bull;{" "}
              Privacy: <a href="mailto:privacy@ritualdev.in" className="underline">privacy@ritualdev.in</a> &bull;{" "}
              Legal: <a href="mailto:legal@ritualdev.in" className="underline">legal@ritualdev.in</a>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px]">
            <Link href="/dashboard?demo=1" className="hover:text-white transition">Demo</Link>
            <Link href="/docs" className="hover:text-white transition">Docs</Link>
            <Link href="/pkg/npm/%40ritualdev-lab/devpulse-js" className="hover:text-white transition">Packages</Link>
            <Link href="/ossinsight-alternative" className="hover:text-white transition">Badge Converter</Link>
            <Link href="/terms" className="hover:text-white transition">Terms</Link>
            <Link href="/privacy" className="hover:text-white transition">Privacy</Link>
            <Link href="/security" className="hover:text-white transition">Security</Link>
            <Link href="/trust" className="hover:text-white transition">Trust Center</Link>
            <a href="/llms.txt" className="hover:text-white transition">llms.txt</a>
            <a href="https://github.com/RitualDev-Lab/devpulse" target="_blank" rel="noreferrer" className="hover:text-white transition">
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
