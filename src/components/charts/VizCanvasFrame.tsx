"use client";

import React, {
  Component,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Cpu, Layers, Sparkles } from "lucide-react";
import { useWorkspaceAppearance } from "@/components/dashboard/WorkspaceShell";
import { WidgetSkeleton } from "@/components/dashboard/ui/DashboardStates";
import {
  acquireWebGlSlot,
  detectWebGlCapabilities,
  readComputedVizPalette,
  releaseWebGlSlot,
  resolveVizPalette,
  shouldRenderWebGlLayer,
  type DevPulseVizPalette,
  type WebGlCapabilities,
} from "@/lib/charts/viz-runtime";

export interface VizRenderContext {
  palette: DevPulseVizPalette;
  capabilities: WebGlCapabilities;
  isInView: boolean;
  webglActive: boolean;
}

interface VizErrorBoundaryProps {
  onError: () => void;
  fallback: React.ReactNode;
  children: React.ReactNode;
}

class VizErrorBoundary extends Component<
  VizErrorBoundaryProps,
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

export interface VizCanvasFrameProps {
  title?: string;
  subtitle?: string;
  badge?: string;
  actions?: React.ReactNode;
  engine?: "echarts" | "echarts-gl" | "deckgl" | "r3f" | "plotly" | "svg";
  /** When true, enforces WebGL2 check + slot budget and falls back cleanly if unavailable. */
  requiresWebGl2?: boolean;
  /** Bypass IntersectionObserver lazy-mounting for above-the-fold hero visualizations. */
  eager?: boolean;
  /** Override dashboard vizMode (e.g., `"rich"` on public homepage 3D showcase cards). */
  vizModeOverride?: "rich" | "minimal";
  /** Unmount WebGL children when scrolled far away to respect browser WebGL context caps. */
  releaseWhenOffscreen?: boolean;
  /** Root margin passed to IntersectionObserver (defaults to 220px pre-warm). */
  rootMargin?: string;
  /** Explicit min-height matching the chart container to prevent CLS while lazy-mounted. */
  minHeight?: number;
  className?: string;
  /** Rendered when WebGL2 is unavailable, context cap is reached, or WebGL errors occur. */
  fallback?: React.ReactNode | ((ctx: VizRenderContext) => React.ReactNode);
  children: React.ReactNode | ((ctx: VizRenderContext) => React.ReactNode);
}

const ENGINE_LABELS: Record<NonNullable<VizCanvasFrameProps["engine"]>, string> = {
  echarts: "ECharts",
  "echarts-gl": "ECharts GL",
  deckgl: "deck.gl",
  r3f: "Three.js 3D",
  plotly: "Plotly GL3D",
  svg: "2D Vector",
};

/**
 * Shared runtime shell for heavy 2D/3D/WebGL data visualizations.
 * Handles IntersectionObserver lazy-mounting, WebGL2 capability detection,
 * WebGL context budget guarding, error isolation, and live DevPulse theme tokens.
 */
export function VizCanvasFrame({
  title,
  subtitle,
  badge,
  actions,
  engine = "echarts",
  requiresWebGl2 = false,
  eager = false,
  vizModeOverride,
  releaseWhenOffscreen = requiresWebGl2,
  rootMargin = "220px",
  minHeight = 280,
  className = "",
  fallback,
  children,
}: VizCanvasFrameProps) {
  const instanceId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { theme, appearancePrefs, vizMode } = useWorkspaceAppearance();

  const [mounted, setMounted] = useState(false);
  const [hasIntersected, setHasIntersected] = useState(eager);
  const [isInView, setIsInView] = useState(eager);
  const [capabilities, setCapabilities] = useState<WebGlCapabilities>(() => ({
    checked: false,
    hasCanvas2d: false,
    hasWebGl: false,
    hasWebGl2: false,
    prefersReducedMotion: false,
  }));
  const [slotGranted, setSlotGranted] = useState(!requiresWebGl2);
  const [webglFailed, setWebglFailed] = useState(false);

  // Hydrate client WebGL capabilities once
  useEffect(() => {
    setMounted(true);
    setCapabilities(detectWebGlCapabilities());
  }, []);

  // Observe viewport intersection for deferred mount & optional WebGL slot release
  useEffect(() => {
    if (!mounted) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setHasIntersected(true);
      setIsInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        setIsInView(visible);
        if (visible) setHasIntersected(true);
      },
      { rootMargin }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [mounted, rootMargin]);

  const isLiteMode = (vizModeOverride ?? vizMode) === "minimal";
  const shouldMountHeavyChild =
    mounted &&
    hasIntersected &&
    (!releaseWhenOffscreen || isInView);

  // Manage bounded WebGL context slot budget
  useEffect(() => {
    if (!requiresWebGl2 || isLiteMode) {
      releaseWebGlSlot(instanceId);
      setSlotGranted(!requiresWebGl2);
      return;
    }
    if (!shouldMountHeavyChild || !capabilities.checked || !capabilities.hasWebGl2 || webglFailed) {
      releaseWebGlSlot(instanceId);
      setSlotGranted(false);
      return;
    }
    const granted = acquireWebGlSlot(instanceId);
    setSlotGranted(granted);
    return () => {
      releaseWebGlSlot(instanceId);
    };
  }, [
    instanceId,
    requiresWebGl2,
    isLiteMode,
    shouldMountHeavyChild,
    capabilities.checked,
    capabilities.hasWebGl2,
    webglFailed,
  ]);

  // Listen for browser WebGL context loss on child canvases inside this frame
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !requiresWebGl2) return;

    const onContextLost = (event: Event) => {
      event.preventDefault();
      setWebglFailed(true);
    };
    const onContextRestored = () => {
      setWebglFailed(false);
    };

    el.addEventListener("webglcontextlost", onContextLost, true);
    el.addEventListener("webglcontextrestored", onContextRestored, true);
    return () => {
      el.removeEventListener("webglcontextlost", onContextLost, true);
      el.removeEventListener("webglcontextrestored", onContextRestored, true);
    };
  }, [requiresWebGl2]);

  const [computedPalette, setComputedPalette] = useState<DevPulseVizPalette | null>(null);

  useEffect(() => {
    if (!mounted) return;
    setComputedPalette(
      readComputedVizPalette(theme, appearancePrefs.accent, containerRef.current)
    );
  }, [mounted, theme, appearancePrefs.accent]);

  const palette = useMemo<DevPulseVizPalette>(() => {
    if (computedPalette && computedPalette.themeId === theme) {
      return computedPalette;
    }
    return resolveVizPalette(theme, appearancePrefs.accent);
  }, [computedPalette, theme, appearancePrefs.accent]);

  const canRenderWebGl = shouldRenderWebGlLayer({
    requiresWebGl2,
    hasWebGl2: capabilities.hasWebGl2,
    slotGranted,
    webglFailed,
    vizMode: vizModeOverride ?? vizMode,
  });

  const ctx: VizRenderContext = {
    palette,
    capabilities,
    isInView,
    webglActive: canRenderWebGl,
  };

  const renderedFallback =
    typeof fallback === "function"
      ? fallback(ctx)
      : fallback ?? (
          <div
            style={{ minHeight }}
            className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-5 flex flex-col items-center justify-center text-center gap-2"
          >
            <Cpu className="w-5 h-5 text-cyan-400" />
            <div className="text-xs font-semibold text-zinc-200">
              {isLiteMode
                ? "2D Fast Triage Mode Active"
                : !capabilities.hasWebGl2
                  ? "WebGL2 is disabled in this browser"
                  : "2D Safe Mode Active"}
            </div>
            <p className="text-[11px] text-zinc-400 max-w-sm">
              {isLiteMode
                ? "3D WebGL canvases are paused by default for fast incident triage. Switch to 3D Command Center in the top bar anytime."
                : "Hardware 3D acceleration was paused or unavailable for this panel; telemetry data remains intact."}
            </p>
          </div>
        );

  const renderedChildren =
    shouldMountHeavyChild && canRenderWebGl
      ? typeof children === "function"
        ? children(ctx)
        : children
      : null;

  const hasHeader = Boolean(title || subtitle || badge || actions);

  return (
    <section
      ref={containerRef}
      data-viz-engine={engine}
      data-viz-theme={palette.themeId}
      className={`rounded-2xl bg-zinc-900/90 border border-zinc-800/80 shadow-lg shadow-black/30 p-5 space-y-4 ${className}`}
    >
      {hasHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            {title && (
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" />
                <span className="truncate">{title}</span>
              </h3>
            )}
            {subtitle && (
              <details className="mt-0.5 text-xs text-zinc-400">
                <summary className="w-fit cursor-pointer select-none text-[10px] text-zinc-400 hover:text-zinc-200">
                  Chart details
                </summary>
                <p className="mt-1 max-w-2xl">{subtitle}</p>
              </details>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {actions}
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-950 border border-zinc-800 text-[10px] font-mono text-zinc-300">
              <Layers className="w-3 h-3 text-cyan-400" />
              <span>
                {badge || (canRenderWebGl ? ENGINE_LABELS[engine] : isLiteMode ? "2D Triage" : "2D Safe")}
              </span>
            </span>
          </div>
        </div>
      )}

      <div style={{ minHeight }} className="w-full min-w-0 relative">
        {!shouldMountHeavyChild ? (
          <WidgetSkeleton variant="chart" />
        ) : !canRenderWebGl ? (
          renderedFallback
        ) : (
          <VizErrorBoundary
            onError={() => setWebglFailed(true)}
            fallback={renderedFallback}
          >
            {renderedChildren}
          </VizErrorBoundary>
        )}
      </div>
    </section>
  );
}
