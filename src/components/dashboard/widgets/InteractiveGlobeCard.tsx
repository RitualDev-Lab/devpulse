"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Globe, Pause, Play, RotateCcw, Layers } from "lucide-react";
import { VizCanvasFrame } from "@/components/charts/VizCanvasFrame";
import { createLazyVizComponent } from "@/components/charts/dynamic-viz";
import type { DeckGlobeLayerMode } from "@/components/charts/DeckGlGlobeCanvas";
import { shouldAutoRotate } from "@/lib/charts/viz-runtime";
import {
  COUNTRY_GEO_COORDS,
  LANDMASS_POLYGONS,
  type GlobeRegionPoint,
} from "@/lib/charts/deck-geo";

export type { GlobeRegionPoint, CountryGeoCoord } from "@/lib/charts/deck-geo";
export { COUNTRY_GEO_COORDS } from "@/lib/charts/deck-geo";

const LazyDeckGlGlobeCanvas = createLazyVizComponent(
  () => import("@/components/charts/DeckGlGlobeCanvas")
);

const DEG = Math.PI / 180;
const GLOBE_CX = 130;
const GLOBE_CY = 130;
const GLOBE_R = 104;

interface ProjectedPoint {
  x: number;
  y: number;
  z: number;
}

function projectOrtho(
  latDeg: number,
  lonDeg: number,
  centerLonDeg: number,
  tiltLatDeg: number
): ProjectedPoint {
  const lat = latDeg * DEG;
  const dLon = (lonDeg - centerLonDeg) * DEG;
  const tilt = tiltLatDeg * DEG;

  const cosLat = Math.cos(lat);
  const sinLat = Math.sin(lat);
  const cosDLon = Math.cos(dLon);
  const sinDLon = Math.sin(dLon);
  const cosTilt = Math.cos(tilt);
  const sinTilt = Math.sin(tilt);

  const x3 = cosLat * sinDLon;
  const y3 = sinLat * cosTilt - cosLat * cosDLon * sinTilt;
  const z3 = sinLat * sinTilt + cosLat * cosDLon * cosTilt;

  return {
    x: GLOBE_CX + GLOBE_R * x3,
    y: GLOBE_CY - GLOBE_R * y3,
    z: z3,
  };
}

function projectRingOnHorizon(
  ring: Array<[number, number]>,
  centerLonDeg: number,
  tiltLatDeg: number
): string {
  const pts = ring.map(([lon, lat]) => {
    const p = projectOrtho(lat, lon, centerLonDeg, tiltLatDeg);
    if (p.z >= 0) return p;
    const dx = p.x - GLOBE_CX;
    const dy = p.y - GLOBE_CY;
    const len = Math.hypot(dx, dy) || 1;
    return {
      x: GLOBE_CX + (dx / len) * (GLOBE_R - 0.5),
      y: GLOBE_CY + (dy / len) * (GLOBE_R - 0.5),
      z: p.z,
    };
  });
  if (pts.every((p) => p.z <= -0.15)) return "";
  return (
    pts
      .map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ") + " Z"
  );
}

/**
 * Lightweight 2D orthographic SVG globe used automatically whenever WebGL2 is
 * unavailable, blocked by context budget, or encounters a WebGL error.
 */
function SvgGlobeFallback({
  points,
  mode,
  selectedCountry,
  onSelectCountry,
  spinning,
  prefersReducedMotion,
  rotLon,
  setRotLon,
  hoveredCode,
  setHoveredCode,
}: {
  points: GlobeRegionPoint[];
  mode: "traffic" | "errors";
  selectedCountry?: string | null;
  onSelectCountry?: (code: string | null) => void;
  spinning: boolean;
  prefersReducedMotion: boolean;
  rotLon: number;
  setRotLon: React.Dispatch<React.SetStateAction<number>>;
  hoveredCode: string | null;
  setHoveredCode: (code: string | null) => void;
}) {
  const [tiltLat, setTiltLat] = useState<number>(18);
  const dragRef = useRef<{ x: number; y: number; lon: number; tilt: number } | null>(null);

  useEffect(() => {
    if (!shouldAutoRotate(spinning, prefersReducedMotion)) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!dragRef.current) {
        setRotLon((prev) => ((prev + dt * 11 + 180) % 360) - 180);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [spinning, prefersReducedMotion, setRotLon]);

  const totalCount = useMemo(
    () => Math.max(1, points.reduce((sum, p) => sum + p.count, 0)),
    [points]
  );

  const graticulePaths = useMemo(() => {
    const paths: string[] = [];
    for (const lat of [-45, -15, 15, 45]) {
      const segs: string[] = [];
      let penDown = false;
      for (let lon = -180; lon <= 180; lon += 10) {
        const p = projectOrtho(lat, lon, rotLon, tiltLat);
        if (p.z > 0) {
          segs.push(`${penDown ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
          penDown = true;
        } else {
          penDown = false;
        }
      }
      if (segs.length > 1) paths.push(segs.join(" "));
    }
    for (let lon = -150; lon <= 180; lon += 30) {
      const segs: string[] = [];
      let penDown = false;
      for (let lat = -75; lat <= 75; lat += 10) {
        const p = projectOrtho(lat, lon, rotLon, tiltLat);
        if (p.z > 0) {
          segs.push(`${penDown ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
          penDown = true;
        } else {
          penDown = false;
        }
      }
      if (segs.length > 1) paths.push(segs.join(" "));
    }
    return paths;
  }, [rotLon, tiltLat]);

  const landPaths = useMemo(
    () =>
      LANDMASS_POLYGONS.map((ring) => projectRingOnHorizon(ring, rotLon, tiltLat)).filter(Boolean),
    [rotLon, tiltLat]
  );

  const projectedMarkers = useMemo(() => {
    return points
      .map((item) => {
        const code = item.code.toUpperCase();
        const geo = COUNTRY_GEO_COORDS[code] || { name: code, lat: 20, lon: 0 };
        const pos = projectOrtho(geo.lat, geo.lon, rotLon, tiltLat);
        return {
          ...item,
          code,
          name: geo.name,
          pos,
          pct: Math.round((item.count / totalCount) * 100),
        };
      })
      .sort((a, b) => b.count - a.count);
  }, [points, rotLon, tiltLat, totalCount]);

  const hubMarker = projectedMarkers[0];
  const connectionArcs = useMemo(() => {
    if (!hubMarker || hubMarker.pos.z <= 0) return [];
    return projectedMarkers.slice(1, 7).flatMap((m) => {
      if (m.pos.z <= 0.05) return [];
      const mx = (hubMarker.pos.x + m.pos.x) / 2;
      const my = (hubMarker.pos.y + m.pos.y) / 2;
      const dist = Math.hypot(hubMarker.pos.x - m.pos.x, hubMarker.pos.y - m.pos.y);
      const lift = Math.min(34, dist * 0.28);
      const vx = mx - GLOBE_CX;
      const vy = my - GLOBE_CY;
      const vLen = Math.hypot(vx, vy) || 1;
      const cx = mx + (vx / vLen) * lift;
      const cy = my + (vy / vLen) * lift;
      return [
        {
          code: m.code,
          d: `M${hubMarker.pos.x.toFixed(1)},${hubMarker.pos.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${m.pos.x.toFixed(1)},${m.pos.y.toFixed(1)}`,
        },
      ];
    });
  }, [hubMarker, projectedMarkers]);

  const accentHex = mode === "errors" ? "#f43f5e" : "#22d3ee";
  const secondaryHex = mode === "errors" ? "#f59e0b" : "#10b981";
  const activeHover = projectedMarkers.find((m) => m.code === hoveredCode) || projectedMarkers[0];

  return (
    <div className="relative rounded-xl bg-zinc-950/90 border border-zinc-800/90 p-3 flex flex-col items-center justify-center overflow-hidden">
      <svg
        viewBox="0 0 260 260"
        className="w-full max-w-[260px] h-auto select-none cursor-grab active:cursor-grabbing touch-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, y: e.clientY, lon: rotLon, tilt: tiltLat };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const dx = e.clientX - dragRef.current.x;
          const dy = e.clientY - dragRef.current.y;
          setRotLon((((dragRef.current.lon - dx * 0.55) + 180) % 360) - 180);
          setTiltLat(Math.max(-55, Math.min(55, dragRef.current.tilt + dy * 0.35)));
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
      >
        <defs>
          <radialGradient id={`globe-sphere-${mode}`} cx="38%" cy="32%" r="70%">
            <stop offset="0%" stopColor={mode === "errors" ? "#1f1520" : "#0e2230"} />
            <stop offset="62%" stopColor="#090d16" />
            <stop offset="100%" stopColor="#040508" />
          </radialGradient>
          <radialGradient id={`globe-halo-${mode}`} cx="50%" cy="50%" r="50%">
            <stop offset="82%" stopColor={accentHex} stopOpacity="0" />
            <stop offset="96%" stopColor={accentHex} stopOpacity="0.16" />
            <stop offset="100%" stopColor={accentHex} stopOpacity="0" />
          </radialGradient>
          <clipPath id={`globe-clip-${mode}`}>
            <circle cx={GLOBE_CX} cy={GLOBE_CY} r={GLOBE_R} />
          </clipPath>
        </defs>

        <circle cx={GLOBE_CX} cy={GLOBE_CY} r={GLOBE_R + 14} fill={`url(#globe-halo-${mode})`} />
        <circle
          cx={GLOBE_CX}
          cy={GLOBE_CY}
          r={GLOBE_R}
          fill={`url(#globe-sphere-${mode})`}
          stroke={mode === "errors" ? "#3f2230" : "#1e3a4c"}
          strokeWidth="1.2"
        />

        <g clipPath={`url(#globe-clip-${mode})`}>
          {graticulePaths.map((d, idx) => (
            <path
              key={`g-${idx}`}
              d={d}
              fill="none"
              stroke="#27272a"
              strokeWidth="0.65"
              strokeDasharray="2 2"
            />
          ))}
          {landPaths.map((d, idx) => (
            <path
              key={`land-${idx}`}
              d={d}
              fill={mode === "errors" ? "#1e1b24" : "#13222e"}
              stroke={mode === "errors" ? "#3f3244" : "#224459"}
              strokeWidth="0.7"
            />
          ))}
          {connectionArcs.map((arc) => (
            <path
              key={`arc-${arc.code}`}
              d={arc.d}
              fill="none"
              stroke={accentHex}
              strokeOpacity="0.45"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
          ))}
          {projectedMarkers.map((m) => {
            if (m.pos.z <= 0) return null;
            const isSelected = selectedCountry?.toUpperCase() === m.code;
            const isHot = m.pct >= 30 || isSelected;
            const radius = Math.max(3.2, Math.min(8.5, 3 + (m.count / totalCount) * 8));
            const fill = isSelected ? "#38bdf8" : isHot ? accentHex : secondaryHex;
            return (
              <g
                key={m.code}
                className={onSelectCountry ? "cursor-pointer" : undefined}
                onMouseEnter={() => setHoveredCode(m.code)}
                onClick={() => onSelectCountry?.(isSelected ? null : m.code)}
              >
                <circle cx={m.pos.x} cy={m.pos.y} r={radius * 2.1} fill={fill} opacity={0.18} />
                <circle
                  cx={m.pos.x}
                  cy={m.pos.y}
                  r={radius}
                  fill={fill}
                  stroke="#09090b"
                  strokeWidth="1"
                >
                  <title>{`${m.name} (${m.code}): ${m.count.toLocaleString()} (${m.pct}%)`}</title>
                </circle>
                {(m.pct >= 12 || isSelected || m.code === hoveredCode) && (
                  <text
                    x={m.pos.x}
                    y={m.pos.y - radius - 3}
                    textAnchor="middle"
                    fontSize="7.5"
                    fontWeight="700"
                    fontFamily="monospace"
                    fill="#e4e4e7"
                  >
                    {m.code}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      <div className="w-full mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400 px-1">
        <span>Drag to rotate globe (2D SVG)</span>
        {activeHover ? (
          <span className="font-mono text-zinc-200">
            {activeHover.name}: {activeHover.count.toLocaleString()} ({activeHover.pct}%)
          </span>
        ) : (
          <span>No active pins</span>
        )}
      </div>
    </div>
  );
}

export function InteractiveGlobeCard({
  title,
  subtitle,
  points,
  mode = "traffic",
  selectedCountry,
  onSelectCountry,
  vizModeOverride,
  emptyMessage = "Send traffic or telemetry events to illuminate live geographic regions.",
}: {
  title: string;
  subtitle: string;
  points: GlobeRegionPoint[];
  mode?: "traffic" | "errors";
  selectedCountry?: string | null;
  onSelectCountry?: (code: string | null) => void;
  vizModeOverride?: "rich" | "minimal";
  emptyMessage?: string;
}) {
  const initialCoord = useMemo(() => {
    const first = points[0]?.code?.toUpperCase();
    return first && COUNTRY_GEO_COORDS[first]
      ? COUNTRY_GEO_COORDS[first]
      : { name: "Global", lat: 18, lon: 20 };
  }, [points]);

  const [rotLon, setRotLon] = useState<number>(initialCoord.lon);
  const [focusCoord, setFocusCoord] = useState<{ lon: number; lat: number } | null>(null);
  const [spinning, setSpinning] = useState<boolean>(false);
  const [layerMode, setLayerMode] = useState<DeckGlobeLayerMode>("pillars");
  const [hoveredCode, setHoveredCode] = useState<string | null>(null);
  const [deckErrored, setDeckErrored] = useState(false);

  const totalCount = useMemo(
    () => Math.max(1, points.reduce((sum, p) => sum + p.count, 0)),
    [points]
  );

  const sortedRegions = useMemo(() => {
    return points
      .map((item) => {
        const code = item.code.toUpperCase();
        const geo = COUNTRY_GEO_COORDS[code] || { name: code, lat: 20, lon: 0 };
        return {
          ...item,
          code,
          name: geo.name,
          lat: geo.lat,
          lon: geo.lon,
          pct: Math.round((item.count / totalCount) * 100),
        };
      })
      .sort((a, b) => b.count - a.count);
  }, [points, totalCount]);

  const renderBody = (useGpuDeck: boolean, palette: import("@/lib/charts/viz-runtime").DevPulseVizPalette, prefersReducedMotion: boolean) => (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Globe
              className={`w-4 h-4 ${
                mode === "errors" ? "text-rose-400" : "text-cyan-400"
              }`}
            />
            <span>{title}</span>
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {useGpuDeck && (
            <div
              className="inline-flex items-center rounded-lg bg-zinc-950 border border-zinc-800 p-0.5 text-[10px]"
              role="group"
              aria-label="deck.gl layer mode"
            >
              {(
                [
                  { id: "pillars", label: "3D Pillars" },
                  { id: "arcs", label: "Arcs" },
                  { id: "heatmap", label: "Hex Density" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setLayerMode(m.id)}
                  className={`px-2 py-0.5 rounded-md font-semibold transition ${
                    layerMode === m.id
                      ? "bg-indigo-600 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setSpinning((s) => !s)}
            disabled={prefersReducedMotion}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 transition disabled:cursor-not-allowed disabled:opacity-50"
            title={prefersReducedMotion ? "Rotation is disabled by your reduced-motion preference" : spinning ? "Pause rotation" : "Resume rotation"}
          >
            {spinning && !prefersReducedMotion ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{prefersReducedMotion ? "Motion reduced" : spinning ? "Pause" : "Spin"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setRotLon(initialCoord.lon);
              setFocusCoord({ lon: initialCoord.lon, lat: initialCoord.lat });
            }}
            className="p-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white transition"
            title="Reset globe camera"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
          <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2.5 py-1 rounded-full bg-zinc-950 border border-zinc-800 text-zinc-300">
            <Layers className="w-3 h-3 text-cyan-400" />
            <span>
              {useGpuDeck
                ? layerMode === "heatmap"
                  ? "deck.gl WebGL2"
                  : "Atmospheric 3D"
                : "2D Vector"}
            </span>
          </span>
        </div>
      </div>

      <div className={useGpuDeck ? "relative" : "grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"}>
        <div className={useGpuDeck ? "w-full" : "lg:col-span-6"}>
          {useGpuDeck ? (
            <LazyDeckGlGlobeCanvas
              points={points}
              mode={mode}
              layerMode={layerMode}
              palette={palette}
              selectedCountry={selectedCountry}
              focusLon={focusCoord?.lon ?? null}
              focusLat={focusCoord?.lat ?? null}
              spinning={spinning}
              prefersReducedMotion={prefersReducedMotion}
              onSelectCountry={onSelectCountry}
              onHoverCountry={setHoveredCode}
              onWebGlError={() => setDeckErrored(true)}
            />
          ) : (
            <SvgGlobeFallback
              points={points}
              mode={mode}
              selectedCountry={selectedCountry}
              onSelectCountry={onSelectCountry}
              spinning={spinning}
              prefersReducedMotion={prefersReducedMotion}
              rotLon={rotLon}
              setRotLon={setRotLon}
              hoveredCode={hoveredCode}
              setHoveredCode={setHoveredCode}
            />
          )}
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-label="Geographic telemetry regions"
          className={
            useGpuDeck
              ? "mt-3 lg:mt-0 lg:absolute lg:z-30 lg:right-3 lg:top-3 lg:bottom-3 lg:w-[244px] rounded-2xl bg-zinc-950/75 backdrop-blur-md border border-zinc-800/80 p-2 shadow-2xl space-y-1.5 overflow-y-auto max-h-72 lg:max-h-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400"
              : "lg:col-span-6 space-y-2 max-h-72 overflow-y-auto pr-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400"
          }
        >
          {sortedRegions.length === 0 ? (
            <div className="text-xs text-zinc-400 p-4 rounded-xl bg-zinc-950/80 border border-zinc-800">
              {emptyMessage}
            </div>
          ) : (
            sortedRegions.slice(0, 8).map((item) => {
              const active = selectedCountry?.toUpperCase() === item.code;
              const hovered = hoveredCode === item.code;
              return (
                <button
                  key={item.code}
                  type="button"
                  onMouseEnter={() => {
                    setHoveredCode(item.code);
                    setRotLon(item.lon);
                    setFocusCoord({ lon: item.lon, lat: item.lat });
                  }}
                  onClick={() => onSelectCountry?.(active ? null : item.code)}
                  className={`w-full text-left p-2.5 rounded-xl border space-y-1.5 text-xs transition ${
                    active
                      ? "bg-cyan-950/55 border-cyan-500/60 ring-1 ring-cyan-500/40"
                      : hovered
                        ? "bg-zinc-900/90 border-zinc-700"
                        : "bg-zinc-950/65 border-zinc-800/90 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white truncate">
                      {item.name}{" "}
                      <span className="font-mono text-[10px] text-zinc-400">
                        ({item.code})
                      </span>
                    </span>
                    <span
                      className={`font-mono text-[11px] shrink-0 ${
                        mode === "errors" ? "text-amber-300" : "text-cyan-300"
                      }`}
                    >
                      {item.count.toLocaleString()} ({item.pct}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                    <div
                      style={{ width: `${Math.max(4, item.pct)}%` }}
                      className={
                        mode === "errors"
                          ? "h-full bg-gradient-to-r from-amber-500 to-rose-500"
                          : "h-full bg-gradient-to-r from-cyan-500 to-emerald-400"
                      }
                    />
                  </div>
                  {item.subtitle && (
                    <div className="text-[10px] text-zinc-400 truncate font-mono">
                      {item.subtitle}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );

  return (
    <VizCanvasFrame
      engine="deckgl"
      requiresWebGl2={!deckErrored}
      vizModeOverride={vizModeOverride}
      minHeight={290}
      className="h-full"
      fallback={(vizCtx) => renderBody(false, vizCtx.palette, vizCtx.capabilities.prefersReducedMotion)}
    >
      {(vizCtx) => renderBody(vizCtx.webglActive && !deckErrored, vizCtx.palette, vizCtx.capabilities.prefersReducedMotion)}
    </VizCanvasFrame>
  );
}
