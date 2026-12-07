import Link from "next/link";
import { ShieldCheck, Lock, FileText, ArrowLeft } from "lucide-react";

export const SUBPROCESSORS = [
  {
    name: "Cloudflare, Inc.",
    role: "Edge Compute, DDoS Mitigation, R2 Object Storage, Queues, Durable Objects & Turnstile",
    region: "Global Edge / Customer-Selected R2 Jurisdiction",
    dataTypes: "HTTP telemetry beacons, gzip-bounded OTLP/Loki payloads, >4 KB trace/stack artifacts, bot-challenge verification tokens",
    security: "SOC 2 Type II, ISO 27001, TLS 1.3, Native R2 + BYOS S3 Support",
  },
  {
    name: "Turso (ChiselStrike, Inc.)",
    role: "Serverless libSQL Primary Metadata & Tenant Store",
    region: "US East (`aws-us-east-2`)",
    dataTypes: "Workspace & project metadata, deduplicated crash fingerprints, tamper-evident audit chains, encrypted connector tokens (when persisted)",
    security: "SOC 2 Type II, TLS in transit, application-layer `withTenant` isolation + AES-256-GCM envelope encryption",
  },
  {
    name: "Supabase, Inc.",
    role: "Managed OAuth Authentication (`GitHub OAuth` / Session Issuance)",
    region: "United States / EU Managed Auth",
    dataTypes: "User ID, verified OAuth handle, email address, avatar URL (zero service-role admin storage)",
    security: "SOC 2 Type II, Publishable Client Keys, Short-lived Signed Edge Session Cache",
  },
  {
    name: "Dodo Payments",
    role: "Merchant of Record & Commercial Billing Webhooks",
    region: "Global MoR (PCI-DSS Level 1)",
    dataTypes: "Customer email, subscription plan entitlements, webhook event IDs (signed via Standard Webhooks HMAC-SHA256)",
    security: "PCI-DSS Level 1, GST/VAT Compliance, No raw card PAN touches DevPulse servers",
  },
] as const;

export function TrustShell({
  title,
  subtitle,
  activeTab,
  children,
}: {
  title: string;
  subtitle: string;
  activeTab: "trust" | "security" | "privacy" | "terms" | "subprocessors" | "dpdp";
  children: React.ReactNode;
}) {
  const tabs = [
    { id: "trust", label: "Trust & DPA Addendum", href: "/trust" },
    { id: "security", label: "Security & Disclosure", href: "/security" },
    { id: "privacy", label: "Privacy Policy", href: "/privacy" },
    { id: "terms", label: "Terms of Service", href: "/terms" },
    { id: "subprocessors", label: "Subprocessor Registry", href: "/privacy/subprocessors" },
    { id: "dpdp", label: "India DPDP Act 2023", href: "/privacy/dpdp" },
  ] as const;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 py-10 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to DevPulse</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>DevPulse Cloud Compliance Posture</span>
          </span>
        </div>

        <header className="space-y-3 border-b border-zinc-800 pb-6">
          <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider">
            <Lock className="w-3.5 h-3.5" />
            <span>RitualDev Lab • Security, Trust &amp; Legal Addendum</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-white">{title}</h1>
          <p className="text-sm text-zinc-400 leading-relaxed max-w-3xl">{subtitle}</p>

          <nav className="flex flex-wrap gap-2 pt-3" aria-label="Trust and privacy sections">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTab;
              return (
                <Link
                  key={tab.id}
                  href={tab.href}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                    isActive
                      ? "bg-indigo-600/20 border-indigo-500/50 text-indigo-200"
                      : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700"
                  }`}
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>
        </header>

        <main className="space-y-8">{children}</main>

        <footer className="border-t border-zinc-800 pt-6 flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-400">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5" />
              <span>
                Security &amp; DPA requests:{" "}
                <a href="mailto:security@ritualdev.in" className="text-zinc-300 hover:text-white underline">
                  security@ritualdev.in
                </a>
              </span>
            </span>
            <Link href="/security" className="text-zinc-400 hover:text-white underline">
              Security &amp; CVD
            </Link>
            <Link href="/privacy" className="text-zinc-400 hover:text-white underline">
              Privacy Policy
            </Link>
            <Link href="/terms" className="text-zinc-400 hover:text-white underline">
              Terms of Service
            </Link>
            <a href="/.well-known/security.txt" className="text-zinc-400 hover:text-white underline">
              security.txt
            </a>
            <Link href="/accessibility" className="text-zinc-400 hover:text-white underline">
              Accessibility (WCAG 2.2 AA)
            </Link>
          </div>
          <span>Effective: December 2026 • RitualDev Lab</span>
        </footer>
      </div>
    </div>
  );
}
