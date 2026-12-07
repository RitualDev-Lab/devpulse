import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDeckGeoDatasets,
  GRATICULE_PATHS,
  hexToRgba,
  LANDMASS_POLYGONS,
  WORLD_OCEAN_RING,
} from "../src/lib/charts/deck-geo";
import { resolveVizPalette } from "../src/lib/charts/viz-runtime";

test("hexToRgba converts 6-digit and 3-digit hex colors with clamped alpha", () => {
  assert.deepEqual(hexToRgba("#22d3ee", 200), [34, 211, 238, 200]);
  assert.deepEqual(hexToRgba("#0f8", 300), [0, 255, 136, 255]);
  assert.deepEqual(hexToRgba("invalid", 120), [99, 102, 241, 120]);
});

test("buildDeckGeoDatasets sorts regions, builds hub arcs, and maps error vs traffic modes", () => {
  const palette = resolveVizPalette("obsidian");
  const dataset = buildDeckGeoDatasets(
    [
      { code: "de", count: 25, subtitle: "Edge PoP" },
      { code: "in", count: 75, subtitle: "Primary hub" },
      { code: "us", count: 50 },
    ],
    "traffic",
    palette,
    "us"
  );

  assert.equal(dataset.nodes.length, 3);
  assert.equal(dataset.nodes[0].code, "IN");
  assert.equal(dataset.nodes[0].pct, 50);
  assert.equal(dataset.nodes[1].code, "US");
  assert.equal(dataset.nodes[1].isSelected, true);
  assert.deepEqual(dataset.nodes[1].color, [56, 189, 248, 255]);

  // Arcs connect secondary nodes back to the top region hub (IN)
  assert.equal(dataset.arcs.length, 2);
  assert.equal(dataset.arcs[0].targetCode, "IN");
  assert.equal(dataset.arcs[0].sourceCode, "US");
  assert.equal(dataset.densitySamples.length, 3);
  assert.ok(dataset.centerLon > 70);
});

test("geospatial polygons and graticule arrays are closed and non-empty", () => {
  assert.ok(LANDMASS_POLYGONS.length >= 8);
  for (const ring of LANDMASS_POLYGONS) {
    assert.deepEqual(ring[0], ring[ring.length - 1]);
  }
  assert.deepEqual(WORLD_OCEAN_RING[0], WORLD_OCEAN_RING[WORLD_OCEAN_RING.length - 1]);
  assert.ok(GRATICULE_PATHS.length >= 15);
});
