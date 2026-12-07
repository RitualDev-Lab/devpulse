"use client";

import React, { useMemo } from "react";
import type { ErrorEventItem } from "./ErrorStreamCard";
import { InteractiveGlobeCard, type GlobeRegionPoint } from "./InteractiveGlobeCard";

export function GeoErrorHeatmap({
  errors,
  selectedCountry,
  onSelectCountry,
}: {
  errors: ErrorEventItem[];
  selectedCountry?: string | null;
  onSelectCountry?: (code: string | null) => void;
}) {
  const globePoints = useMemo<GlobeRegionPoint[]>(() => {
    const byCountry = new Map<
      string,
      { code: string; count: number; topError: string; topOs: string; regressions: number }
    >();

    for (const e of errors) {
      const code = (e.countryCode || "US").toUpperCase();
      const prev = byCountry.get(code);
      if (!prev) {
        byCountry.set(code, {
          code,
          count: 1,
          topError: e.errorName.split(":")[0].trim(),
          topOs: e.os || e.runtime,
          regressions: e.isRegression ? 1 : 0,
        });
      } else {
        prev.count += 1;
        if (e.isRegression) prev.regressions += 1;
      }
    }

    return Array.from(byCountry.values())
      .sort((a, b) => b.count - a.count)
      .map((item) => ({
        code: item.code,
        count: item.count,
        subtitle: `Top: ${item.topError} • ${item.topOs}${
          item.regressions > 0 ? ` • ${item.regressions} regression(s)` : ""
        }`,
      }));
  }, [errors]);

  return (
    <InteractiveGlobeCard
      title="Global Crash & Telemetry Globe"
      subtitle="Interactive 3D geo distribution (cf-ipcountry) — click any region or pin to filter crashes."
      points={globePoints}
      mode="errors"
      selectedCountry={selectedCountry}
      onSelectCountry={onSelectCountry}
      emptyMessage="No crash locations recorded yet."
    />
  );
}
