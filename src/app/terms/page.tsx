import type { Metadata } from "next";
import Link from "next/link";
import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import { TrustShell } from "@/components/legal/TrustShell";

export const metadata: Metadata = {
  title: "Terms of Service | DevPulse Cloud",
  description:
    "Public Terms of Service for DevPulse Cloud by RitualDev Lab covering subscriptions, metered event quotas, acceptable use, customer data ownership, and SLAs.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: "DevPulse Cloud Terms of Service",
    url: `${PUBLIC_APP_URL}/terms`,
    publisher: { "@type": "Organization", name: "RitualDev Lab", url: PUBLIC_APP_URL },
  };

  return (
    <TrustShell
      activeTab="terms"
      title="DevPulse Cloud Terms of Service"
      subtitle="Governing your access to and use of the DevPulse Cloud hosted observability platform operated by RitualDev Lab."
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <section className="space-y-4 text-xs sm:text-sm text-zinc-300 leading-relaxed bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6">
        <p className="text-xs text-zinc-400">
          Last updated: December 6, 2026 &bull; Applies to hosted workspaces at{" "}
          <code className="text-cyan-300">devpulse.ritualdev.in</code>
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-1">
          1. Agreement &amp; Open-Source Distinction
        </h2>
        <p>
          By creating an account, connecting a repository, or sending telemetry to{" "}
          <strong>DevPulse Cloud</strong>, you agree to these Terms of Service and our{" "}
          <Link href="/privacy" className="text-indigo-400 underline">
            Privacy Policy
          </Link>
          . If you are accepting on behalf of an organization, you represent that you have authority
          to bind that entity. Note that self-hosted deployments of DevPulse source code remain
          separately governed by the MIT License in our GitHub repository.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          2. Accounts, Credentials &amp; Security
        </h2>
        <p>
          You must provide accurate account information via OAuth or enterprise SSO and safeguard
          your workspace API keys, ingestion bearer tokens, SCIM tokens, and webhook secrets.
          Write-only ingestion tokens grant write access strictly to telemetry ingestion endpoints
          and must never be shared as admin credentials. Notify{" "}
          <a href="mailto:security@ritualdev.in" className="text-indigo-400 underline">
            security@ritualdev.in
          </a>{" "}
          promptly upon discovering unauthorized access.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          3. Acceptable Use &amp; Crawler Authorization
        </h2>
        <p>You agree not to use DevPulse Cloud to:</p>
        <ul className="list-disc pl-5 space-y-1 text-zinc-300">
          <li>
            Ingest unlawful content, intentionally unredacted regulated payment card data (PAN/CVV),
            or Protected Health Information unless covered under a dedicated Business agreement.
          </li>
          <li>
            Bypass rate limits, Turnstile anti-bot checks, metered monthly event envelopes, or
            RBAC/tenant isolation boundaries.
          </li>
          <li>
            Run SEO site audit crawls or synthetic uptime monitors against third-party websites or
            endpoints you do not own or lack explicit authorization to monitor.
          </li>
        </ul>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          4. Metered Quotas, Subscriptions &amp; Billing
        </h2>
        <p>
          DevPulse Cloud enforces metered monthly ingestion and storage envelopes per plan:{" "}
          <strong>Free</strong> (50,000 events/month, 5 projects, 100 MB R2, 7-day retention),{" "}
          <strong>Developer Pro ($14/mo)</strong> (1,000,000 events/month, 25 projects, 5 GB R2,
          90-day retention), <strong>Team ($49/mo)</strong> (5,000,000 events/month, 50 projects, 50
          GB R2 + BYOS, 365-day retention), and <strong>Business ($199/mo)</strong> (25,000,000
          events/month, 250 projects, 250 GB R2 + BYOS, SSO/SCIM, dedicated Turso DB option), plus
          stackable add-ons for custom domains, R2 storage (+25 GB), and event envelopes (+1M/mo).
        </p>
        <p>
          Paid subscriptions and add-ons are processed by our Merchant of Record,{" "}
          <strong>Dodo Payments</strong>, which handles tax calculation (GST/VAT), invoicing, and
          payment collection. Subscriptions renew automatically each billing cycle until canceled
          via the billing portal. Free workspaces may display lightweight, cookieless contextual
          developer sponsor notices; all paid tiers are ad-free.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          5. Customer Data Ownership &amp; Third-Party Integrations
        </h2>
        <p>
          You retain all ownership and intellectual property rights in your source code, repository
          metadata, crash diagnostics, source maps, logs, analytics, revenue metrics, and Google
          Search Console reports. You grant RitualDev Lab a limited, non-exclusive license solely to
          host, process, scrub, symbolicate, and display that data to authorized workspace members.
          When configuring BYOS (Bring Your Own Storage S3/R2), you remain responsible for your own
          bucket availability and retention policies.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          6. Availability, SLAs &amp; Suspension
        </h2>
        <p>
          We target <strong>99.5%</strong> monthly availability for Team workspaces and{" "}
          <strong>99.9%</strong> monthly availability for Business workspaces, backed by subprocessor
          commitments detailed on our{" "}
          <Link href="/trust" className="text-indigo-400 underline">
            Trust Center
          </Link>
          . We may temporarily throttle or suspend ingestion if traffic exceeds plan quotas or
          threatens platform stability.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          7. Disclaimer &amp; Limitation of Liability
        </h2>
        <p>
          EXCEPT WHERE EXPLICITLY STATED IN A SIGNED ENTERPRISE SLA, DEVPULSE CLOUD IS PROVIDED
          &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE&rdquo; WITHOUT WARRANTIES OF ANY KIND. TO THE
          MAXIMUM EXTENT PERMITTED BY LAW, RITUALDEV LAB SHALL NOT BE LIABLE FOR ANY INDIRECT,
          INCIDENTAL, SPECIAL, OR CONSEQUENTIAL DAMAGES, OR FOR LOSS OF PROFITS, REVENUE, OR DATA,
          AND AGGREGATE LIABILITY IS CAPPED AT THE FEES PAID BY YOU IN THE PRECEDING TWELVE (12)
          MONTHS (OR USD $50 FOR FREE TIER ACCOUNTS).
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">8. Termination &amp; Contact</h2>
        <p>
          You may export or delete your project telemetry at any time via{" "}
          <code>/api/v1/privacy/export</code> or Dashboard Settings. Questions regarding these Terms
          may be sent to{" "}
          <a href="mailto:legal@ritualdev.in" className="text-indigo-400 underline">
            legal@ritualdev.in
          </a>{" "}
          or{" "}
          <a href="mailto:security@ritualdev.in" className="text-indigo-400 underline">
            security@ritualdev.in
          </a>
          .
        </p>
      </section>
    </TrustShell>
  );
}
