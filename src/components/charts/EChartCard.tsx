"use client";

import React, { useState } from "react";
import { BarChart3 } from "lucide-react";
import { VizCanvasFrame } from "@/components/charts/VizCanvasFrame";
import { createLazyVizComponent } from "@/components/charts/dynamic-viz";
import type { DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import type { BuiltEChartSpec } from "@/lib/charts/echarts-builders";

const LazyEChartCanvas = createLazyVizComponent(
  () => import("@/components/charts/EChartCanvas")
);

export function EChartCard({
  title,
  subtitle,
  badge,
  actions,
  requiresGl = false,
  vizModeOverride,
  height = 295,
  buildOption,
  fallbackOption,
  emptyMessage = "No telemetry samples available for this chart yet.",
  fallback,
}: {
  title: string;
  subtitle?: string;
  badge?: string;
  actions?: React.ReactNode;
  requiresGl?: boolean;
  vizModeOverride?: "rich" | "minimal";
  height?: number;
  buildOption: (palette: DevPulseVizPalette) => BuiltEChartSpec;
  fallbackOption?: (palette: DevPulseVizPalette) => BuiltEChartSpec;
  emptyMessage?: string;
  fallback?: React.ReactNode | ((ctx: import("@/components/charts/VizCanvasFrame").VizRenderContext) => React.ReactNode);
}) {
  const [chartError, setChartError] = useState(false);

  const resolvedFallback =
    fallback ??
    (fallbackOption
      ? (ctx: import("@/components/charts/VizCanvasFrame").VizRenderContext) => {
          const spec = fallbackOption(ctx.palette);
          if (!spec.hasData) {
            return (
              <div
                style={{ height }}
                className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 flex flex-col items-center justify-center text-center p-4 gap-2"
              >
                <BarChart3 className="w-5 h-5 text-cyan-400" />
                <p className="text-xs text-zinc-400 max-w-md">{emptyMessage}</p>
              </div>
            );
          }
          return (
            <LazyEChartCanvas
              option={spec.option}
              requiresGl={false}
              height={height}
              onChartError={() => setChartError(true)}
            />
          );
        }
      : undefined);

  return (
    <VizCanvasFrame
      title={title}
      subtitle={subtitle}
      badge={badge}
      actions={actions}
      engine={requiresGl ? "echarts-gl" : "echarts"}
      requiresWebGl2={requiresGl && !chartError}
      vizModeOverride={vizModeOverride}
      minHeight={height}
      fallback={resolvedFallback}
    >
      {(ctx) => {
        const spec = buildOption(ctx.palette);
        if (!spec.hasData) {
          return (
            <div
              style={{ height }}
              className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 flex flex-col items-center justify-center text-center p-4 gap-2"
            >
              <BarChart3 className="w-5 h-5 text-cyan-400" />
              <p className="text-xs text-zinc-400 max-w-md">{emptyMessage}</p>
            </div>
          );
        }

        return (
          <LazyEChartCanvas
            option={spec.option}
            requiresGl={requiresGl}
            height={height}
            onChartError={() => setChartError(true)}
          />
        );
      }}
    </VizCanvasFrame>
  );
}
