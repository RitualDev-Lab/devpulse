import type { DevPulseVizPalette } from "@/lib/charts/viz-runtime";

export interface GlobeRegionPoint {
  code: string;
  count: number;
  subtitle?: string;
  secondaryCount?: number;
}

export interface CountryGeoCoord {
  name: string;
  lat: number;
  lon: number;
}

export const COUNTRY_GEO_COORDS: Record<string, CountryGeoCoord> = {
  US: { name: "United States", lat: 39.8, lon: -98.6 },
  CA: { name: "Canada", lat: 56.1, lon: -106.3 },
  MX: { name: "Mexico", lat: 23.6, lon: -102.5 },
  BR: { name: "Brazil", lat: -14.2, lon: -51.9 },
  AR: { name: "Argentina", lat: -38.4, lon: -63.6 },
  CL: { name: "Chile", lat: -35.7, lon: -71.5 },
  CO: { name: "Colombia", lat: 4.6, lon: -74.3 },
  GB: { name: "United Kingdom", lat: 54.0, lon: -2.0 },
  IE: { name: "Ireland", lat: 53.4, lon: -8.2 },
  FR: { name: "France", lat: 46.2, lon: 2.2 },
  DE: { name: "Germany", lat: 51.2, lon: 10.4 },
  NL: { name: "Netherlands", lat: 52.1, lon: 5.3 },
  ES: { name: "Spain", lat: 40.5, lon: -3.7 },
  PT: { name: "Portugal", lat: 39.4, lon: -8.2 },
  IT: { name: "Italy", lat: 41.9, lon: 12.6 },
  CH: { name: "Switzerland", lat: 46.8, lon: 8.2 },
  SE: { name: "Sweden", lat: 60.1, lon: 18.6 },
  NO: { name: "Norway", lat: 60.5, lon: 8.5 },
  PL: { name: "Poland", lat: 51.9, lon: 19.1 },
  UA: { name: "Ukraine", lat: 48.4, lon: 31.2 },
  TR: { name: "Turkey", lat: 39.0, lon: 35.2 },
  IL: { name: "Israel", lat: 31.0, lon: 34.9 },
  AE: { name: "UAE", lat: 23.4, lon: 53.8 },
  SA: { name: "Saudi Arabia", lat: 23.9, lon: 45.1 },
  IN: { name: "India", lat: 21.1, lon: 78.9 },
  SG: { name: "Singapore", lat: 1.35, lon: 103.8 },
  TH: { name: "Thailand", lat: 15.9, lon: 101.0 },
  VN: { name: "Vietnam", lat: 14.1, lon: 108.3 },
  ID: { name: "Indonesia", lat: -0.8, lon: 113.9 },
  PH: { name: "Philippines", lat: 12.9, lon: 121.8 },
  TW: { name: "Taiwan", lat: 23.7, lon: 121.0 },
  HK: { name: "Hong Kong", lat: 22.3, lon: 114.2 },
  JP: { name: "Japan", lat: 36.2, lon: 138.3 },
  KR: { name: "South Korea", lat: 35.9, lon: 127.8 },
  AU: { name: "Australia", lat: -25.3, lon: 133.8 },
  NZ: { name: "New Zealand", lat: -40.9, lon: 174.9 },
  ZA: { name: "South Africa", lat: -30.6, lon: 22.9 },
  NG: { name: "Nigeria", lat: 9.1, lon: 8.7 },
  KE: { name: "Kenya", lat: -0.02, lon: 37.9 },
  EG: { name: "Egypt", lat: 26.8, lon: 30.8 },
};

// Simplified [lon, lat] landmass polygons rendered natively in deck.gl (no external map tiles required).
export const LANDMASS_POLYGONS: Array<Array<[number, number]>> = [
  // North America
  [
    [-165, 65], [-145, 70], [-115, 70], [-85, 65], [-60, 52], [-67, 44],
    [-75, 36], [-81, 25], [-90, 29], [-97, 26], [-92, 16], [-82, 10],
    [-85, 13], [-105, 20], [-117, 32], [-125, 48], [-140, 59], [-165, 65],
  ],
  // Greenland
  [[-55, 60], [-42, 82], [-20, 81], [-22, 68], [-44, 60], [-55, 60]],
  // South America
  [
    [-78, 9], [-62, 10], [-50, 1], [-35, -6], [-40, -22], [-53, -33],
    [-65, -45], [-68, -55], [-74, -46], [-72, -30], [-70, -18], [-81, -5], [-78, 9],
  ],
  // Europe + Scandinavia
  [
    [-9, 37], [-9, 43], [-2, 43], [-5, 48], [2, 51], [8, 55], [6, 60],
    [15, 69], [28, 71], [32, 60], [28, 46], [24, 38], [16, 38], [12, 44],
    [5, 43], [-4, 36], [-9, 37],
  ],
  // UK
  [[-6, 50], [-5, 58], [-1, 58], [1, 52], [-6, 50]],
  // Africa
  [
    [-17, 15], [-12, 28], [-5, 36], [10, 37], [32, 31], [43, 12], [51, 11],
    [41, -2], [40, -15], [33, -26], [20, -35], [14, -22], [12, -6], [8, 4],
    [-8, 5], [-17, 15],
  ],
  // Asia
  [
    [28, 41], [38, 46], [55, 55], [70, 68], [105, 75], [145, 70], [172, 65],
    [160, 54], [140, 52], [130, 42], [122, 32], [115, 22], [108, 12],
    [103, 2], [98, 15], [88, 22], [78, 8], [72, 20], [60, 25], [48, 29],
    [35, 31], [28, 41],
  ],
  // Japan + Maritime SE Asia
  [[130, 31], [140, 36], [145, 44], [138, 42], [130, 33], [130, 31]],
  [[100, -1], [115, 2], [118, -4], [106, -7], [100, -1]],
  // Australia
  [
    [114, -22], [128, -14], [138, -12], [145, -15], [153, -27], [148, -38],
    [136, -35], [124, -34], [115, -34], [114, -22],
  ],
];

export const WORLD_OCEAN_RING: Array<[number, number]> = [
  [-180, -85],
  [180, -85],
  [180, 85],
  [-180, 85],
  [-180, -85],
];

export const GRATICULE_PATHS: Array<{ path: Array<[number, number]> }> = (() => {
  const lines: Array<{ path: Array<[number, number]> }> = [];
  for (const lat of [-60, -30, 0, 30, 60]) {
    const path: Array<[number, number]> = [];
    for (let lon = -180; lon <= 180; lon += 15) path.push([lon, lat]);
    lines.push({ path });
  }
  for (let lon = -150; lon <= 180; lon += 30) {
    const path: Array<[number, number]> = [];
    for (let lat = -75; lat <= 75; lat += 15) path.push([lon, lat]);
    lines.push({ path });
  }
  return lines;
})();

export function hexToRgba(
  hex: string,
  alpha = 255
): [number, number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return [99, 102, 241, alpha];
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return [r, g, b, Math.max(0, Math.min(255, Math.round(alpha)))];
}

export interface DeckGeoNode {
  code: string;
  name: string;
  position: [number, number];
  count: number;
  pct: number;
  subtitle?: string;
  elevationMeters: number;
  radiusMeters: number;
  color: [number, number, number, number];
  isSelected: boolean;
}

export interface DeckGeoArc {
  source: [number, number];
  target: [number, number];
  sourceCode: string;
  targetCode: string;
  count: number;
  width: number;
}

export interface DeckDensitySample {
  position: [number, number];
  weight: number;
  code: string;
  name: string;
}

export function buildDeckGeoDatasets(
  points: GlobeRegionPoint[],
  mode: "traffic" | "errors",
  palette: DevPulseVizPalette,
  selectedCountry?: string | null
): {
  nodes: DeckGeoNode[];
  arcs: DeckGeoArc[];
  densitySamples: DeckDensitySample[];
  centerLon: number;
  centerLat: number;
} {
  const totalCount = Math.max(1, points.reduce((sum, p) => sum + p.count, 0));
  const maxCount = Math.max(1, ...points.map((p) => p.count));
  const accentRgba = hexToRgba(mode === "errors" ? palette.danger : palette.globeArc, 235);
  const secondaryRgba = hexToRgba(mode === "errors" ? palette.warning : palette.success, 215);
  const selectedRgba = hexToRgba("#38bdf8", 255);

  const nodes: DeckGeoNode[] = points
    .map((item) => {
      const code = item.code.toUpperCase();
      const geo = COUNTRY_GEO_COORDS[code] || { name: code, lat: 20, lon: 0 };
      const ratio = item.count / maxCount;
      const pct = Math.round((item.count / totalCount) * 100);
      const isSelected = selectedCountry?.toUpperCase() === code;
      const color = isSelected
        ? selectedRgba
        : pct >= 25
          ? accentRgba
          : secondaryRgba;
      return {
        code,
        name: geo.name,
        position: [geo.lon, geo.lat] as [number, number],
        count: item.count,
        pct,
        subtitle: item.subtitle,
        elevationMeters: Math.round(180_000 + ratio * 1_900_000),
        radiusMeters: Math.round(140_000 + ratio * 160_000),
        color,
        isSelected,
      };
    })
    .sort((a, b) => b.count - a.count);

  const hub = nodes[0];
  const arcs: DeckGeoArc[] = hub
    ? nodes.slice(1, 14).map((n) => ({
        source: n.position,
        target: hub.position,
        sourceCode: n.code,
        targetCode: hub.code,
        count: n.count,
        width: Math.max(1.5, Math.min(5, 1.2 + (n.count / maxCount) * 3.8)),
      }))
    : [];

  const densitySamples: DeckDensitySample[] = nodes.map((n) => ({
    position: n.position,
    weight: n.count,
    code: n.code,
    name: n.name,
  }));

  return {
    nodes,
    arcs,
    densitySamples,
    centerLon: hub ? hub.position[0] : 20,
    centerLat: hub ? Math.max(-35, Math.min(45, hub.position[1] * 0.45)) : 18,
  };
}
