"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import type { DashboardShellMeta } from "@/lib/dashboard/load-workspace";
import { WorkspaceShell } from "./WorkspaceShell";
import { WorkspaceCacheProvider } from "./WorkspaceCacheContext";
import { ToastProvider } from "./ToastContext";

function PersistentChromeFallback({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex">
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-zinc-800/80 bg-zinc-950/95">
        <div className="h-14 px-4 flex items-center border-b border-zinc-800/80">
          <span className="font-extrabold text-white text-base tracking-tight">DevPulse</span>
        </div>
        <div className="p-3 space-y-2 animate-pulse">
          {[...Array(7)].map((_, i) => (
            <div key={i} className="h-8 rounded-xl bg-zinc-900/80 border border-zinc-800/60" />
          ))}
        </div>
      </aside>
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        <header className="h-14 border-b border-zinc-800/80 bg-zinc-950/75 sticky top-0 z-30 px-4 sm:px-6 flex items-center justify-between">
          <div className="h-7 w-40 rounded-lg bg-zinc-900 animate-pulse" />
          <div className="h-7 w-28 rounded-lg bg-zinc-900 animate-pulse" />
        </header>
        <main className="flex-1 w-full max-w-none px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>
      </div>
    </div>
  );
}

function DashboardLayoutShellInner({
  shellMeta,
  children,
}: {
  shellMeta: DashboardShellMeta;
  children: React.ReactNode;
}) {
  const searchParams = useSearchParams();
  const isDemo = searchParams.get("demo") === "1";
  const requestedProject = searchParams.get("project");
  const publicDemoSlug =
    requestedProject?.toLowerCase() === "devpulse" ||
    requestedProject?.toLowerCase() === "devshelf";

  if (!shellMeta.user && !isDemo && !publicDemoSlug) {
    return <>{children}</>;
  }

  if (shellMeta.user && shellMeta.projects.length === 0) {
    return <>{children}</>;
  }

  const projectList =
    shellMeta.projects.length > 0
      ? shellMeta.projects
      : shellMeta.demoProject
      ? [shellMeta.demoProject]
      : [];

  if (projectList.length === 0) {
    return <>{children}</>;
  }

  const activeProject =
    (requestedProject &&
      projectList.find(
        (p) => p.slug === requestedProject || p.id === requestedProject
      )) ||
    projectList[0];

  return (
    <WorkspaceShell
      currentProject={activeProject}
      projects={projectList}
      storageTier={shellMeta.storageTier}
      customDomain={shellMeta.customDomain}
      isDemo={!shellMeta.user && (isDemo || publicDemoSlug)}
    >
      {children}
    </WorkspaceShell>
  );
}

export function DashboardLayoutShell({
  shellMeta,
  children,
}: {
  shellMeta: DashboardShellMeta;
  children: React.ReactNode;
}) {
  const hasWorkspaceChrome =
    Boolean(shellMeta.user && shellMeta.projects.length > 0) ||
    Boolean(shellMeta.demoProject);

  return (
    <ToastProvider>
      <WorkspaceCacheProvider isAuthenticated={Boolean(shellMeta.user)}>
        <Suspense
          fallback={
            hasWorkspaceChrome ? (
              <PersistentChromeFallback>{children}</PersistentChromeFallback>
            ) : (
              <>{children}</>
            )
          }
        >
          <DashboardLayoutShellInner shellMeta={shellMeta}>
            {children}
          </DashboardLayoutShellInner>
        </Suspense>
      </WorkspaceCacheProvider>
    </ToastProvider>
  );
}
