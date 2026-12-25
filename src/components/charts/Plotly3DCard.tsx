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

function Plotly2DFallbackChart({
  figure,
  height,
  palette,
  emptyMessage,
}: {
  figure: PlotlyFigureSpec;
  height: number;
  palette: DevPulseVizPalette;
  emptyMessage: string;
}) {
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

  // Extract scatter trace if available so 2D mode still visualizes real coordinates
  const scatter = figure.data.find(
    (t) => Array.isArray((t as { x?: unknown[] }).x) && (t as { mode?: string }).mode === "markers"
  ) as
    | {
        x?: number[];
        y?: number[];
        z?: number[];
        text?: string[];
        marker?: { color?: string[] | string; size?: number[] };
      }
    | undefined;

  if (scatter?.x && scatter.y && scatter.x.length > 0) {
    const xs = scatter.x;
    const ys = scatter.y;
    const maxX = Math.max(2600, ...xs) * 1.1;
    const maxY = Math.max(220, ...ys) * 1.1;
    const goodW = Math.min(300, (2500 / maxX) * 300);
    const goodH = Math.min(180, (200 / maxY) * 180);

    return (
      <div style={{ height }} className="rounded-xl bg-zinc-950/90 border border-zinc-800/90 p-3 flex flex-col justify-between">
        <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
          <span>2D Projection (LCP × INP)</span>
          <span className="text-emerald-400">Good Zone &le; 2500ms / 200ms</span>
        </div>
        <svg viewBox="0 0 340 210" className="w-full flex-1">
          <rect
            x={30}
            y={190 - goodH}
            width={goodW}
            height={goodH}
            fill={palette.success}
            fillOpacity={0.08}
            stroke={palette.success}
            strokeDasharray="4 3"
            strokeOpacity={0.6}
          />
          <line x1={30} y1={190} x2={330} y2={190} stroke={palette.axisLine} strokeWidth={1} />
          <line x1={30} y1={10} x2={30} y2={190} stroke={palette.axisLine} strokeWidth={1} />
          {xs.map((x, idx) => {
            const cx = 30 + (x / maxX) * 300;
            const cy = 190 - ((ys[idx] ?? 0) / maxY) * 180;
            const col = Array.isArray(scatter.marker?.color)
              ? scatter.marker?.color[idx] || palette.series[1]
              : palette.series[1];
            const tip = scatter.text?.[idx]?.replace(/<br>/g, " · ") || `${x}ms / ${ys[idx]}ms`;
            return (
              <circle key={idx} cx={cx} cy={cy} r={6} fill={col} fillOpacity={0.9} stroke={palette.bg} strokeWidth={1.5}>
                <title>{tip}</title>
              </circle>
            );
          })}
          <text x={180} y={205} textAnchor="middle" fontSize="9" fill={palette.textMuted} fontFamily="monospace">
            LCP p75 (ms)
          </text>
          <text x={12} y={100} textAnchor="middle" fontSize="9" fill={palette.textMuted} fontFamily="monospace" transform="rotate(-90 12 100)">
            INP (ms)
          </text>
        </svg>
      </div>
    );
  }

  // Fallback bar strip for 3D surface plots (anomaly Z-scores / quantile latency)
  const surface = figure.data.find((t) => Array.isArray((t as { z?: unknown[] }).z)) as
    | { x?: string[]; z?: number[][] }
    | undefined;
  const flatValues =
    surface?.z && Array.isArray(surface.z[0])
      ? surface.z[0].map((v, i) => ({
          label: surface.x?.[i] || `#${i + 1}`,
          value: Number(v || 0),
        }))
      : [];
  const maxV = Math.max(1, ...flatValues.map((d) => Math.abs(d.value)));

  return (
    <div style={{ height }} className="rounded-xl bg-zinc-950/90 border border-zinc-800/90 p-4 flex flex-col justify-between">
      <div className="text-[10px] font-mono text-zinc-400">2D Signal Magnitude Slice</div>
      <div className="flex-1 flex items-end gap-2 pt-3 pb-1">
        {flatValues.slice(-14).map((d, i) => (
          <div key={i} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
            <div
              style={{
                height: `${Math.max(12, Math.round((Math.abs(d.value) / maxV) * 100))}%`,
                backgroundColor: Math.abs(d.value) >= 2.5 ? palette.danger : palette.series[0],
              }}
              className="w-full rounded-t"
              title={`${d.label}: ${d.value.toFixed(2)}`}
            />
            <span className="text-[8px] font-mono text-zinc-500 truncate max-w-full">
              {d.label.slice(-5)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Plotly3DCard({
  title,
  subtitle,
  badge = "Plotly GL3D",
  vizModeOverride,
  height = 310,
  buildFigure,
  emptyMessage = "Collect telemetry samples to unlock interactive 3D statistical plots.",
  fallback,
}: {
  title: string;
  subtitle: string;
  badge?: string;
  vizModeOverride?: "rich" | "minimal";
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
      vizModeOverride={vizModeOverride}
      minHeight={height}
      fallback={
        fallback ??
        ((ctx) => (
          <Plotly2DFallbackChart
            figure={buildFigure(ctx.palette)}
            height={height}
            palette={ctx.palette}
            emptyMessage={emptyMessage}
          />
        ))
      }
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
