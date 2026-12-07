"use client";

import React, { useEffect, useRef } from "react";
import type { EChartsCoreOption, EChartsType } from "echarts";

interface EChartCanvasProps {
  option: EChartsCoreOption;
  requiresGl?: boolean;
  height?: number;
  onChartError?: () => void;
}

export default function EChartCanvas({
  option,
  requiresGl = false,
  height = 300,
  onChartError,
}: EChartCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<EChartsType | null>(null);
  const onErrorRef = useRef(onChartError);
  useEffect(() => {
    onErrorRef.current = onChartError;
  }, [onChartError]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let cleanupContextListener: (() => void) | null = null;

    (async () => {
      try {
        const echarts = await import("echarts");
        if (requiresGl) {
          await import("echarts-gl");
        }
        if (cancelled || !containerRef.current) return;

        const instance = echarts.init(containerRef.current, undefined, {
          renderer: "canvas",
        });
        chartRef.current = instance;
        instance.setOption(option, { notMerge: true });

        const canvas = containerRef.current.querySelector("canvas");
        if (canvas && requiresGl) {
          const handleContextLost = (event: Event) => {
            event.preventDefault();
            if (!cancelled) onErrorRef.current?.();
          };
          canvas.addEventListener("webglcontextlost", handleContextLost);
          cleanupContextListener = () => {
            canvas.removeEventListener("webglcontextlost", handleContextLost);
          };
        }

        if (typeof ResizeObserver !== "undefined") {
          observer = new ResizeObserver(() => {
            if (!cancelled && chartRef.current && !chartRef.current.isDisposed()) {
              chartRef.current.resize();
            }
          });
          observer.observe(containerRef.current);
        }
      } catch {
        if (!cancelled) onErrorRef.current?.();
      }
    })();

    return () => {
      cancelled = true;
      observer?.disconnect();
      cleanupContextListener?.();
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.dispose();
      }
      chartRef.current = null;
    };
  }, [option, requiresGl]);

  return (
    <div className="w-full rounded-xl bg-zinc-950/85 border border-zinc-800/90 p-2 overflow-hidden">
      <div ref={containerRef} style={{ height }} className="w-full" />
    </div>
  );
}
