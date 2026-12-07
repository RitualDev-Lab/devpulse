"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Deck,
  _GlobeView as GlobeView,
  MapView,
  FlyToInterpolator,
  LightingEffect,
  AmbientLight,
  DirectionalLight,
  type PickingInfo,
} from "@deck.gl/core";
import {
  ArcLayer,
  ColumnLayer,
  PathLayer,
  ScatterplotLayer,
  SolidPolygonLayer,
  TextLayer,
} from "@deck.gl/layers";
import { HeatmapLayer, HexagonLayer } from "@deck.gl/aggregation-layers";
import type { DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import {
  buildDeckGeoDatasets,
  GRATICULE_PATHS,
  hexToRgba,
  LANDMASS_POLYGONS,
  WORLD_OCEAN_RING,
  type DeckGeoArc,
  type DeckGeoNode,
  type GlobeRegionPoint,
} from "@/lib/charts/deck-geo";

export type DeckGlobeLayerMode = "pillars" | "arcs" | "heatmap";

interface DeckGlGlobeCanvasProps {
  points: GlobeRegionPoint[];
  mode: "traffic" | "errors";
  layerMode: DeckGlobeLayerMode;
  palette: DevPulseVizPalette;
  selectedCountry?: string | null;
  focusLon?: number | null;
  focusLat?: number | null;
  spinning: boolean;
  prefersReducedMotion?: boolean;
  onSelectCountry?: (code: string | null) => void;
  onHoverCountry?: (code: string | null) => void;
  onWebGlError?: () => void;
}

const LIGHTING = new LightingEffect({
  ambientLight: new AmbientLight({ color: [255, 255, 255], intensity: 1.35 }),
  directionalLight: new DirectionalLight({
    color: [225, 240, 255],
    intensity: 1.6,
    direction: [-1, -2, -1],
  }),
});

export default function DeckGlGlobeCanvas({
  points,
  mode,
  layerMode,
  palette,
  selectedCountry,
  focusLon,
  focusLat,
  spinning,
  prefersReducedMotion = false,
  onSelectCountry,
  onHoverCountry,
  onWebGlError,
}: DeckGlGlobeCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const deckRef = useRef<Deck<GlobeView | MapView> | null>(null);
  const isInteractingRef = useRef(false);
  const callbacksRef = useRef({ onSelectCountry, onHoverCountry, onWebGlError });
  useEffect(() => {
    callbacksRef.current = { onSelectCountry, onHoverCountry, onWebGlError };
  }, [onSelectCountry, onHoverCountry, onWebGlError]);

  const dataset = useMemo(
    () => buildDeckGeoDatasets(points, mode, palette, selectedCountry),
    [points, mode, palette, selectedCountry]
  );

  const [viewState, setViewState] = useState<{
    longitude: number;
    latitude: number;
    zoom: number;
    pitch?: number;
    bearing?: number;
    transitionDuration?: number;
    transitionInterpolator?: FlyToInterpolator;
  }>(() => ({
    longitude: dataset.centerLon,
    latitude: dataset.centerLat,
    zoom: layerMode === "heatmap" ? 1.15 : 1.05,
    pitch: layerMode === "heatmap" ? 32 : 0,
    bearing: 0,
  }));

  const [tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    name: string;
    code: string;
    count: number;
    pct: number;
  } | null>(null);

  // Sync flat-map vs 3D globe camera defaults when switching layer modes
  useEffect(() => {
    setViewState((prev) => ({
      ...prev,
      longitude: focusLon ?? dataset.centerLon,
      latitude: focusLat ?? (layerMode === "heatmap" ? 20 : dataset.centerLat),
      zoom: layerMode === "heatmap" ? 1.1 : 1.05,
      pitch: layerMode === "heatmap" ? 34 : 0,
      bearing: 0,
      transitionDuration: 450,
      transitionInterpolator: new FlyToInterpolator({ speed: 1.4 }),
    }));
  }, [layerMode]);

  // Smooth fly-to when user hovers/selects a specific region bar
  useEffect(() => {
    if (focusLon == null || focusLat == null) return;
    setViewState((prev) => ({
      ...prev,
      longitude: focusLon,
      latitude: Math.max(-45, Math.min(55, focusLat)),
      transitionDuration: 520,
      transitionInterpolator: new FlyToInterpolator({ speed: 1.3 }),
    }));
  }, [focusLon, focusLat]);

  // Auto-spin the 3D globe gently when enabled and not dragging
  useEffect(() => {
    if (!spinning || prefersReducedMotion || layerMode === "heatmap") return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!isInteractingRef.current) {
        setViewState((prev) => ({
          longitude: ((prev.longitude + dt * 9 + 180) % 360) - 180,
          latitude: prev.latitude,
          zoom: prev.zoom,
        }));
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [spinning, prefersReducedMotion, layerMode]);

  // Initialize Deck instance once inside containerRef
  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    try {
      const deck = new Deck<GlobeView | MapView>({
        parent,
        width: "100%",
        height: "100%",
        useDevicePixels: true,
        effects: [LIGHTING],
        controller: true,
        views:
          layerMode === "heatmap"
            ? new MapView({ id: "map", repeat: false })
            : new GlobeView({ id: "globe", resolution: 8 }),
        initialViewState: viewState,
        onViewStateChange: ({ viewState: next, interactionState }) => {
          isInteractingRef.current = Boolean(
            interactionState?.isDragging ||
              interactionState?.isPanning ||
              interactionState?.isRotating ||
              interactionState?.isZooming
          );
          setViewState(next as typeof viewState);
        },
        onError: () => {
          callbacksRef.current.onWebGlError?.();
        },
        layers: [],
      });
      deckRef.current = deck;
      return () => {
        deckRef.current = null;
        deck.finalize();
      };
    } catch {
      callbacksRef.current.onWebGlError?.();
      return undefined;
    }
  }, []);

  // Update views, viewState, and layers reactively
  useEffect(() => {
    const deck = deckRef.current;
    if (!deck) return;

    const oceanColor = hexToRgba(palette.globeOcean, 245);
    const landColor = hexToRgba(palette.globeLand, 240);
    const landStroke = hexToRgba(palette.globeLandStroke, 175);
    const gridColor = hexToRgba(palette.gridLine, 95);
    const arcSourceColor = hexToRgba(
      mode === "errors" ? palette.warning : palette.globeArc,
      215
    );
    const arcTargetColor = hexToRgba(
      mode === "errors" ? palette.danger : palette.success,
      235
    );
    const textColor = hexToRgba(palette.textPrimary, 235);

    const oceanLayer = new SolidPolygonLayer<Array<[number, number]>>({
      id: "devpulse-ocean",
      data: [WORLD_OCEAN_RING],
      getPolygon: (d) => d,
      getFillColor: oceanColor,
      pickable: false,
    });

    const landmassLayer = new SolidPolygonLayer<Array<[number, number]>>({
      id: "devpulse-continents",
      data: LANDMASS_POLYGONS,
      getPolygon: (d) => d,
      getFillColor: landColor,
      getLineColor: landStroke,
      extruded: false,
      pickable: false,
    });

    const graticuleLayer = new PathLayer<{ path: Array<[number, number]> }>({
      id: "devpulse-graticule",
      data: GRATICULE_PATHS,
      getPath: (d) => d.path,
      getColor: gridColor,
      widthUnits: "pixels",
      getWidth: 1,
      pickable: false,
    });

    const handleHover = (info: PickingInfo<DeckGeoNode>) => {
      const obj = info.object;
      if (obj) {
        callbacksRef.current.onHoverCountry?.(obj.code);
        setTooltip({
          x: info.x,
          y: info.y,
          name: obj.name,
          code: obj.code,
          count: obj.count,
          pct: obj.pct,
        });
      } else {
        callbacksRef.current.onHoverCountry?.(null);
        setTooltip(null);
      }
    };

    const handleClick = (info: PickingInfo<DeckGeoNode>) => {
      const obj = info.object;
      if (!obj) return;
      callbacksRef.current.onSelectCountry?.(
        obj.isSelected ? null : obj.code
      );
    };

    const ringsLayer = new ScatterplotLayer<DeckGeoNode>({
      id: "devpulse-region-rings",
      data: dataset.nodes,
      getPosition: (d) => d.position,
      getRadius: (d) => d.radiusMeters * 1.45,
      radiusMinPixels: 5,
      radiusMaxPixels: 22,
      getFillColor: (d) => [d.color[0], d.color[1], d.color[2], 70],
      getLineColor: (d) => d.color,
      stroked: true,
      lineWidthMinPixels: 1.5,
      pickable: true,
      onHover: handleHover,
      onClick: handleClick,
    });

    const columnsLayer = new ColumnLayer<DeckGeoNode>({
      id: "devpulse-region-pillars",
      data: dataset.nodes,
      diskResolution: 12,
      radius: 135_000,
      extruded: true,
      elevationScale: 1,
      getPosition: (d) => d.position,
      getElevation: (d) => d.elevationMeters,
      getFillColor: (d) => d.color,
      pickable: true,
      onHover: handleHover,
      onClick: handleClick,
    });

    const arcsLayer = new ArcLayer<DeckGeoArc>({
      id: "devpulse-region-arcs",
      data: dataset.arcs,
      greatCircle: true,
      getSourcePosition: (d) => d.source,
      getTargetPosition: (d) => d.target,
      getSourceColor: arcSourceColor,
      getTargetColor: arcTargetColor,
      getWidth: (d) => (layerMode === "arcs" ? d.width * 1.4 : d.width),
      widthUnits: "pixels",
      getHeight: 0.45,
      pickable: false,
    });

    const labelsLayer = new TextLayer<DeckGeoNode>({
      id: "devpulse-region-labels",
      data: dataset.nodes.filter((n) => n.pct >= 10 || n.isSelected),
      getPosition: (d) => d.position,
      getText: (d) => d.code,
      getColor: textColor,
      getSize: 11,
      sizeUnits: "pixels",
      getPixelOffset: [0, -14],
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontWeight: 700,
      pickable: false,
    });

    const densityHeatLayer = new HeatmapLayer<{
      position: [number, number];
      weight: number;
    }>({
      id: "devpulse-heatmap",
      data: dataset.densitySamples,
      getPosition: (d) => d.position,
      getWeight: (d) => d.weight,
      radiusPixels: 52,
      intensity: 1.4,
      threshold: 0.04,
      colorRange:
        mode === "errors"
          ? [
              [251, 191, 36, 90],
              [245, 158, 11, 150],
              [249, 115, 22, 195],
              [239, 68, 68, 225],
              [244, 63, 94, 255],
            ]
          : [
              [16, 185, 129, 90],
              [6, 182, 212, 150],
              [56, 189, 248, 195],
              [99, 102, 241, 225],
              [168, 85, 247, 255],
            ],
    });

    const hexLayer = new HexagonLayer<{
      position: [number, number];
      weight: number;
    }>({
      id: "devpulse-hex-density",
      data: dataset.densitySamples,
      getPosition: (d) => d.position,
      getElevationWeight: (d) => d.weight,
      getColorWeight: (d) => d.weight,
      elevationScale: 8000,
      radius: 260_000,
      extruded: true,
      coverage: 0.88,
      pickable: false,
    });

    const layers =
      layerMode === "heatmap"
        ? [oceanLayer, landmassLayer, graticuleLayer, densityHeatLayer, hexLayer, ringsLayer]
        : layerMode === "arcs"
          ? [oceanLayer, landmassLayer, graticuleLayer, arcsLayer, ringsLayer, labelsLayer]
          : [oceanLayer, landmassLayer, graticuleLayer, arcsLayer, ringsLayer, columnsLayer, labelsLayer];

    try {
      deck.setProps({
        views:
          layerMode === "heatmap"
            ? new MapView({ id: "map", repeat: false })
            : new GlobeView({ id: "globe", resolution: 8 }),
        viewState,
        layers,
      });
    } catch {
      callbacksRef.current.onWebGlError?.();
    }
  }, [dataset, layerMode, mode, palette, viewState]);

  return (
    <div className="relative w-full h-[280px] rounded-xl overflow-hidden bg-zinc-950 border border-zinc-800/90">
      <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      {tooltip && (
        <div
          style={{
            left: Math.min(tooltip.x + 12, 220),
            top: Math.max(8, tooltip.y - 10),
          }}
          className="pointer-events-none absolute z-20 px-2.5 py-1.5 rounded-lg bg-zinc-950/95 border border-zinc-700/80 shadow-xl text-[11px] font-mono text-white whitespace-nowrap"
        >
          <span className="font-bold">{tooltip.name}</span>{" "}
          <span className="text-zinc-400">({tooltip.code})</span>:{" "}
          <span className={mode === "errors" ? "text-amber-300" : "text-cyan-300"}>
            {tooltip.count.toLocaleString()} ({tooltip.pct}%)
          </span>
        </div>
      )}
    </div>
  );
}
