import type { Metadata } from "next";
import Link from "next/link";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { TrustShell } from "@/components/legal/TrustShell";

export const metadata: Metadata = {
  title: "Security, Responsible Disclosure & Vulnerability Policy | DevPulse",
  description:
    "DevPulse Coordinated Vulnerability Disclosure (CVD), Safe Harbor policy, response SLAs, encryption architecture, SSRF/PII controls, and scope separation.",
  alternates: { canonical: "/security" },
};

export default function SecurityPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "DevPulse Security & Responsible Disclosure Policy",
    url: `${PUBLIC_APP_URL}/security`,
    publisher: { "@type": "Organization", name: "RitualDev Lab", url: PUBLIC_APP_URL },
  };

  return (
    <TrustShell
      activeTab="security"
      title="Security Architecture & Responsible Vulnerability Disclosure"
      subtitle="How RitualDev Lab protects DevPulse telemetry, separates local-only CLI tools from Cloud SaaS, and collaborates with security researchers under Safe Harbor."
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      {/* Quick Reporting Channels */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="p-5 rounded-2xl bg-indigo-950/25 border border-indigo-500/40 space-y-1.5">
          <div className="font-bold text-indigo-200 uppercase tracking-wider text-[11px]">
            Direct Security Desk
          </div>
          <a
            href="mailto:security@ritualdev.in"
            className="text-sm font-bold text-white hover:text-indigo-300 underline block"
          >
            security@ritualdev.in
          </a>
          <p className="text-zinc-400">
            Encrypt sensitive proofs of concept or share minimal reproduction steps privately.
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-1.5">
          <div className="font-bold text-cyan-300 uppercase tracking-wider text-[11px]">
            GitHub Private Advisories
          </div>
          <a
            href="https://github.com/RitualDev-Lab/devpulse/security/advisories/new"
            target="_blank"
            rel="noreferrer"
            className="text-sm font-bold text-white hover:text-cyan-300 underline block"
          >
            Report Advisory on GitHub
          </a>
          <p className="text-zinc-400">
            Coordinate CVE assignment and patched releases directly via GHSA.
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-1.5">
          <div className="font-bold text-emerald-300 uppercase tracking-wider text-[11px]">
            RFC 9116 Discovery File
          </div>
          <a
            href="/.well-known/security.txt"
            className="text-sm font-bold text-white hover:text-emerald-300 underline block font-mono"
          >
            /.well-known/security.txt
          </a>
          <p className="text-zinc-400">
            Machine-readable security contact, advisory policy, and expiry metadata.
          </p>
        </div>
      </section>

      {/* Main Security & CVD Disclosure Sections */}
      <section className="space-y-5 text-xs sm:text-sm text-zinc-300 leading-relaxed bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6">
        <p className="text-xs text-zinc-400">
          Last updated: December 7, 2026 &bull; Security Contact:{" "}
          <a href="mailto:security@ritualdev.in" className="text-indigo-400 underline">
            security@ritualdev.in
          </a>
        </p>

        <div className="space-y-2">
          <h2 className="text-sm sm:text-base font-bold text-white">
            1. Coordinated Vulnerability Disclosure (CVD) &amp; Safe Harbor
          </h2>
          <p>
            RitualDev Lab welcomes good-faith security research. We commit not to pursue legal
            action against researchers who discover and report vulnerabilities in{" "}
            <strong>DevPulse Cloud</strong>, our MIT-licensed server source code, or published npm
            packages (<code>@ritualdev-lab/devpulse-*</code>) provided you:
          </p>
          <ul className="list-disc pl-5 space-y-1 text-zinc-300">
            <li>
              Notify us privately via <code>security@ritualdev.in</code> or GitHub Private
              Security Advisories and avoid public disclosure until a fix is shipped or a mutually
              agreed disclosure deadline (default 90 days) expires.
            </li>
            <li>
              Test exclusively against workspaces or repositories you own, and never exfiltrate,
              modify, or destroy other tenants&apos; telemetry, secrets, or backups.
            </li>
            <li>
              Avoid automated denial-of-service floods, credential stuffing, spam against third-party
              status subscribers, or social engineering against maintainers or subprocessors.
            </li>
          </ul>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm sm:text-base font-bold text-white">
            2. Researcher Response &amp; Remediation Targets
          </h2>
          <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950/70">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-900 text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Milestone</th>
                  <th className="py-2.5 px-4 font-semibold">Target Window</th>
                  <th className="py-2.5 px-4 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80 text-zinc-300">
                <tr>
                  <td className="py-2.5 px-4 font-semibold text-white">Initial Acknowledgment</td>
                  <td className="py-2.5 px-4 text-emerald-300 font-mono">&le; 24 hours</td>
                  <td className="py-2.5 px-4">Receipt confirmation &amp; tracking identifier.</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-semibold text-white">Severity Triage</td>
                  <td className="py-2.5 px-4 text-cyan-300 font-mono">&le; 72 hours</td>
                  <td className="py-2.5 px-4">Reproducibility validation &amp; CVSS classification.</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-semibold text-white">Critical / High Patch</td>
                  <td className="py-2.5 px-4 text-amber-300 font-mono">7 – 14 days</td>
                  <td className="py-2.5 px-4">Cloud hotfix, npm SDK advisory release &amp; customer notice if impacted.</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-semibold text-white">Public Disclosure</td>
                  <td className="py-2.5 px-4 font-mono">Upon fix or 90d</td>
                  <td className="py-2.5 px-4">Coordinated GHSA release notes with optional researcher credit.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm sm:text-base font-bold text-white">
            3. Product Security &amp; Architectural Safeguards
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-zinc-300">
            <li>
              <strong>Multi-Tenant Boundary (`withTenant`) &amp; Dedicated DB Isolation:</strong>{" "}
              Every tenant API enforces strict workspace/owner scoping and fail-closed RBAC + OpenFGA
              field checks; Business plans can isolate metadata into dedicated per-organization Turso
              libSQL databases.
            </li>
            <li>
              <strong>Credential Encryption &amp; Zero-Storage Ephemeral Keys:</strong> Persisted
              OAuth/connector tokens (including Google Search Console refresh tokens) use AES-256-GCM
              envelope encryption (`SECRET_ENCRYPTION_KEY`) and are scrubbed from API responses and
              audit payloads. Connector syncs also support <strong>Do Not Store Key</strong>{" "}
              memory-only execution.
            </li>
            <li>
              <strong>Edge PII Redaction &amp; SSRF Defense:</strong> Inbound crash traces, logs,
              and analytics payloads pass through <code>ingest-scrub</code> to mask emails, bearer
              tokens, and credit card patterns. Outbound webhooks, uptime monitors, and gateway
              redirects pass a DNS-pinning SSRF filter blocking loopback, RFC 1918 private subnets,
              and cloud metadata IPs.
            </li>
            <li>
              <strong>AST-Validated Queries &amp; Tamper-Evident Audit Chain:</strong> Natural-language
              SQL exploration is restricted by <code>node-sql-parser</code> AST read-only whitelisting
              and tenant predicates. Security/admin actions are written to an HMAC-chained audit log
              with SIEM NDJSON/CEF/Vanta export.
            </li>
            <li>
              <strong>Strict Content Security Policy (CSP) &amp; Verified OAuth Claims:</strong>{" "}
              Authentication extracts identity exclusively from verified provider records (never
              mutable <code>user_metadata</code>), paired with nonces, HSTS, CSRF origin guards, and
              Dodo Payments HMAC-SHA256 webhook signature verification.
            </li>
          </ul>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm sm:text-base font-bold text-white">
            4. Local-Only SIG-01 vs. Opt-In Telemetry Disclosure
          </h2>
          <p>
            DevPulse packages (<code>@ritualdev-lab/devpulse-js</code>,{" "}
            <code>@ritualdev-lab/devpulse-next</code>, <code>@ritualdev-lab/devpulse-cli</code>,{" "}
            <code>@ritualdev-lab/devpulse-mcp</code>) transmit telemetry <strong>only</strong> to
            the DevPulse endpoint configured with your explicit project API key. RitualDev Lab&apos;s
            standalone local-only security analyzers operate under our{" "}
            <strong>SIG-01 Zero-Data-Ingestion</strong> rule with zero outbound source uploads. For
            full legal terms and subprocessor disclosures, visit our{" "}
            <Link href="/trust" className="text-indigo-400 underline">
              Trust Center &amp; DPA
            </Link>
            ,{" "}
            <Link href="/privacy" className="text-indigo-400 underline">
              Privacy Policy
            </Link>
            , and{" "}
            <Link href="/terms" className="text-indigo-400 underline">
              Terms of Service
            </Link>
            .
          </p>
        </div>
      </section>
    </TrustShell>
  );
}
