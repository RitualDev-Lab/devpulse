import React, { Suspense } from "react";
import type { Metadata } from "next";
import { loadDashboardShellMeta } from "@/lib/dashboard/load-workspace";
import { DashboardLayoutShell } from "@/components/dashboard/DashboardLayoutShell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Mission Control Dashboard",
  description:
    "Interactive DevPulse developer dashboard for Multi-Git PRs, 23+ package registries, crash symbolication, OTLP traces, Loki logs, SBOM CVEs, and MRR.",
  alternates: { canonical: "/dashboard" },
  robots: {
    index: false,
    follow: true,
  },
};

function LayoutStreamFallback() {
  return (
    <div className="min-h-screen bg-[#08090c] flex">
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-zinc-800/80 bg-zinc-950/95">
        <div className="h-14 px-4 flex items-center border-b border-zinc-800/80">
          <span className="font-extrabold text-white text-base tracking-tight">DevPulse</span>
        </div>
      </aside>
      <div className="flex-1 lg:pl-60" />
    </div>
  );
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const shellMeta = await loadDashboardShellMeta();

  return (
    <Suspense fallback={<LayoutStreamFallback />}>
      <DashboardLayoutShell shellMeta={shellMeta}>
        {children}
      </DashboardLayoutShell>
    </Suspense>
  );
}
