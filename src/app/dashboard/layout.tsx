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

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const shellMeta = await loadDashboardShellMeta();

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#08090c]" />}>
      <DashboardLayoutShell shellMeta={shellMeta}>
        {children}
      </DashboardLayoutShell>
    </Suspense>
  );
}
