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
  shouldAutoRotate,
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

test("detectWebGlCapabilities probes 2D and WebGL on separate canvases", () => {
  resetCachedCapabilitiesForTest();
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const createdCanvases: Array<{ kind: string | null }> = [];

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { matchMedia: () => ({ matches: false }) },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: () => {
        const canvas = { kind: null as string | null };
        createdCanvases.push(canvas);
        return {
          getContext(kind: string) {
            if (canvas.kind && canvas.kind !== kind) return null;
            canvas.kind = kind;
            if (kind === "2d") return {};
            if (kind === "webgl2") {
              return { getExtension: () => ({ loseContext() {} }) };
            }
            return null;
          },
        };
      },
    },
  });

  try {
    assert.deepEqual(detectWebGlCapabilities(), {
      checked: true,
      hasCanvas2d: true,
      hasWebGl: true,
      hasWebGl2: true,
      prefersReducedMotion: false,
    });
    assert.equal(createdCanvases.length, 2);
    assert.deepEqual(createdCanvases.map(({ kind }) => kind), ["2d", "webgl2"]);
  } finally {
    if (originalWindow === undefined) delete (globalThis as { window?: Window }).window;
    else Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    if (originalDocument === undefined) delete (globalThis as { document?: Document }).document;
    else Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
    resetCachedCapabilitiesForTest();
  }
});

test("shouldAutoRotate respects both user preference and reduced motion", () => {
  assert.equal(shouldAutoRotate(false, false), false);
  assert.equal(shouldAutoRotate(true, false), true);
  assert.equal(shouldAutoRotate(false, true), false);
  assert.equal(shouldAutoRotate(true, true), false);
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
