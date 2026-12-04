"use client";

import React, { useState } from "react";
import { Check, Copy, Loader2, Play, Sparkles } from "lucide-react";

/**
 * Standardized loading skeleton for DevPulse telemetry cards, trace/log explorers, and admin panels.
 */
export function WidgetSkeleton({
  variant = "list",
  rows = 4,
}: {
  variant?: "list" | "cards" | "chart";
  rows?: number;
}) {
  if (variant === "cards") {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 animate-pulse">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="p-4 rounded-2xl bg-zinc-900/70 border border-zinc-800/80 space-y-2.5"
          >
            <div className="h-3.5 w-28 rounded bg-zinc-800" />
            <div className="h-6 w-20 rounded-lg bg-zinc-800/90" />
            <div className="h-3 w-full rounded bg-zinc-900" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === "chart") {
    return (
      <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800/80 space-y-4 animate-pulse">
        <div className="flex items-center justify-between">
          <div className="h-4 w-40 rounded bg-zinc-800" />
          <div className="h-6 w-24 rounded-lg bg-zinc-800/80" />
        </div>
        <div className="h-44 w-full rounded-xl bg-zinc-950/80 border border-zinc-800/70 flex items-end gap-2 p-4">
          {[40, 75, 55, 90, 62, 84, 48, 70].map((h, i) => (
            <div
              key={i}
              style={{ height: `${h}%` }}
              className="flex-1 rounded-t bg-zinc-800/80"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="p-3.5 rounded-xl bg-zinc-950/80 border border-zinc-800/80 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-7 h-7 rounded-lg bg-zinc-800 shrink-0" />
            <div className="space-y-1.5 flex-1">
              <div className="h-3.5 w-48 max-w-full rounded bg-zinc-800" />
              <div className="h-3 w-72 max-w-full rounded bg-zinc-900" />
            </div>
          </div>
          <div className="h-6 w-16 rounded-lg bg-zinc-800 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/**
 * Standardized actionable empty state with interactive 1-click SDK verification and clipboard snippet copy.
 */
export function ActionableEmptyState({
  icon,
  title,
  description,
  sdkSnippet,
  primaryLabel = "Send Test Crash",
  primaryBusy = false,
  onPrimaryAction,
  secondaryLabel,
  onSecondaryAction,
  statusBanner,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  sdkSnippet?: string;
  primaryLabel?: string;
  primaryBusy?: boolean;
  onPrimaryAction?: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
  statusBanner?: string | null;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!sdkSnippet || typeof navigator === "undefined") return;
    navigator.clipboard?.writeText(sdkSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/60 p-6 text-center space-y-4">
      <div className="mx-auto w-11 h-11 rounded-2xl bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-center text-indigo-300">
        {icon || <Sparkles className="w-5 h-5" />}
      </div>

      <div className="max-w-md mx-auto space-y-1.5">
        <h3 className="text-sm font-bold text-white">{title}</h3>
        <p className="text-xs text-zinc-400 leading-relaxed">{description}</p>
      </div>

      {statusBanner && (
        <div className="max-w-md mx-auto px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 font-medium">
          {statusBanner}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2.5">
        {onPrimaryAction && (
          <button
            type="button"
            disabled={primaryBusy}
            onClick={onPrimaryAction}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition disabled:opacity-60"
          >
            {primaryBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>{primaryLabel}</span>
          </button>
        )}

        {sdkSnippet && (
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-200 transition"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-300">Copied SDK Snippet</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy SDK</span>
              </>
            )}
          </button>
        )}

        {secondaryLabel && onSecondaryAction && (
          <button
            type="button"
            onClick={onSecondaryAction}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-300 transition"
          >
            <span>{secondaryLabel}</span>
          </button>
        )}
      </div>

      {sdkSnippet && (
        <pre
          tabIndex={0}
          aria-label="SDK installation snippet"
          className="max-w-xl mx-auto text-left p-3 rounded-xl bg-zinc-950 border border-zinc-800/90 text-[11px] font-mono text-zinc-300 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400"
        >
          {sdkSnippet}
        </pre>
      )}
    </div>
  );
}
