"use client";

import React, { useMemo, useState } from "react";
import { Network, Pause, Play, Tag } from "lucide-react";
import { VizCanvasFrame } from "@/components/charts/VizCanvasFrame";
import { createLazyVizComponent } from "@/components/charts/dynamic-viz";
import { shouldAutoRotate, type DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import type { Graph3DDataset, Graph3DNode } from "@/lib/charts/three-graph";

const LazyThreeNodeGraphCanvas = createLazyVizComponent(
  () => import("@/components/charts/ThreeNodeGraphCanvas")
);

function SvgNodeGraphFallback({
  dataset,
  selectedNodeId,
  onSelectNode,
}: {
  dataset: Graph3DDataset;
  selectedNodeId?: string | null;
  onSelectNode?: (node: Graph3DNode) => void;
}) {
  const nodeMap = useMemo(
    () => new Map(dataset.nodes.map((n) => [n.id, n])),
    [dataset.nodes]
  );

  const project2d = (pos: [number, number, number]): [number, number] => [
    180 + pos[0] * 32,
    130 - pos[1] * 26,
  ];

  return (
    <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3">
      <svg viewBox="0 0 360 260" className="w-full h-[270px] select-none">
        {dataset.edges.map((e) => {
          const from = nodeMap.get(e.from);
          const to = nodeMap.get(e.to);
          if (!from || !to) return null;
          const [x1, y1] = project2d(from.position);
          const [x2, y2] = project2d(to.position);
          return (
            <line
              key={e.id}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={e.color}
              strokeOpacity={0.45}
              strokeWidth={1.3}
            />
          );
        })}

        {dataset.nodes.map((node) => {
          const [cx, cy] = project2d(node.position);
          const selected = selectedNodeId === node.id;
          const r = Math.max(5, Math.min(13, node.radius * 22));
          return (
            <g
              key={node.id}
              onClick={() => onSelectNode?.(node)}
              className="cursor-pointer"
            >
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill={node.color}
                stroke={selected ? "#ffffff" : "#09090b"}
                strokeWidth={selected ? 2 : 1}
              >
                <title>{`${node.label} — ${node.metricLabel}`}</title>
              </circle>
              <text
                x={cx}
                y={cy - r - 4}
                textAnchor="middle"
                fontSize="8"
                fontFamily="monospace"
                fill="#e4e4e7"
              >
                {node.label.slice(0, 18)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ForceGraph3DCard({
  title,
  subtitle,
  buildDataset,
  selectedNodeId,
  onSelectNode,
  vizModeOverride,
  emptyMessage = "No nodes to visualize yet.",
}: {
  title: string;
  subtitle: string;
  buildDataset: (palette: DevPulseVizPalette) => Graph3DDataset;
  selectedNodeId?: string | null;
  onSelectNode?: (node: Graph3DNode) => void;
  vizModeOverride?: "rich" | "minimal";
  emptyMessage?: string;
}) {
  const [autoRotate, setAutoRotate] = useState(false);
  const [showAllLabels, setShowAllLabels] = useState(false);
  const [r3fErrored, setR3fErrored] = useState(false);
  const [localSelected, setLocalSelected] = useState<Graph3DNode | null>(null);

  const handleSelect = (node: Graph3DNode) => {
    setLocalSelected(node);
    onSelectNode?.(node);
  };

  const renderContent = (
    useWebGl: boolean,
    palette: DevPulseVizPalette,
    prefersReducedMotion: boolean
  ) => {
    const dataset = buildDataset(palette);
    const activeNode =
      dataset.nodes.find((n) => n.id === (selectedNodeId ?? localSelected?.id)) ||
      localSelected ||
      dataset.nodes[0] ||
      null;

    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Network className="w-4 h-4 text-indigo-400" />
              <span>{title}</span>
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">{subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {useWebGl && (
              <>
                <button
                  type="button"
                  onClick={() => setShowAllLabels((s) => !s)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] transition ${
                    showAllLabels
                      ? "bg-indigo-600/20 border-indigo-500/40 text-indigo-200"
                      : "bg-zinc-950 border-zinc-800 text-zinc-300 hover:bg-zinc-800"
                  }`}
                >
                  <Tag className="w-3 h-3" />
                  <span>{showAllLabels ? "Hide Labels" : "All Labels"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAutoRotate((r) => !r)}
                  disabled={prefersReducedMotion}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 transition disabled:cursor-not-allowed disabled:opacity-50"
                  aria-pressed={shouldAutoRotate(autoRotate, prefersReducedMotion)}
                  title={prefersReducedMotion ? "Automatic orbit is disabled by your reduced-motion preference" : undefined}
                >
                  {shouldAutoRotate(autoRotate, prefersReducedMotion) ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  <span>{prefersReducedMotion ? "Motion reduced" : shouldAutoRotate(autoRotate, prefersReducedMotion) ? "Pause Orbit" : "Orbit"}</span>
                </button>
              </>
            )}
            <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-zinc-950 border border-zinc-800 text-zinc-300">
              {dataset.nodes.length} nodes · {dataset.edges.length} edges
            </span>
          </div>
        </div>

        {dataset.nodes.length === 0 ? (
          <div className="h-[260px] rounded-xl bg-zinc-950/70 border border-zinc-800 flex items-center justify-center text-xs text-zinc-400 p-4 text-center">
            {emptyMessage}
          </div>
        ) : useWebGl ? (
          <LazyThreeNodeGraphCanvas
            dataset={dataset}
            palette={palette}
            selectedNodeId={selectedNodeId ?? activeNode?.id ?? null}
            autoRotate={autoRotate}
            showAllLabels={showAllLabels}
            prefersReducedMotion={prefersReducedMotion}
            onSelectNode={handleSelect}
            onWebGlError={() => setR3fErrored(true)}
          />
        ) : (
          <SvgNodeGraphFallback
            dataset={dataset}
            selectedNodeId={selectedNodeId ?? activeNode?.id ?? null}
            onSelectNode={handleSelect}
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-1">
          <div className="flex items-center gap-3 text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-400" /> Healthy / Allowed
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-400" /> Slow / Warning
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-rose-400" /> Error / Blocked
            </span>
          </div>
          {activeNode && (
            <div className="font-mono text-zinc-200 truncate">
              <span className="text-cyan-300 font-semibold">{activeNode.label}</span>
              {" — "}
              <span className="text-zinc-400">{activeNode.metricLabel}</span>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <VizCanvasFrame
      engine="r3f"
      requiresWebGl2={!r3fErrored}
      vizModeOverride={vizModeOverride}
      minHeight={420}
      fallback={(vizCtx) =>
        renderContent(false, vizCtx.palette, vizCtx.capabilities.prefersReducedMotion)
      }
    >
      {(vizCtx) =>
        renderContent(
          vizCtx.webglActive && !r3fErrored,
          vizCtx.palette,
          vizCtx.capabilities.prefersReducedMotion
        )
      }
    </VizCanvasFrame>
  );
}
