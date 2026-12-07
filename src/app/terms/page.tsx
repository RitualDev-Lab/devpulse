import type { Metadata } from "next";
import Link from "next/link";
import { PORTAL_DOMAIN, PUBLIC_APP_URL } from "@/lib/config/app-url";
import { TrustShell } from "@/components/legal/TrustShell";

export const metadata: Metadata = {
  title: "Terms of Service | DevPulse Cloud",
  description:
    "Public Terms of Service for DevPulse Cloud by RitualDev Lab covering subscriptions, Dodo Payments MoR billing, refunds, metered event quotas, acceptable use, customer data ownership, and SLAs.",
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
          Last updated: December 7, 2026 &bull; Applies to hosted workspaces at{" "}
          <code className="text-cyan-300">{PORTAL_DOMAIN}</code> &bull; Legal inquiries:{" "}
          <a href="mailto:legal@ritualdev.in" className="text-indigo-400 underline">
            legal@ritualdev.in
          </a>
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-1">
          1. Agreement &amp; Open-Source License Separation
        </h2>
        <p>
          By creating an account, connecting a repository or package, or sending telemetry to{" "}
          <strong>DevPulse Cloud</strong>, you agree to these Terms of Service, our{" "}
          <Link href="/privacy" className="text-indigo-400 underline">
            Privacy Policy
          </Link>
          , and our{" "}
          <Link href="/security" className="text-indigo-400 underline">
            Security &amp; Disclosure Policy
          </Link>
          . If you accept on behalf of a company or organization, you represent that you have legal
          authority to bind that entity. Self-hosted deployments built from our public repository
          and published npm SDK/CLI packages remain separately licensed under the{" "}
          <strong>MIT License</strong> without cloud SLA obligations.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          2. Accounts, API Credentials &amp; Role Governance
        </h2>
        <p>
          You must register using accurate OAuth or enterprise SSO identities and safeguard all
          workspace API keys, write-only ingestion tokens, SCIM v2 bearer tokens, and webhook signing
          secrets. Write-only ingestion keys are scoped strictly to telemetry ingestion endpoints and
          must never be treated as administrative secrets. Report suspected credential compromise
          immediately to{" "}
          <a href="mailto:security@ritualdev.in" className="text-indigo-400 underline">
            security@ritualdev.in
          </a>
          .
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          3. Acceptable Use, Crawler Authorization &amp; Anti-Abuse
        </h2>
        <p>You agree not to use DevPulse Cloud to:</p>
        <ul className="list-disc pl-5 space-y-1 text-zinc-300">
          <li>
            Intentionally ingest unlawful content, unredacted payment card data (PAN/CVV), or
            regulated Protected Health Information unless covered by an explicit Business addendum.
          </li>
          <li>
            Circumvent rate limits, Turnstile bot verification, monthly event envelopes, RBAC/ABAC
            boundaries, or SSRF network restrictions.
          </li>
          <li>
            Execute SEO audit crawlers, gateway links, or synthetic uptime probes against domains or
            infrastructure you do not own or lack documented authorization to monitor.
          </li>
          <li>
            Impersonate third parties on public bug/changelog portals or send unsolicited messages
            through status-page notifications. Abuse reports:{" "}
            <a href="mailto:abuse@ritualdev.in" className="text-indigo-400 underline">
              abuse@ritualdev.in
            </a>
            .
          </li>
        </ul>

        <h2 id="billing" className="text-sm sm:text-base font-bold text-white pt-2">
          4. Metered Quotas, Zero-Surprise Overages, Billing &amp; Refunds
        </h2>
        <p>
          DevPulse Cloud enforces predictable monthly ingestion and storage envelopes per tier:{" "}
          <strong>Free</strong> (50,000 events/month, 5 projects, 100 MB R2, 7-day retention),{" "}
          <strong>Developer Pro ($14/mo)</strong> (1,000,000 events/month, 25 projects, 5 GB R2, 1
          custom domain, 90-day retention), <strong>Team / Studio ($49/mo)</strong> (5,000,000
          events/month, 50 projects, 50 GB R2 + BYOS, 5 custom domains, 365-day retention), and{" "}
          <strong>Business ($199/mo)</strong> (25,000,000 events/month, 250 projects, 250 GB R2 +
          BYOS, 25 custom domains, SAML/SCIM, dedicated Turso DB option), plus optional modular
          add-ons (+1M events for $10/mo, +1 custom domain for $5/mo, +25 GB R2 for $3/mo).
        </p>
        <p>
          <strong>No Surprise Overage Bills:</strong> If your workspace exhausts its monthly event
          envelope, excess ingestion requests return a structured HTTP 429 quota notice until the
          next calendar reset or until you manually add an Event Envelope pack. We never
          auto-charge undisclosed overage fees.
        </p>
        <p>
          <strong>Merchant of Record, Cancellation &amp; Refunds:</strong> Commercial subscriptions
          and add-ons are processed by <strong>Dodo Payments</strong>, which acts as Merchant of
          Record for tax calculation (GST/VAT), invoicing, and card processing. Subscriptions renew
          monthly until canceled in Dashboard &rarr; Billing Portal (cancellation stops future
          renewals while retaining paid features until period end). First-time paid subscriptions
          are eligible for a full refund within <strong>14 days</strong> of initial charge by
          contacting{" "}
          <a href="mailto:billing@ritualdev.in" className="text-indigo-400 underline">
            billing@ritualdev.in
          </a>{" "}
          or via Dodo Payments support, except where fraud or abusive usage occurred. Free workspaces
          may display lightweight, cookieless contextual developer sponsor notices; paid tiers are
          completely ad-free.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          5. Customer Data Ownership, BYOS &amp; Google Search Console
        </h2>
        <p>
          You retain 100% ownership and intellectual property rights in your source code metadata,
          crash diagnostics, source maps, OTLP traces, logs, analytics, revenue metrics, and Google
          Search Console reports. You grant RitualDev Lab a limited license solely to process, PII
          scrub, symbolicate, and render that telemetry for authorized workspace users. When using
          BYOS (customer-owned S3/R2 buckets), you remain solely responsible for bucket credentials,
          CORS policies, and lifecycle retention.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          6. Service Availability, SLA Targets &amp; Maintenance
        </h2>
        <p>
          We target <strong>99.5%</strong> monthly availability on Team workspaces and{" "}
          <strong>99.9%</strong> monthly availability on Business workspaces, backed by subprocessor
          controls detailed on our{" "}
          <Link href="/trust" className="text-indigo-400 underline">
            Trust Center
          </Link>
          . If monthly uptime on an eligible Business organization drops below 99.9% due to
          platform-caused downtime (excluding scheduled maintenance windows, Force Majeure, or
          customer quota exhaustion), affected Business customers may request a prorated service
          credit up to 25% of that month&apos;s subscription fee within 15 days of incident closure.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          7. Suspension, Data Export &amp; Termination
        </h2>
        <p>
          You may export project telemetry anytime via <code>GET /api/v1/privacy/export</code> or
          delete projects/workspaces in Dashboard Settings. Deleted project credentials and
          database records are purged immediately upon confirmation (with encrypted backup expiration
          within 30 days). We may suspend access if payment remains overdue beyond grace periods or
          if abusive traffic jeopardizes platform stability.
        </p>

        <h2 className="text-sm sm:text-base font-bold text-white pt-2">
          8. Warranties, Liability Cap, Indemnification &amp; Governing Law
        </h2>
        <p>
          EXCEPT WHERE EXPLICITLY STATED IN A SIGNED ENTERPRISE SLA, DEVPULSE CLOUD IS PROVIDED
          &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE&rdquo; WITHOUT IMPLIED WARRANTIES OF
          MERCHANTABILITY OR FITNESS FOR A PARTICULAR PURPOSE. TO THE MAXIMUM EXTENT PERMITTED BY
          LAW, RITUALDEV LAB IS NOT LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, OR CONSEQUENTIAL
          DAMAGES, OR LOSS OF PROFITS, REVENUE, OR DATA, AND AGGREGATE LIABILITY SHALL NOT EXCEED
          FEES PAID BY YOU IN THE PRECEDING TWELVE (12) MONTHS (OR USD $50 FOR FREE TIER ACCOUNTS).
          These Terms are governed by the laws of India, subject to mandatory consumer or data
          protection rights in your jurisdiction. Contact:{" "}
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
