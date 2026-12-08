import type { Metadata } from "next";
import { SUBPROCESSORS, TrustShell } from "@/components/legal/TrustShell";

export const metadata: Metadata = {
  title: "Subprocessor Registry & DPA | DevPulse Cloud",
  description: "Complete subprocessor list and processing purposes for DevPulse Cloud.",
  alternates: { canonical: "/privacy/subprocessors" },
};

export default function SubprocessorsPage() {
  return (
    <TrustShell
      activeTab="subprocessors"
      title="DevPulse Cloud Subprocessor Registry"
      subtitle="Third-party infrastructure providers authorized under our Data Processing Addendum (DPA) to operate DevPulse Cloud."
    >
      <div className="space-y-4">
        {SUBPROCESSORS.map((item) => (
          <div
            key={item.name}
            className="p-5 rounded-2xl bg-zinc-900/90 border border-zinc-800 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white">{item.name}</h2>
              <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-zinc-950 border border-zinc-800 text-zinc-300">
                {item.region}
              </span>
            </div>
            <p className="text-xs text-indigo-300 font-medium">{item.role}</p>
            <p className="text-xs text-zinc-400">
              <strong className="text-zinc-200">Data Categories:</strong> {item.dataTypes}
            </p>
            <p className="text-xs text-zinc-400">
              <strong className="text-zinc-200">Security Controls:</strong> {item.security}
            </p>
          </div>
        ))}
      </div>
    </TrustShell>
  );
}
