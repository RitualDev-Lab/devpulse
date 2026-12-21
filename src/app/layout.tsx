import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import { PRESET_THEMES } from "@/lib/layout/css-scoper";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import "./globals.css";

const ALLOWED_THEMES = new Set([
  "dark",
  "devpulse-dark",
  "cyber-neon",
  "tokyo-night",
  "emerald-matrix",
  ...PRESET_THEMES.map((t) => t.id),
]);

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  themeColor: "#09090b",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  metadataBase: new URL(PUBLIC_APP_URL),
  title: {
    default: "DevPulse — Developer Headquarters & Multi-Registry Telemetry Engine",
    template: "%s | DevPulse",
  },
  description:
    "Open-source developer mission control unifying GitHub, GitLab, Bitbucket & Codeberg PRs, 23+ package registries, OpenTelemetry traces, Loki logs, runtime crash diagnostics, SBOM CVEs, MCP analytics, and Stripe/Dodo MRR.",
  applicationName: "DevPulse",
  authors: [{ name: "RitualDev-Lab", url: "https://github.com/RitualDev-Lab/devpulse" }],
  creator: "RitualDev-Lab",
  publisher: "RitualDev-Lab",
  keywords: [
    "DevPulse",
    "developer telemetry",
    "OSSInsight alternative",
    "Sentry alternative",
    "npm download stats",
    "PyPI download analytics",
    "multi-registry telemetry",
    "GitHub README SVG badges",
    "OpenTelemetry dashboard",
    "Loki logs",
    "crash reporting SDK",
    "Core Web Vitals RUM",
    "cookie-free analytics",
    "SBOM vulnerability scanner",
    "MCP analytics",
    "Cloudflare Pages telemetry",
    "Turso libSQL",
  ],
  alternates: {
    canonical: "/",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "32x32" },
    ],
    shortcut: "/icon.svg",
    apple: "/icon.svg",
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: PUBLIC_APP_URL,
    siteName: "DevPulse",
    title: "DevPulse — One Mission Control for Every Star, Download, Crash & Dollar",
    description:
      "Unify Multi-Git PRs, 23+ package registries, OpenTelemetry traces, Loki logs, crash symbolication, SBOM CVEs, MCP analytics, and Stripe/Dodo MRR.",
    images: [
      {
        url: "/api/og?mode=home",
        width: 1200,
        height: 630,
        alt: "DevPulse — Unified Developer Headquarters & Multi-Registry Telemetry Engine",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "DevPulse — Developer Headquarters & Multi-Registry Telemetry",
    description:
      "Open-source mission control for GitHub/GitLab PRs, 23+ registries, OTLP traces, crash diagnostics, SBOM CVEs & MRR.",
    images: ["/api/og?mode=home"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  category: "developer tools",
  verification: {
    ...(process.env.GOOGLE_SITE_VERIFICATION
      ? { google: process.env.GOOGLE_SITE_VERIFICATION }
      : {}),
    ...(process.env.BING_SITE_VERIFICATION
      ? { other: { "msvalidate.01": process.env.BING_SITE_VERIFICATION } }
      : {}),
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  let activeTheme = "dark";
  try {
    const c = await cookies();
    const pref = c.get("dp_theme")?.value;
    if (pref && ALLOWED_THEMES.has(pref)) {
      activeTheme = pref;
    }
  } catch {
    // ignore during static prerendering
  }

  return (
    <html
      lang="en"
      data-theme={activeTheme}
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased dark`}
    >
      <head>
        <link rel="alternate" type="text/plain" title="LLMs Context" href="/llms.txt" />
        <link rel="alternate" type="text/plain" title="LLMs Full Reference" href="/llms-full.txt" />
        <link rel="alternate" type="application/json" title="OpenAPI Specification" href="/openapi.json" />
        <link rel="help" title="AI Plugin Discovery" href="/.well-known/ai-plugin.json" />
      </head>
      <body suppressHydrationWarning className="min-h-full flex flex-col bg-zinc-950 text-zinc-100">{children}</body>
    </html>
  );
}
