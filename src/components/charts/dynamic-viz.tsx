"use client";

import React from "react";
import dynamic from "next/dynamic";
import { WidgetSkeleton } from "@/components/dashboard/ui/DashboardStates";

/**
 * Helper for code-splitting heavy visualization modules (`echarts-gl`, `deck.gl`,
 * `@react-three/fiber`, `plotly.js`) strictly on the client (`ssr: false`)
 * with DevPulse's unified chart loading skeleton.
 */
export function createLazyVizComponent<TProps extends object>(
  loader: () => Promise<{ default: React.ComponentType<TProps> }>
) {
  return dynamic(loader, {
    ssr: false,
    loading: () => <WidgetSkeleton variant="chart" />,
  });
}
