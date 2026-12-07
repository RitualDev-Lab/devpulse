import { normalizeThemeId, PRESET_THEMES } from "@/lib/layout/css-scoper";

export interface WebGlCapabilities {
  checked: boolean;
  hasCanvas2d: boolean;
  hasWebGl: boolean;
  hasWebGl2: boolean;
  prefersReducedMotion: boolean;
}

export interface DevPulseVizPalette {
  themeId: string;
  isLight: boolean;
  bg: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  textPrimary: string;
  textMuted: string;
  axisLine: string;
  gridLine: string;
  accent: string;
  series: [string, string, string, string, string, string];
  success: string;
  warning: string;
  danger: string;
  globeOcean: string;
  globeLand: string;
  globeLandStroke: string;
  globeArc: string;
}

export const MAX_CONCURRENT_WEBGL_CONTEXTS = 8;

const activeWebGlIds = new Set<string>();

/**
 * Tracks active WebGL mount slots so heavy dashboards never exceed
 * typical browser limits (~8-16 WebGL contexts per tab).
 */
export function acquireWebGlSlot(
  id: string,
  maxSlots = MAX_CONCURRENT_WEBGL_CONTEXTS
): boolean {
  if (activeWebGlIds.has(id)) return true;
  if (activeWebGlIds.size >= maxSlots) return false;
  activeWebGlIds.add(id);
  return true;
}

export function releaseWebGlSlot(id: string): void {
  activeWebGlIds.delete(id);
}

export function getActiveWebGlSlotCount(): number {
  return activeWebGlIds.size;
}

export function resetWebGlSlotsForTest(): void {
  activeWebGlIds.clear();
}

const THEME_PALETTES: Record<string, Omit<DevPulseVizPalette, "themeId">> = {
  obsidian: {
    isLight: false,
    bg: "#09090b",
    surface: "#121216",
    surfaceElevated: "#18181b",
    border: "#27272a",
    textPrimary: "#fafafa",
    textMuted: "#a1a1aa",
    axisLine: "#52525b",
    gridLine: "#27272a",
    accent: "#6366f1",
    series: ["#6366f1", "#22d3ee", "#10b981", "#a855f7", "#f59e0b", "#f43f5e"],
    success: "#10b981",
    warning: "#f59e0b",
    danger: "#f43f5e",
    globeOcean: "#08131d",
    globeLand: "#142330",
    globeLandStroke: "#24475e",
    globeArc: "#22d3ee",
  },
  tokyo: {
    isLight: false,
    bg: "#1a1b26",
    surface: "#1f2335",
    surfaceElevated: "#24283b",
    border: "#3b4261",
    textPrimary: "#c0caf5",
    textMuted: "#9aa5ce",
    axisLine: "#565f89",
    gridLine: "#292e42",
    accent: "#7aa2f7",
    series: ["#7aa2f7", "#7dcfff", "#9ece6a", "#bb9af7", "#e0af68", "#f7768e"],
    success: "#9ece6a",
    warning: "#e0af68",
    danger: "#f7768e",
    globeOcean: "#131624",
    globeLand: "#222945",
    globeLandStroke: "#414868",
    globeArc: "#7dcfff",
  },
  cyberpunk: {
    isLight: false,
    bg: "#090014",
    surface: "#120324",
    surfaceElevated: "#1a0633",
    border: "#3b0764",
    textPrimary: "#fdf4ff",
    textMuted: "#d8b4fe",
    axisLine: "#7e22ce",
    gridLine: "#2e1065",
    accent: "#e879f9",
    series: ["#e879f9", "#00f0ff", "#22d3ee", "#facc15", "#34d399", "#fb7185"],
    success: "#34d399",
    warning: "#facc15",
    danger: "#fb7185",
    globeOcean: "#0b021a",
    globeLand: "#1d0738",
    globeLandStroke: "#a855f7",
    globeArc: "#00f0ff",
  },
  dracula: {
    isLight: false,
    bg: "#282a36",
    surface: "#2d303e",
    surfaceElevated: "#343746",
    border: "#44475a",
    textPrimary: "#f8f8f2",
    textMuted: "#bd93f9",
    axisLine: "#6272a4",
    gridLine: "#3b3e52",
    accent: "#bd93f9",
    series: ["#bd93f9", "#8be9fd", "#50fa7b", "#ff79c6", "#ffb86c", "#ff5555"],
    success: "#50fa7b",
    warning: "#ffb86c",
    danger: "#ff5555",
    globeOcean: "#1f212b",
    globeLand: "#32364a",
    globeLandStroke: "#6272a4",
    globeArc: "#8be9fd",
  },
  matrix: {
    isLight: false,
    bg: "#020a05",
    surface: "#04140a",
    surfaceElevated: "#061f10",
    border: "#064e3b",
    textPrimary: "#d1fae5",
    textMuted: "#6ee7b7",
    axisLine: "#047857",
    gridLine: "#064e3b",
    accent: "#10b981",
    series: ["#10b981", "#34d399", "#00ff66", "#22d3ee", "#a3e635", "#f43f5e"],
    success: "#00ff66",
    warning: "#a3e635",
    danger: "#f43f5e",
    globeOcean: "#010d06",
    globeLand: "#052614",
    globeLandStroke: "#10b981",
    globeArc: "#00ff66",
  },
  nord: {
    isLight: false,
    bg: "#2e3440",
    surface: "#353c4a",
    surfaceElevated: "#3b4252",
    border: "#4c566a",
    textPrimary: "#eceff4",
    textMuted: "#d8dee9",
    axisLine: "#616e88",
    gridLine: "#434c5e",
    accent: "#88c0d0",
    series: ["#88c0d0", "#81a1c1", "#a3be8c", "#b48ead", "#ebcb8b", "#bf616a"],
    success: "#a3be8c",
    warning: "#ebcb8b",
    danger: "#bf616a",
    globeOcean: "#242933",
    globeLand: "#3b4252",
    globeLandStroke: "#88c0d0",
    globeArc: "#88c0d0",
  },
  catppuccin: {
    isLight: false,
    bg: "#1e1e2e",
    surface: "#262639",
    surfaceElevated: "#313244",
    border: "#45475a",
    textPrimary: "#cdd6f4",
    textMuted: "#a6adc8",
    axisLine: "#585b70",
    gridLine: "#313244",
    accent: "#cba6f7",
    series: ["#cba6f7", "#89dceb", "#a6e3a1", "#89b4fa", "#fab387", "#f38ba8"],
    success: "#a6e3a1",
    warning: "#fab387",
    danger: "#f38ba8",
    globeOcean: "#181825",
    globeLand: "#2b2c3f",
    globeLandStroke: "#89b4fa",
    globeArc: "#89dceb",
  },
  sunset: {
    isLight: false,
    bg: "#120c10",
    surface: "#1a1117",
    surfaceElevated: "#21151c",
    border: "#3f2230",
    textPrimary: "#ffe4e6",
    textMuted: "#fda4af",
    axisLine: "#881337",
    gridLine: "#2c1622",
    accent: "#fb7185",
    series: ["#fb7185", "#f59e0b", "#fdba74", "#c084fc", "#34d399", "#ef4444"],
    success: "#34d399",
    warning: "#f59e0b",
    danger: "#ef4444",
    globeOcean: "#12090e",
    globeLand: "#2b1620",
    globeLandStroke: "#fb7185",
    globeArc: "#f59e0b",
  },
  midnight_oled: {
    isLight: false,
    bg: "#000000",
    surface: "#050507",
    surfaceElevated: "#09090b",
    border: "#18181b",
    textPrimary: "#ffffff",
    textMuted: "#a1a1aa",
    axisLine: "#3f3f46",
    gridLine: "#18181b",
    accent: "#38bdf8",
    series: ["#38bdf8", "#818cf8", "#10b981", "#c084fc", "#fbbf24", "#fb7185"],
    success: "#10b981",
    warning: "#fbbf24",
    danger: "#fb7185",
    globeOcean: "#020305",
    globeLand: "#0d131a",
    globeLandStroke: "#38bdf8",
    globeArc: "#38bdf8",
  },
  minimal_white: {
    isLight: true,
    bg: "#f8fafc",
    surface: "#ffffff",
    surfaceElevated: "#f1f5f9",
    border: "#e2e8f0",
    textPrimary: "#0f172a",
    textMuted: "#475569",
    axisLine: "#94a3b8",
    gridLine: "#e2e8f0",
    accent: "#4f46e5",
    series: ["#4f46e5", "#0891b2", "#059669", "#9333ea", "#d97706", "#e11d48"],
    success: "#059669",
    warning: "#d97706",
    danger: "#e11d48",
    globeOcean: "#e0f2fe",
    globeLand: "#cbd5e1",
    globeLandStroke: "#64748b",
    globeArc: "#4f46e5",
  },
};

function sanitizeHexColor(hex?: string | null): string | null {
  if (!hex || typeof hex !== "string") return null;
  const trimmed = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return null;
}

/**
 * Resolves a cohesive palette for ECharts, Three.js, deck.gl, and Plotly
 * from a DevPulse theme preset ID and optional user accent swatch override.
 */
export function resolveVizPalette(
  themeId?: string | null,
  accentOverride?: string | null
): DevPulseVizPalette {
  const normalized = normalizeThemeId(themeId);
  const base = THEME_PALETTES[normalized] || THEME_PALETTES.obsidian;
  const customAccent = sanitizeHexColor(accentOverride);
  const presetInfo = PRESET_THEMES.find((p) => p.id === normalized);
  const accent = customAccent || base.accent || presetInfo?.accentBorder || "#6366f1";
  const series: [string, string, string, string, string, string] = [
    accent,
    base.series[1],
    base.series[2],
    base.series[3],
    base.series[4],
    base.series[5],
  ];

  return {
    themeId: normalized,
    ...base,
    accent,
    series,
  };
}

/**
 * Reads any active CSS custom-property overrides from the browser DOM when available,
 * falling back seamlessly to `resolveVizPalette`.
 */
export function readComputedVizPalette(
  themeId?: string | null,
  accentOverride?: string | null,
  element?: HTMLElement | null
): DevPulseVizPalette {
  const fallback = resolveVizPalette(themeId, accentOverride);
  if (typeof window === "undefined" || typeof document === "undefined") {
    return fallback;
  }

  const target = element || document.documentElement;
  const styles = window.getComputedStyle(target);
  const cssAccent = sanitizeHexColor(styles.getPropertyValue("--accent"));
  const cssBg = sanitizeHexColor(styles.getPropertyValue("--bg"));
  const cssSurface = sanitizeHexColor(styles.getPropertyValue("--surface"));
  const cssBorder = sanitizeHexColor(styles.getPropertyValue("--border-subtle"));

  const finalAccent = sanitizeHexColor(accentOverride) || cssAccent || fallback.accent;
  return {
    ...fallback,
    accent: finalAccent,
    bg: cssBg || fallback.bg,
    surface: cssSurface || fallback.surface,
    border: cssBorder || fallback.border,
    series: [
      finalAccent,
      fallback.series[1],
      fallback.series[2],
      fallback.series[3],
      fallback.series[4],
      fallback.series[5],
    ],
  };
}

let cachedCaps: WebGlCapabilities | null = null;

/**
 * Probes Canvas 2D and WebGL / WebGL2 support once on the client and immediately
 * releases the temporary probe context to conserve the browser's WebGL slot budget.
 */
export function detectWebGlCapabilities(): WebGlCapabilities {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {
      checked: false,
      hasCanvas2d: false,
      hasWebGl: false,
      hasWebGl2: false,
      prefersReducedMotion: false,
    };
  }
  if (cachedCaps) return cachedCaps;

  const prefersReducedMotion =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false;

  let hasCanvas2d = false;
  let hasWebGl = false;
  let hasWebGl2 = false;

  try {
    hasCanvas2d = Boolean(document.createElement("canvas").getContext("2d"));
  } catch {
    hasCanvas2d = false;
  }

  // A canvas can only provide one context type. Probe WebGL on its own canvas
  // so a successful 2D check above cannot mask GPU support.
  try {
    const webGlCanvas = document.createElement("canvas");
    const gl2 = webGlCanvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false });
    if (gl2) {
      hasWebGl2 = true;
      hasWebGl = true;
      (gl2 as WebGL2RenderingContext).getExtension("WEBGL_lose_context")?.loseContext();
    } else {
      const gl1 =
        webGlCanvas.getContext("webgl", { failIfMajorPerformanceCaveat: false }) ||
        webGlCanvas.getContext("experimental-webgl", { failIfMajorPerformanceCaveat: false });
      if (gl1) {
        hasWebGl = true;
        (gl1 as WebGLRenderingContext).getExtension("WEBGL_lose_context")?.loseContext();
      }
    }
  } catch {
    hasWebGl = false;
    hasWebGl2 = false;
  }

  cachedCaps = {
    checked: true,
    hasCanvas2d,
    hasWebGl,
    hasWebGl2,
    prefersReducedMotion,
  };
  return cachedCaps;
}

export function resetCachedCapabilitiesForTest(): void {
  cachedCaps = null;
}

export function shouldAutoRotate(spinning: boolean, prefersReducedMotion: boolean): boolean {
  return spinning && !prefersReducedMotion;
}

export function shouldRenderWebGlLayer(opts: {
  requiresWebGl2: boolean;
  hasWebGl2: boolean;
  slotGranted: boolean;
  webglFailed: boolean;
  vizMode: "rich" | "minimal";
}): boolean {
  if (!opts.requiresWebGl2) return true;
  if (opts.vizMode === "minimal") return false;
  return opts.hasWebGl2 && opts.slotGranted && !opts.webglFailed;
}
