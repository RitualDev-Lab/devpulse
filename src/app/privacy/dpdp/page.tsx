import type { Metadata } from "next";
import { TrustShell } from "@/components/legal/TrustShell";

export const metadata: Metadata = {
  title: "India DPDP Act 2023 Disclosure | DevPulse Cloud",
  description:
    "Statutory disclosures, Data Principal rights, consent withdrawal, and grievance officer contact under India's Digital Personal Data Protection Act, 2023.",
  alternates: { canonical: "/privacy/dpdp" },
};

export default function DpdpPage() {
  return (
    <TrustShell
      activeTab="dpdp"
      title="India Digital Personal Data Protection (DPDP) Act, 2023 Notice"
      subtitle="Statutory transparency notice for Data Principals accessing DevPulse Cloud services operated by RitualDev Lab."
    >
      <section className="space-y-4 text-xs text-zinc-300 leading-relaxed bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6">
        <div>
          <h2 className="text-sm font-bold text-white mb-1">1. Purpose &amp; Lawful Basis of Processing</h2>
          <p>
            Personal data (account email, verified OAuth username, audit trail actor identifiers, and status-page alert
            subscriptions) is processed strictly with affirmative user consent to authenticate sessions, enforce workspace
            RBAC, send requested outage notifications, and fulfill billing via Dodo Payments.
          </p>
        </div>
        <div>
          <h2 className="text-sm font-bold text-white mb-1">2. Data Principal Rights (Sections 11–14)</h2>
          <ul className="list-disc pl-4 space-y-1 text-zinc-400">
            <li>Right to access a summary of personal data &amp; processing activities (`GET /api/v1/privacy/export`).</li>
            <li>Right to correction and erasure of workspace accounts, API keys, and stored telemetry artifacts.</li>
            <li>Right to withdraw consent at any time via Dashboard Settings, status unsubscribe links, or email.</li>
          </ul>
        </div>
        <div>
          <h2 className="text-sm font-bold text-white mb-1">3. Grievance Redressal Contact</h2>
          <p>
            Contact our Data Protection &amp; Grievance Officer at{" "}
            <a href="mailto:security@ritualdev.in" className="text-indigo-400 underline">
              security@ritualdev.in
            </a>{" "}
            with subject <code>[DPDP Grievance]</code>.
          </p>
        </div>
      </section>
    </TrustShell>
  );
}
