import type { Metadata } from "next";
import Link from "next/link";
import { SUBPROCESSORS, TrustShell } from "@/components/legal/TrustShell";

export const metadata: Metadata = {
  title: "Trust Center & Subprocessor DPA Addendum | DevPulse",
  description:
    "DevPulse Cloud Trust Portal, Data Processing Addendum (DPA), tenant isolation controls, and legal separation from RitualDev local-only SIG-01 CLI tools.",
  alternates: { canonical: "/trust" },
};

export default function TrustPage() {
  return (
    <TrustShell
      activeTab="trust"
      title="DevPulse Cloud Trust Center & DPA Addendum"
      subtitle="Clear architectural and legal separation between DevPulse Cloud (managed observability & telemetry SaaS) and RitualDev Lab's local-only SIG-01 developer security CLIs."
    >
      <section className="p-5 rounded-2xl bg-amber-950/20 border border-amber-700/40 space-y-2">
        <h2 className="text-sm font-bold text-amber-200">
          1. Scope Separation: DevPulse Cloud vs. Local-Only SIG-01 CLI Tools
        </h2>
        <p className="text-xs text-zinc-300 leading-relaxed">
          RitualDev&apos;s local CLI packages (e.g., local static analyzers that operate strictly inside your workstation or
          CI runner without uploading repository contents) follow our <strong>SIG-01 Zero-Data-Ingestion</strong> posture.{" "}
          <strong>DevPulse Cloud</strong> is an explicit opt-in hosted telemetry platform that processes crash traces,
          OTLP spans, structured logs, anonymized RUM analytics, public GitHub/package metadata, and billing events solely
          for projects you configure on Cloudflare, Turso, Supabase Auth, and Dodo Payments.
        </p>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-2">
          <h3 className="text-sm font-bold text-white">Tenant &amp; Secret Isolation</h3>
          <ul className="text-xs text-zinc-400 space-y-1.5 list-disc pl-4">
            <li>Mandatory application-layer `withTenant` scope guards + Business tier dedicated Turso DB-per-tenant provisioning (`getDbForOrganization`).</li>
            <li>Fine-grained RBAC + OpenFGA ABAC field permissions (`pii:unmask`, `billing:read`, `audit:export`, `alerts:ack`).</li>
            <li>Optional Zero-Storage / Ephemeral BYOK mode: supply npm/GitHub/payment keys per sync in memory without persisting to Turso.</li>
            <li>AES-256-GCM envelope encryption (`SECRET_ENCRYPTION_KEY`) for stored credentials and project secrets.</li>
            <li>Customer-owned S3/R2 bucket support (BYOS) and zero-egress Kubernetes/Helm runtime parity (`Postgres RLS` + `ClickHouse` + `OpenFGA`).</li>
          </ul>
        </div>
        <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-2">
          <h3 className="text-sm font-bold text-white">Edge, Network &amp; Compliance Assurance</h3>
          <ul className="text-xs text-zinc-400 space-y-1.5 list-disc pl-4">
            <li>Bounded decompression, metered event envelopes, &amp; AST-validated NL-to-SQL (`/api/v1/explore` via `node-sql-parser`).</li>
            <li>DNS-pinning SSRF egress filter blocking RFC 1918, loopback, and cloud metadata IPs on webhooks, monitors &amp; gateway redirects.</li>
            <li>OAuth identity extraction from verified provider identities (`app_metadata` / `identities`), never client-writable `user_metadata`.</li>
            <li>Continuous SOC 2 Type II control evidence (`/api/v1/security/audit?format=vanta`), SIEM NDJSON/CEF export, immutable HMAC audit chains, and SAML 2.0 / AST SQLi penetration test suite.</li>
          </ul>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-bold text-white">2. Authorized Subprocessors (Summary)</h2>
        <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-900/70">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-900 text-zinc-400 border-b border-zinc-800">
              <tr>
                <th className="py-3 px-4 font-semibold">Subprocessor</th>
                <th className="py-3 px-4 font-semibold">Processing Role</th>
                <th className="py-3 px-4 font-semibold">Region</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80 text-zinc-300">
              {SUBPROCESSORS.map((s) => (
                <tr key={s.name}>
                  <td className="py-3 px-4 font-semibold text-white">{s.name}</td>
                  <td className="py-3 px-4">{s.role}</td>
                  <td className="py-3 px-4 text-zinc-400">{s.region}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-white">3. Security Disclosure &amp; Legal Annexes</h2>
          <p className="text-zinc-400">
            Review our Safe Harbor policy, response SLAs, and regional statutory notices.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/security" className="px-3 py-1.5 rounded-xl bg-indigo-600/20 border border-indigo-500/40 text-indigo-200 font-semibold hover:bg-indigo-600/30 transition">
            Security &amp; Disclosure
          </Link>
          <Link href="/privacy/subprocessors" className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-300 font-semibold hover:text-white transition">
            Full Subprocessor Details
          </Link>
          <Link href="/privacy/dpdp" className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-300 font-semibold hover:text-white transition">
            DPDP Act 2023
          </Link>
          <a href="/.well-known/security.txt" className="px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-300 font-mono font-semibold hover:text-white transition">
            security.txt
          </a>
        </div>
      </section>
    </TrustShell>
  );
}
