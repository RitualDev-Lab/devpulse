import type { Config, Data, Layout } from "plotly.js";
import type { DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import type { WebVitalBreakdownRow } from "@/lib/analytics/rum-vitals";
import type { AnomalySignal } from "@/lib/intelligence/anomalies";

export interface PlotlyFigureSpec {
  data: Data[];
  layout: Partial<Layout>;
  config: Partial<Config>;
  hasData: boolean;
}

function baseSceneAxis(title: string, palette: DevPulseVizPalette) {
  return {
    title: { text: title, font: { size: 11, color: palette.textMuted } },
    gridcolor: palette.gridLine,
    zerolinecolor: palette.axisLine,
    showbackground: true,
    backgroundcolor: palette.surface,
    tickfont: { size: 10, color: palette.textMuted },
  };
}

function base3DLayout(
  palette: DevPulseVizPalette,
  xTitle: string,
  yTitle: string,
  zTitle: string,
  eye: { x: number; y: number; z: number }
): Partial<Layout> {
  return {
    paper_bgcolor: "rgba(0,0,0,0)",
    plot_bgcolor: "rgba(0,0,0,0)",
    margin: { l: 0, r: 0, t: 8, b: 0 },
    autosize: true,
    showlegend: true,
    legend: {
      orientation: "h",
      x: 0.02,
      y: 0.99,
      font: { size: 10, color: palette.textMuted },
      bgcolor: "rgba(0,0,0,0)",
    },
    font: {
      family: "ui-monospace, SFMono-Regular, Menlo, monospace",
      color: palette.textPrimary,
      size: 11,
    },
    scene: {
      bgcolor: palette.bg,
      xaxis: baseSceneAxis(xTitle, palette),
      yaxis: baseSceneAxis(yTitle, palette),
      zaxis: baseSceneAxis(zTitle, palette),
      camera: { eye },
    },
  };
}

const DEFAULT_PLOTLY_CONFIG: Partial<Config> = {
  responsive: true,
  displaylogo: false,
  modeBarButtonsToRemove: ["lasso2d", "select2d", "sendDataToCloud"],
};

/**
 * Core Web Vitals 3D Scatter Cluster (`LCP × INP × CLS`) plus a translucent
 * Google "Good" threshold reference box (`LCP <= 2500ms, INP <= 200ms, CLS <= 0.1`).
 */
export function buildWebVitals3DFigure(
  rows: WebVitalBreakdownRow[],
  groupLabel: string,
  palette: DevPulseVizPalette
): PlotlyFigureSpec {
  const validRows = rows.filter(
    (r) => r.lcpP75 !== null || r.inpP75 !== null || r.clsP75 !== null
  );

  if (validRows.length === 0) {
    return {
      data: [],
      layout: base3DLayout(palette, "LCP (ms)", "INP (ms)", "CLS", { x: 1.5, y: 1.4, z: 1.2 }),
      config: DEFAULT_PLOTLY_CONFIG,
      hasData: false,
    };
  }

  const maxCount = Math.max(1, ...validRows.map((r) => r.count));
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const sizes: number[] = [];
  const colors: string[] = [];
  const texts: string[] = [];

  for (const r of validRows) {
    const lcp = r.lcpP75 ?? 0;
    const inp = r.inpP75 ?? 0;
    const cls = r.clsP75 ?? 0;
    const isPoor = lcp > 4000 || inp > 500 || cls > 0.25;
    const isWarn = !isPoor && (lcp > 2500 || inp > 200 || cls > 0.1);

    xs.push(lcp);
    ys.push(inp);
    zs.push(cls);
    sizes.push(Math.round(8 + (r.count / maxCount) * 14));
    colors.push(isPoor ? palette.danger : isWarn ? palette.warning : palette.success);
    texts.push(
      `${groupLabel}: ${r.key}<br>Samples: ${r.count}<br>LCP p75: ${lcp}ms<br>INP p75: ${inp}ms<br>CLS p75: ${cls}`
    );
  }

  // Crisp 3D wireframe cage marking Google "Good" Zone (`0..2500ms x 0..200ms x 0..0.1`)
  const goodBox: Data = {
    type: "scatter3d",
    mode: "lines",
    name: "Google Good Zone",
    x: [0, 2500, 2500, 0, 0, null, 0, 2500, 2500, 0, 0, null, 2500, 2500, null, 2500, 2500, null, 0, 0] as (number | null)[],
    y: [0, 0, 200, 200, 0, null, 0, 0, 200, 200, 0, null, 0, 0, null, 200, 200, null, 200, 200] as (number | null)[],
    z: [0, 0, 0, 0, 0, null, 0.1, 0.1, 0.1, 0.1, 0.1, null, 0, 0.1, null, 0, 0.1, null, 0, 0.1] as (number | null)[],
    opacity: 0.72,
    line: { color: palette.success, width: 3 },
    hoverinfo: "skip",
  };

  const clusterTrace: Data = {
    type: "scatter3d",
    mode: "markers",
    name: `Cohorts (${validRows.length})`,
    x: xs,
    y: ys,
    z: zs,
    text: texts,
    hoverinfo: "text",
    marker: {
      size: sizes,
      color: colors,
      opacity: 0.92,
      line: { color: palette.bg, width: 1 },
    },
  };

  return {
    data: [goodBox, clusterTrace],
    layout: base3DLayout(palette, "LCP p75 (ms)", "INP p75 (ms)", "CLS p75", {
      x: 1.55,
      y: 1.45,
      z: 1.15,
    }),
    config: DEFAULT_PLOTLY_CONFIG,
    hasData: true,
  };
}

export interface LatencyProbeSample {
  label: string;
  latencyMs: number;
}

function quantileSorted(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return sorted[idx];
}

/**
 * Builds a 3D Quantile Latency Surface (`Region/Endpoint × Percentile [p10..p99] × Latency ms`)
 * paired with scatter3d P95 highlights.
 */
export function buildLatencySurface3DFigure(
  samples: LatencyProbeSample[],
  palette: DevPulseVizPalette
): PlotlyFigureSpec {
  const buckets = new Map<string, number[]>();
  for (const s of samples) {
    if (!Number.isFinite(s.latencyMs) || s.latencyMs < 0) continue;
    const key = s.label || "Edge";
    const list = buckets.get(key) || [];
    list.push(Math.round(s.latencyMs));
    buckets.set(key, list);
  }

  const groups = Array.from(buckets.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 10);

  if (groups.length === 0) {
    return {
      data: [],
      layout: base3DLayout(palette, "Percentiles", "Endpoint / Region", "Latency (ms)", {
        x: 1.6,
        y: 1.5,
        z: 1.15,
      }),
      config: DEFAULT_PLOTLY_CONFIG,
      hasData: false,
    };
  }

  const percentiles = [10, 25, 50, 75, 90, 95, 99];
  const xLabels = percentiles.map((p) => `p${p}`);
  const yLabels = groups.map(([k]) => k);
  const zMatrix: number[][] = [];
  const p95Points: { x: string; y: string; z: number; text: string }[] = [];

  for (const [label, vals] of groups) {
    const sorted = [...vals].sort((a, b) => a - b);
    const row = percentiles.map((p) => quantileSorted(sorted, p));
    zMatrix.push(row);
    const p95 = row[5];
    p95Points.push({
      x: "p95",
      y: label,
      z: p95,
      text: `${label}<br>Samples: ${sorted.length}<br>p50: ${row[2]}ms<br>p95: ${p95}ms<br>p99: ${row[6]}ms`,
    });
  }

  // Plotly surface requires >=2 rows on Y to draw a 2D mesh cleanly; duplicate single group cleanly as baseline comparison.
  const surfaceY = yLabels.length === 1 ? [yLabels[0], `${yLabels[0]} (ref)`] : yLabels;
  const surfaceZ = zMatrix.length === 1 ? [zMatrix[0], zMatrix[0]] : zMatrix;

  const surfaceTrace: Data = {
    type: "surface",
    name: "Quantile Surface",
    x: xLabels,
    y: surfaceY,
    z: surfaceZ,
    opacity: 0.88,
    showscale: true,
    colorscale: [
      [0, palette.success],
      [0.45, palette.series[1]],
      [0.75, palette.warning],
      [1, palette.danger],
    ],
    colorbar: {
      title: { text: "ms", font: { size: 10, color: palette.textMuted } },
      thickness: 10,
      len: 0.72,
      tickfont: { size: 9, color: palette.textMuted },
    },
  };

  const p95Trace: Data = {
    type: "scatter3d",
    mode: "markers",
    name: "P95 Peaks",
    x: p95Points.map((p) => p.x),
    y: p95Points.map((p) => p.y),
    z: p95Points.map((p) => p.z),
    text: p95Points.map((p) => p.text),
    hoverinfo: "text",
    marker: {
      size: 6,
      color: palette.warning,
      line: { color: "#ffffff", width: 1 },
    },
  };

  return {
    data: [surfaceTrace, p95Trace],
    layout: base3DLayout(palette, "Quantile", "Region / Endpoint", "Latency (ms)", {
      x: 1.65,
      y: -1.45,
      z: 1.1,
    }),
    config: DEFAULT_PLOTLY_CONFIG,
    hasData: true,
  };
}

/**
 * Builds a 3D Sigma Deviation Surface & Critical Spike Markers for cross-signal anomalies.
 */
export function buildAnomalySurface3DFigure(
  anomalies: AnomalySignal[],
  palette: DevPulseVizPalette
): PlotlyFigureSpec {
  if (anomalies.length === 0) {
    return {
      data: [],
      layout: base3DLayout(palette, "Baseline Window", "Signal", "Deviation (σ)", {
        x: 1.5,
        y: 1.5,
        z: 1.15,
      }),
      config: DEFAULT_PLOTLY_CONFIG,
      hasData: false,
    };
  }

  const slices = ["T-3", "T-2", "T-1", "Current"];
  const labels = anomalies.map((a) => a.label.slice(0, 22));
  const zMatrix = anomalies.map((a) => {
    const absZ = Number(Math.abs(a.zScore).toFixed(2));
    return [0.4, 0.8, 1.1, absZ];
  });

  const surfaceY = labels.length === 1 ? [labels[0], `${labels[0]} (baseline)`] : labels;
  const surfaceZ = zMatrix.length === 1 ? [zMatrix[0], [0, 0, 0, 0]] : zMatrix;

  const surfaceTrace: Data = {
    type: "surface",
    name: "Sigma Horizon",
    x: slices,
    y: surfaceY,
    z: surfaceZ,
    opacity: 0.85,
    showscale: false,
    colorscale: [
      [0, palette.series[1]],
      [0.5, palette.warning],
      [1, palette.danger],
    ],
  };

  const spikesTrace: Data = {
    type: "scatter3d",
    mode: "markers",
    name: "Triggered Spikes",
    x: anomalies.map(() => "Current"),
    y: labels,
    z: anomalies.map((a) => Number(Math.abs(a.zScore).toFixed(2))),
    text: anomalies.map(
      (a) =>
        `${a.label}<br>Current: ${a.currentValue}<br>Baseline mean: ${a.baselineMean.toFixed(2)}<br>Z-Score: ${a.zScore.toFixed(1)}σ`
    ),
    hoverinfo: "text",
    marker: {
      size: 7,
      color: anomalies.map((a) =>
        a.severity === "critical" ? palette.danger : palette.warning
      ),
      line: { color: "#ffffff", width: 1 },
    },
  };

  return {
    data: [surfaceTrace, spikesTrace],
    layout: base3DLayout(palette, "Window", "Signal", "|Z-Score| (σ)", {
      x: 1.55,
      y: -1.45,
      z: 1.1,
    }),
    config: DEFAULT_PLOTLY_CONFIG,
    hasData: true,
  };
}
