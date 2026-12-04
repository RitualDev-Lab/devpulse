"use client";

import React, { useEffect, useState } from "react";

const RTF =
  typeof Intl !== "undefined" && typeof Intl.RelativeTimeFormat === "function"
    ? new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "narrow" })
    : null;

export function formatUtcFallback(dateInput: string | Date | number | null | undefined): string {
  if (!dateInput) return "N/A";
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return "N/A";
  const iso = d.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function formatRelativeTimeLabel(
  dateInput: string | Date | number | null | undefined,
  nowMs: number
): string {
  if (!dateInput) return "never";
  const ms =
    dateInput instanceof Date
      ? dateInput.getTime()
      : typeof dateInput === "number"
      ? dateInput
      : Date.parse(dateInput);
  if (!Number.isFinite(ms)) return "N/A";

  const diffSeconds = Math.round((ms - nowMs) / 1000);
  const absSeconds = Math.abs(diffSeconds);
  if (absSeconds < 45) return diffSeconds <= 0 ? "just now" : "in a moment";

  const units: Array<{ unit: Intl.RelativeTimeFormatUnit; seconds: number; suffix: string }> = [
    { unit: "year", seconds: 31536000, suffix: "y" },
    { unit: "month", seconds: 2592000, suffix: "mo" },
    { unit: "day", seconds: 86400, suffix: "d" },
    { unit: "hour", seconds: 3600, suffix: "h" },
    { unit: "minute", seconds: 60, suffix: "m" },
  ];

  for (const u of units) {
    if (absSeconds >= u.seconds || u.unit === "minute") {
      const value = Math.round(diffSeconds / u.seconds);
      if (RTF) {
        return RTF.format(value, u.unit);
      }
      const absVal = Math.abs(value);
      return diffSeconds <= 0 ? `${absVal}${u.suffix} ago` : `in ${absVal}${u.suffix}`;
    }
  }
  return "just now";
}

interface RelativeTimeProps {
  timestamp: string | Date | number | null | undefined;
  prefix?: string;
  fallbackText?: string;
  className?: string;
  refreshIntervalMs?: number;
}

/**
 * SSR-safe hydration boundary for relative timestamps ("2m ago").
 * Renders a deterministic UTC stamp on server + initial client hydration pass so React
 * never hits hydration mismatches, then promotes to live-ticking relative formatting.
 */
export function RelativeTime({
  timestamp,
  prefix = "",
  fallbackText = "N/A",
  className,
  refreshIntervalMs = 30000,
}: RelativeTimeProps) {
  const [hydratedNowMs, setHydratedNowMs] = useState<number | null>(null);

  useEffect(() => {
    const tick = () => setHydratedNowMs(Date.now());
    const frame = requestAnimationFrame(tick);
    const id = window.setInterval(tick, refreshIntervalMs);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(id);
    };
  }, [refreshIntervalMs, timestamp]);

  if (!timestamp) {
    return <span className={className}>{prefix ? `${prefix} ${fallbackText}` : fallbackText}</span>;
  }

  const parsedDate = timestamp instanceof Date ? timestamp : new Date(timestamp);
  const validIso = Number.isNaN(parsedDate.getTime()) ? undefined : parsedDate.toISOString();
  const utcLabel = formatUtcFallback(parsedDate);
  const display =
    hydratedNowMs === null ? utcLabel : formatRelativeTimeLabel(parsedDate, hydratedNowMs);

  return (
    <time
      dateTime={validIso}
      title={utcLabel}
      className={`tabular-nums ${className || ""}`.trim()}
    >
      {prefix ? `${prefix} ${display}` : display}
    </time>
  );
}
