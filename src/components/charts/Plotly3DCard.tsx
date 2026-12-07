"use client";

import React, { useState } from "react";
import { BarChart3 } from "lucide-react";
import { VizCanvasFrame } from "@/components/charts/VizCanvasFrame";
import { createLazyVizComponent } from "@/components/charts/dynamic-viz";
import type { DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import type { PlotlyFigureSpec } from "@/lib/charts/plotly-builders";

const LazyPlotlyChartCanvas = createLazyVizComponent(
  () => import("@/components/charts/PlotlyChartCanvas")
);

export function Plotly3DCard({
  title,
  subtitle,
  badge = "Plotly GL3D",
  height = 310,
  buildFigure,
  emptyMessage = "Collect telemetry samples to unlock interactive 3D statistical plots.",
  fallback,
}: {
  title: string;
  subtitle: string;
  badge?: string;
  height?: number;
  buildFigure: (palette: DevPulseVizPalette) => PlotlyFigureSpec;
  emptyMessage?: string;
  fallback?: React.ReactNode;
}) {
  const [plotError, setPlotError] = useState(false);

  return (
    <VizCanvasFrame
      title={title}
      subtitle={subtitle}
      badge={badge}
      engine="plotly"
      requiresWebGl2={!plotError}
      minHeight={height}
      fallback={fallback}
    >
      {(ctx) => {
        const figure = buildFigure(ctx.palette);
        if (!figure.hasData) {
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
          <LazyPlotlyChartCanvas
            figure={figure}
            height={height}
            onPlotError={() => setPlotError(true)}
          />
        );
      }}
    </VizCanvasFrame>
  );
}
