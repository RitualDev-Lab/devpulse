import test from "node:test";
import assert from "node:assert/strict";
import {
  acquireWebGlSlot,
  detectWebGlCapabilities,
  getActiveWebGlSlotCount,
  releaseWebGlSlot,
  resetCachedCapabilitiesForTest,
  resetWebGlSlotsForTest,
  resolveVizPalette,
  shouldRenderWebGlLayer,
} from "../src/lib/charts/viz-runtime";
import { PRESET_THEMES } from "../src/lib/layout/css-scoper";

test("detectWebGlCapabilities fails closed safely in SSR / Node without window", () => {
  resetCachedCapabilitiesForTest();
  const caps = detectWebGlCapabilities();
  assert.deepEqual(caps, {
    checked: false,
    hasCanvas2d: false,
    hasWebGl: false,
    hasWebGl2: false,
    prefersReducedMotion: false,
  });
});

test("resolveVizPalette bridges every preset theme and respects custom hex accents", () => {
  for (const preset of PRESET_THEMES) {
    const palette = resolveVizPalette(preset.id);
    assert.equal(palette.themeId, preset.id);
    assert.equal(palette.isLight, Boolean(preset.isLight));
    assert.equal(palette.series.length, 6);
    assert.match(palette.accent, /^#[0-9a-fA-F]{6}$/);
  }

  // Legacy aliases map cleanly
  assert.equal(resolveVizPalette("cyber-neon").themeId, "cyberpunk");
  assert.equal(resolveVizPalette("dark").themeId, "obsidian");

  // Custom accent swatch overrides primary series color while keeping contrast safety
  const overridden = resolveVizPalette("obsidian", "#10b981");
  assert.equal(overridden.accent, "#10b981");
  assert.equal(overridden.series[0], "#10b981");

  // Malformed accent string falls back safely
  const fallback = resolveVizPalette("obsidian", "javascript:alert(1)");
  assert.equal(fallback.accent, "#6366f1");
});

test("WebGL context slot manager bounds active mounts and reuses released slots", () => {
  resetWebGlSlotsForTest();
  assert.equal(acquireWebGlSlot("a", 2), true);
  assert.equal(acquireWebGlSlot("a", 2), true); // idempotent for same id
  assert.equal(acquireWebGlSlot("b", 2), true);
  assert.equal(acquireWebGlSlot("c", 2), false); // blocked when cap reached
  assert.equal(getActiveWebGlSlotCount(), 2);

  releaseWebGlSlot("a");
  assert.equal(getActiveWebGlSlotCount(), 1);
  assert.equal(acquireWebGlSlot("c", 2), true);
  assert.equal(getActiveWebGlSlotCount(), 2);
  resetWebGlSlotsForTest();
});

test("shouldRenderWebGlLayer respects Lite 2D mode, WebGL2 availability, and slot budget", () => {
  assert.equal(
    shouldRenderWebGlLayer({
      requiresWebGl2: true,
      hasWebGl2: true,
      slotGranted: true,
      webglFailed: false,
      vizMode: "rich",
    }),
    true
  );
  assert.equal(
    shouldRenderWebGlLayer({
      requiresWebGl2: true,
      hasWebGl2: true,
      slotGranted: true,
      webglFailed: false,
      vizMode: "minimal",
    }),
    false
  );
  assert.equal(
    shouldRenderWebGlLayer({
      requiresWebGl2: true,
      hasWebGl2: false,
      slotGranted: true,
      webglFailed: false,
      vizMode: "rich",
    }),
    false
  );
  assert.equal(
    shouldRenderWebGlLayer({
      requiresWebGl2: true,
      hasWebGl2: true,
      slotGranted: false,
      webglFailed: false,
      vizMode: "rich",
    }),
    false
  );
  assert.equal(
    shouldRenderWebGlLayer({
      requiresWebGl2: false,
      hasWebGl2: false,
      slotGranted: false,
      webglFailed: true,
      vizMode: "minimal",
    }),
    true
  );
});
