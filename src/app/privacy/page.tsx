import type { Metadata } from "next";
import Link from "next/link";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { TrustShell } from "@/components/legal/TrustShell";

export const metadata: Metadata = {
  title: "Privacy Policy | DevPulse Cloud",
  description:
    "How DevPulse Cloud collects, minimizes, encrypts, retains, and deletes telemetry, billing metadata, and Google Search Console OAuth data.",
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
      subtitle="Data minimization, retention windows, cookieless visitor hashing, Google API Limited Use compliance, and deletion controls for DevPulse Cloud."
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <section className="space-y-4 text-xs sm:text-sm text-zinc-300 leading-relaxed bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6">
        <p className="text-xs text-zinc-400">
          Last updated: December 6, 2026 &bull; Data Controller / Processor: RitualDev Lab (
          <a href="mailto:privacy@ritualdev.in" className="text-indigo-400 underline">
            privacy@ritualdev.in
          </a>
          )
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-1">
          1. Information We Collect &amp; Process
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Account &amp; Workspace Metadata:</strong> Verified GitHub/Google/SSO user ID,
            handle, name, email address, avatar URL, and organization role assignments.
          </li>
          <li>
            <strong>Developer Telemetry:</strong> Runtime crash stack traces, source maps, OTLP
            spans, structured logs, package/GitHub public statistics, synthetic check timings, and
            release versions sent via your configured SDKs or webhooks. Free-form text, emails,
            tokens, and query parameters pass through automated PII scrubbing (
            <code>ingest-scrub</code>) prior to storage.
          </li>
          <li>
            <strong>Cookieless Web Analytics &amp; RUM:</strong> <code>/tracker.js</code> operates
            cookie-free by default, computing rotating monthly HMAC visitor hashes in memory
            without storing raw visitor IP addresses. First-party attribution cookie{" "}
            <code>dp_attr</code> is set only if explicitly opted in via{" "}
            <code>data-attribution=&quot;cookie&quot;</code>.
          </li>
          <li>
            <strong>Commercial Billing:</strong> Subscription upgrades and invoices are processed by
            Dodo Payments (Merchant of Record). DevPulse stores customer/subscription identifiers
            and plan entitlements, never raw credit card numbers.
          </li>
          <li>
            <strong>Free-Tier Sponsors:</strong> Any developer sponsor slots shown on Free plans are
            strictly contextual and do not load third-party behavioral tracking cookies.
          </li>
        </ul>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          2. Google API Services User Data Policy &amp; Search Console Limited Use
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
          3. Zero-Storage Ephemeral Keys &amp; BYOS
        </h2>
        <p>
          Connector forms provide a <strong>Do Not Store Key (Ephemeral — memory only)</strong>{" "}
          option. When checked, private GitHub, npm, Docker, or payment tokens are used strictly in
          memory for the immediate sync request and never persisted to Turso or R2. Team and
          Business workspaces may also store artifacts inside customer-controlled R2/S3 buckets
          (BYOS) or dedicated per-workspace Turso databases.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          4. Retention Windows, Export &amp; Erasure Rights
        </h2>
        <p>
          Telemetry retention follows your active workspace tier (<strong>7 days</strong> Free,{" "}
          <strong>90 days</strong> Pro, <strong>365 days</strong> Team &amp; Business). Authenticated
          workspace owners can export project data as JSON via{" "}
          <code>/api/v1/privacy/export</code>, export immutable audit trails (CSV/NDJSON/CEF/Vanta),
          or erase telemetry/delete accounts anytime. Security and privacy inquiries:{" "}
          <a href="mailto:privacy@ritualdev.in" className="text-indigo-400 underline">
            privacy@ritualdev.in
          </a>
          .
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          5. Related Governance &amp; Statutory Disclosures
        </h2>
        <p className="flex flex-wrap gap-3">
          <Link href="/terms" className="text-indigo-400 underline">
            Terms of Service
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
