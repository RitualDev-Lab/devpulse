import type { Metadata } from "next";
import Link from "next/link";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { TrustShell } from "@/components/legal/TrustShell";

export const metadata: Metadata = {
  title: "Privacy Policy | DevPulse Cloud",
  description:
    "How DevPulse Cloud collects, minimizes, encrypts, retains, and deletes telemetry, cookies/storage, billing metadata, and Google Search Console OAuth data.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "DevPulse Cloud Privacy Policy",
    url: `${PUBLIC_APP_URL}/privacy`,
    publisher: { "@type": "Organization", name: "RitualDev Lab", url: PUBLIC_APP_URL },
  };

  return (
    <TrustShell
      activeTab="privacy"
      title="DevPulse Cloud Privacy Policy"
      subtitle="Data minimization, retention windows, cookieless visitor hashing, Google API Limited Use compliance, cookie disclosures, and deletion controls."
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <section className="space-y-4 text-xs sm:text-sm text-zinc-300 leading-relaxed bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6">
        <p className="text-xs text-zinc-400">
          Last updated: December 7, 2026 &bull; Data Controller / Processor: RitualDev Lab (
          <a href="mailto:privacy@ritualdev.in" className="text-indigo-400 underline">
            privacy@ritualdev.in
          </a>
          )
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-1">
          1. Information We Collect &amp; Minimize
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Account &amp; Workspace Identity:</strong> Verified OAuth/SSO user ID, handle,
            name, email address, avatar URL, and organization role assignments.
          </li>
          <li>
            <strong>Developer Telemetry:</strong> Runtime crash stack traces, source maps, OTLP
            spans, structured logs, public repository/registry stats, uptime check timings, and
            release tags sent via your configured SDKs or webhooks. Free-form text, email
            addresses, bearer secrets, and sensitive query parameters pass through automated PII
            scrubbing (<code>ingest-scrub</code>) before persistence.
          </li>
          <li>
            <strong>Billing &amp; Invoices:</strong> Subscriptions and tax invoices are processed by{" "}
            <strong>Dodo Payments</strong> (Merchant of Record). DevPulse stores customer and
            subscription entitlement IDs, never raw payment card numbers (PAN/CVV).
          </li>
          <li>
            <strong>Free-Tier Sponsor Disclosure:</strong> Any sponsor notices shown on Free-tier
            workspaces are strictly contextual (non-behavioral) and never set third-party ad
            tracking cookies.
          </li>
        </ul>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          2. Cookie-Free Default &amp; Client Storage Disclosure
        </h2>
        <p>
          DevPulse&apos;s public telemetry script (<code>/tracker.js</code>, &lt;2 KB) runs{" "}
          <strong>cookie-free by default</strong> using rotating monthly in-memory HMAC visitor
          hashes without storing raw visitor IP addresses. The only cookies used across the platform
          are strictly documented below:
        </p>
        <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950/70">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-900 text-zinc-400 border-b border-zinc-800">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Cookie / Storage</th>
                <th className="py-2.5 px-4 font-semibold">Purpose &amp; Category</th>
                <th className="py-2.5 px-4 font-semibold">Default Behavior</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80 text-zinc-300">
              <tr>
                <td className="py-2.5 px-4 font-mono text-white">Supabase Auth Session</td>
                <td className="py-2.5 px-4">Strictly necessary login session token</td>
                <td className="py-2.5 px-4">Set only when signing into the dashboard</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-mono text-white">dp_attr (1st-party)</td>
                <td className="py-2.5 px-4">Optional signup-to-checkout attribution</td>
                <td className="py-2.5 px-4">
                  <strong>Disabled by default</strong>; enabled only if you set{" "}
                  <code>data-attribution=&quot;cookie&quot;</code>
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-mono text-white">3rd-Party Ad Cookies</td>
                <td className="py-2.5 px-4">Cross-site retargeting or behavioral ads</td>
                <td className="py-2.5 px-4 text-emerald-300 font-semibold">Never used</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          3. Google API Services User Data Policy &amp; Search Console Limited Use
        </h2>
        <p>
          When you voluntarily connect Google Search Console from Project Settings, DevPulse requests
          read-only access strictly to the Google API scope{" "}
          <code>https://www.googleapis.com/auth/webmasters.readonly</code>. With your explicit
          consent:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Data Accessed:</strong> Verified Search Console site property URLs, your Google
            account email, and Search Analytics performance aggregates (search queries, clicks,
            impressions, CTR, average position, and top landing pages).
          </li>
          <li>
            <strong>Storage &amp; Protection:</strong> Your Google OAuth refresh token is encrypted
            at rest using AES-256-GCM (<code>SECRET_ENCRYPTION_KEY</code>) inside your project
            record and never exposed in browser responses or API logs.
          </li>
          <li>
            <strong>Limited Use Commitment:</strong> DevPulse&apos;s use and transfer of information
            received from Google APIs strictly adhere to the{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              target="_blank"
              rel="noreferrer"
              className="text-indigo-400 underline"
            >
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements. We <strong>never</strong> sell Google user
            data, use it for advertising or retargeting, share it with data brokers, or use it to
            train generalized AI/ML models.
          </li>
          <li>
            <strong>Revocation &amp; Deletion:</strong> You can disconnect Search Console and purge
            stored Google tokens immediately inside Project Settings &rarr; Search Console, or
            revoke access anytime via{" "}
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noreferrer"
              className="text-indigo-400 underline"
            >
              Google Account Permissions
            </a>
            .
          </li>
        </ul>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          4. Zero-Storage Ephemeral Keys &amp; Customer BYOS
        </h2>
        <p>
          Connector forms provide a <strong>Do Not Store Key (Ephemeral — memory only)</strong>{" "}
          option. When checked, private GitHub, npm, Docker, or payment tokens are used strictly in
          memory for the immediate sync request and never persisted to Turso or R2. Team and
          Business workspaces may also store artifacts inside customer-controlled R2/S3 buckets
          (BYOS) or dedicated per-workspace Turso databases.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          5. Retention Windows, Legal Bases, Transfers &amp; Incident Notification
        </h2>
        <p>
          Telemetry retention follows your active tier (<strong>7 days</strong> Free,{" "}
          <strong>90 days</strong> Developer Pro, <strong>365 days</strong> Team &amp; Business).
          We process data under contractual necessity, affirmative consent (optional integrations and{" "}
          <Link href="/privacy/dpdp" className="text-indigo-400 underline">
            India DPDP Act 2023
          </Link>
          ), and legitimate security interests (fraud prevention and rate limiting). Cross-border
          subprocessor transfers (Cloudflare, Turso, Supabase, Dodo Payments) are governed by DPAs
          and Standard Contractual Clauses (SCCs) where applicable. In the event of a confirmed
          personal data breach affecting your workspace, DevPulse will notify affected account
          owners without undue delay and within <strong>72 hours</strong>.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          6. Your Rights: Access, Export, Correction &amp; Erasure
        </h2>
        <p>
          Authenticated workspace owners can export project data in structured JSON via{" "}
          <code>GET /api/v1/privacy/export</code>, export immutable audit trails
          (CSV/NDJSON/CEF/Vanta), or erase telemetry and delete accounts in Dashboard Settings. EU/UK
          (GDPR), California (CCPA/CPRA), and India (DPDP) data-subject requests may also be sent
          directly to{" "}
          <a href="mailto:privacy@ritualdev.in" className="text-indigo-400 underline">
            privacy@ritualdev.in
          </a>{" "}
          (or{" "}
          <a href="mailto:security@ritualdev.in" className="text-indigo-400 underline">
            security@ritualdev.in
          </a>
          ).
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          7. Related Governance &amp; Statutory Disclosures
        </h2>
        <p className="flex flex-wrap gap-3">
          <Link href="/terms" className="text-indigo-400 underline">
            Terms of Service
          </Link>
          <span>&bull;</span>
          <Link href="/security" className="text-indigo-400 underline">
            Security &amp; Vulnerability Disclosure
          </Link>
          <span>&bull;</span>
          <Link href="/trust" className="text-indigo-400 underline">
            Trust Center &amp; DPA
          </Link>
          <span>&bull;</span>
          <Link href="/privacy/subprocessors" className="text-indigo-400 underline">
            Subprocessor Registry
          </Link>
          <span>&bull;</span>
          <Link href="/privacy/dpdp" className="text-indigo-400 underline">
            India DPDP Act 2023 Disclosure
          </Link>
        </p>
      </section>
    </TrustShell>
  );
}
