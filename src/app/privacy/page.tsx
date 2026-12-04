import type { Metadata } from "next";
import Link from "next/link";
import { TrustShell } from "@/components/legal/TrustShell";

export const metadata: Metadata = {
  title: "Privacy Policy | DevPulse Cloud",
  description:
    "How DevPulse Cloud collects, minimizes, encrypts, and retains observability telemetry and account metadata.",
};

export default function PrivacyPage() {
  return (
    <TrustShell
      activeTab="privacy"
      title="DevPulse Cloud Privacy Policy"
      subtitle="Data minimization, retention windows, cookieless visitor hashing, and user deletion controls for DevPulse Cloud."
    >
      <section className="space-y-3 text-xs text-zinc-300 leading-relaxed bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6">
        <h2 className="text-sm font-bold text-white">1. Telemetry &amp; Account Data Processed</h2>
        <p>
          When you create a workspace on DevPulse Cloud, we store your account identifier, verified handle, email address,
          and project configuration. Telemetry ingested via SDKs, OTLP traces, Loki push streams, or error beacons may
          include stack frames, release tags, request paths, and error messages after automated PII scrubbing.
        </p>
        <h2 className="text-sm font-bold text-white pt-2">2. Zero-Storage Ephemeral Keys</h2>
        <p>
          Connector forms include a <strong>Do Not Store Key (Ephemeral — memory only)</strong> option. When selected,
          private npm, GitHub, Docker, or payment tokens are used strictly in memory for that live sync and are never
          persisted to Turso or R2.
        </p>
        <h2 className="text-sm font-bold text-white pt-2">3. Export &amp; Erasure Rights</h2>
        <p>
          Authenticated workspace owners can export project data via <code>/api/v1/privacy/export</code> or delete
          projects and workspaces directly from Settings. Statutory notices:{" "}
          <Link href="/privacy/dpdp" className="text-indigo-400 underline">
            India DPDP Act 2023 Disclosure
          </Link>{" "}
          and{" "}
          <Link href="/privacy/subprocessors" className="text-indigo-400 underline">
            Full Subprocessor Registry
          </Link>
          .
        </p>
      </section>
    </TrustShell>
  );
}
