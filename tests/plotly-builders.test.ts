import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAnomalySurface3DFigure,
  buildLatencySurface3DFigure,
  buildWebVitals3DFigure,
} from "../src/lib/charts/plotly-builders";
import { resolveVizPalette } from "../src/lib/charts/viz-runtime";

const palette = resolveVizPalette("obsidian");

test("buildWebVitals3DFigure emits 3D Good Zone wireframe and scatter3d cohorts, or hasData=false when empty", () => {
  const empty = buildWebVitals3DFigure([], "route", palette);
  assert.equal(empty.hasData, false);
  assert.equal(empty.data.length, 0);

  const fig = buildWebVitals3DFigure(
    [
      { key: "/pricing", count: 40, lcpP75: 1900, inpP75: 120, clsP75: 0.04, ttfbP75: 220 },
      { key: "/checkout", count: 25, lcpP75: 4300, inpP75: 380, clsP75: 0.28, ttfbP75: 650 },
    ],
    "route",
    palette
  );

  assert.equal(fig.hasData, true);
  assert.equal(fig.data.length, 2);
  assert.equal(fig.data[0].type, "scatter3d");
  assert.equal(fig.data[1].type, "scatter3d");
});

test("buildLatencySurface3DFigure builds surface quantiles and P95 scatter3d markers across regions", () => {
  const empty = buildLatencySurface3DFigure([], palette);
  assert.equal(empty.hasData, false);

  const fig = buildLatencySurface3DFigure(
    [
      { label: "iad", latencyMs: 42 },
      { label: "iad", latencyMs: 85 },
      { label: "iad", latencyMs: 140 },
      { label: "bom", latencyMs: 110 },
      { label: "bom", latencyMs: 245 },
    ],
    palette
  );

  assert.equal(fig.hasData, true);
  assert.equal(fig.data[0].type, "surface");
  assert.equal(fig.data[1].type, "scatter3d");
  assert.equal((fig.data[0] as { z: number[][] }).z.length, 2);
});

test("buildAnomalySurface3DFigure builds surface and critical/warning spikes only when anomalies exist", () => {
  const empty = buildAnomalySurface3DFigure([], palette);
  assert.equal(empty.hasData, false);

  const fig = buildAnomalySurface3DFigure(
    [
      {
        key: "errors:checkout",
        kind: "errors",
        label: "Checkout Crashes",
        direction: "increase",
        currentDate: "2026-12-06",
        currentValue: 48,
        baselineMean: 5,
        baselineStdDev: 2.5,
        zScore: 4.8,
        severity: "critical",
      },
    ],
    palette
  );

  assert.equal(fig.hasData, true);
  assert.equal(fig.data[0].type, "surface");
  assert.equal(fig.data[1].type, "scatter3d");
});
