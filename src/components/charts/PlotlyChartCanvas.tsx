"use client";

import React, { useEffect, useRef } from "react";
import Plotly from "plotly.js-gl3d-dist-min";
import type { PlotlyFigureSpec } from "@/lib/charts/plotly-builders";

interface PlotlyChartCanvasProps {
  figure: PlotlyFigureSpec;
  height?: number;
  onPlotError?: () => void;
}

export default function PlotlyChartCanvas({
  figure,
  height = 310,
  onPlotError,
}: PlotlyChartCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onErrorRef = useRef(onPlotError);
  useEffect(() => {
    onErrorRef.current = onPlotError;
  }, [onPlotError]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !figure.hasData) return;

    let cancelled = false;
    let rafId = 0;

    const mountPlot = () => {
      if (cancelled || !el) return;
      if (el.offsetWidth === 0 || el.offsetHeight === 0) {
        rafId = requestAnimationFrame(mountPlot);
        return;
      }

      Plotly.react(el, figure.data, figure.layout, figure.config)
        .then(() => {
          if (!cancelled && el && el.offsetWidth > 0) {
            try {
              const res = Plotly.Plots.resize(el);
              if (res && typeof (res as Promise<unknown>).catch === "function") {
                (res as Promise<unknown>).catch(() => {});
              }
            } catch {
              // ignore transient resize errors
            }
          }
        })
        .catch(() => {
          if (!cancelled) onErrorRef.current?.();
        });
    };

    mountPlot();

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (!cancelled && el && el.offsetWidth > 0 && el.offsetHeight > 0) {
              try {
                const res = Plotly.Plots.resize(el);
                if (res && typeof (res as Promise<unknown>).catch === "function") {
                  (res as Promise<unknown>).catch(() => {});
                }
              } catch {
                // ignore transient resize error during unmount
              }
            }
          })
        : null;
    observer?.observe(el);

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      observer?.disconnect();
      try {
        Plotly.purge(el);
      } catch {
        // ignore purge cleanup failure
      }
    };
  }, [figure]);

  return (
    <div className="w-full rounded-xl bg-zinc-950/90 border border-zinc-800/90 overflow-hidden p-1.5">
      <div ref={containerRef} style={{ height }} className="w-full min-w-[200px]" />
    </div>
  );
}
