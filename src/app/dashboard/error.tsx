"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw, LayoutDashboard, Bug } from "lucide-react";

export default function DashboardErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Dashboard route error:", error);
  }, [error]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-2xl border border-red-500/30 bg-zinc-900/90 backdrop-blur-md p-6 shadow-2xl space-y-5">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-red-400" />
          </div>
          <div className="space-y-1 min-w-0">
            <h2 className="text-base font-bold text-white">
              Workspace Panel Interrupted
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              This dashboard panel encountered a runtime error while rendering telemetry. Your WorkspaceShell navigation, sidebar, and stored data remain intact.
            </p>
            {error?.digest && (
              <p className="text-[11px] font-mono text-zinc-500 pt-1">
                Reference Digest: <span className="text-zinc-300">{error.digest}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry View</span>
          </button>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-200 transition"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>Dashboard Overview</span>
          </Link>
          <Link
            href="/dashboard/crashes"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300 transition"
          >
            <Bug className="w-3.5 h-3.5 text-amber-400" />
            <span>Open Crash Triage</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
