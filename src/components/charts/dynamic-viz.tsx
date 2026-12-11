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

/**
 * Lazy variant for dashboard widgets that use named exports (for example,
 * `WebAnalyticsCard` and `UptimeMonitorsCard`). The import() stays at the
 * top level of the client module, as required for Next.js code splitting.
 */
export function createNamedLazyVizComponent<TProps extends object>(
  loader: () => Promise<Record<string, React.ComponentType<TProps>>>,
  exportName: string,
) {
  return dynamic(
    async () => {
      const mod = await loader();
      const component = mod[exportName] ?? mod.default;
      if (!component) throw new Error(`Named lazy component "${exportName}" was not exported`);
      return { default: component };
    },
    {
      ssr: false,
      loading: () => <WidgetSkeleton variant="chart" />,
    },
  );
}
