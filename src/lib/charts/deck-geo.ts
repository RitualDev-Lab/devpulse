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

// Continental & major-island [lon, lat] polygons rendered in both deck.gl & dotted 3D globe masks.
export const LANDMASS_POLYGONS: Array<Array<[number, number]>> = [
  // North America + Central America
  [
    [-168, 66], [-156, 71], [-136, 70], [-115, 71], [-95, 68], [-82, 62],
    [-64, 58], [-55, 52], [-61, 46], [-67, 45], [-70, 42], [-76, 36],
    [-81, 30], [-80, 25], [-83, 28], [-90, 29], [-97, 26], [-96, 19],
    [-90, 21], [-87, 16], [-83, 10], [-79, 8], [-85, 11], [-93, 15],
    [-105, 19], [-110, 24], [-117, 32], [-123, 38], [-125, 48], [-134, 57],
    [-150, 60], [-162, 56], [-166, 61], [-168, 66],
  ],
  // Greenland
  [[-55, 60], [-51, 69], [-40, 82], [-20, 81], [-19, 71], [-28, 66], [-43, 60], [-55, 60]],
  // South America
  [
    [-77, 9], [-71, 12], [-62, 10], [-51, 3], [-35, -6], [-38, -14],
    [-40, -22], [-48, -28], [-53, -34], [-62, -41], [-66, -50], [-68, -55],
    [-74, -52], [-74, -42], [-72, -31], [-71, -18], [-81, -5], [-79, 2], [-77, 9],
  ],
  // Continental Europe & Scandinavia
  [
    [-9, 37], [-9, 43], [-2, 43], [-4, 48], [2, 51], [8, 55], [10, 58],
    [5, 61], [12, 66], [20, 70], [30, 71], [34, 65], [30, 59], [28, 46],
    [25, 38], [21, 37], [17, 40], [13, 44], [9, 44], [4, 43], [-5, 36], [-9, 37],
  ],
  // Great Britain & Ireland
  [[-6, 50], [-5, 58], [-2, 58], [1, 52], [-6, 50]],
  [[-10, 52], [-9, 55], [-6, 54], [-7, 52], [-10, 52]],
  // Africa
  [
    [-17, 15], [-16, 23], [-7, 34], [3, 37], [11, 37], [24, 32], [32, 31],
    [39, 21], [43, 12], [51, 11], [45, 2], [40, -10], [35, -24], [28, -33],
    [19, -35], [14, -22], [12, -7], [9, 4], [2, 6], [-8, 5], [-15, 11], [-17, 15],
  ],
  // Madagascar
  [[44, -25], [47, -14], [50, -15], [47, -25], [44, -25]],
  // Eurasia / Arabia / India / East & SE Asia
  [
    [29, 41], [36, 46], [48, 52], [62, 63], [75, 72], [105, 77], [140, 73],
    [172, 66], [162, 55], [142, 54], [136, 45], [128, 36], [122, 32],
    [117, 23], [109, 20], [109, 12], [103, 2], [100, 7], [97, 16], [90, 22],
    [82, 16], [77, 8], [72, 20], [67, 24], [57, 26], [51, 24], [59, 21],
    [54, 16], [44, 13], [36, 28], [34, 35], [29, 41],
  ],
  // Japan
  [[130, 31], [136, 35], [141, 39], [145, 44], [141, 45], [137, 38], [130, 33], [130, 31]],
  // Maritime SE Asia (Sumatra, Java, Borneo, Philippines)
  [[96, 5], [104, 0], [106, -6], [114, -8], [104, -5], [96, 5]],
  [[109, 1], [116, 6], [118, 0], [114, -3], [109, 1]],
  [[120, 18], [123, 14], [126, 7], [122, 6], [120, 14], [120, 18]],
  // Australia
  [
    [114, -22], [122, -16], [131, -12], [137, -13], [142, -11], [146, -18],
    [153, -27], [150, -37], [140, -38], [131, -32], [121, -34], [115, -34], [114, -22],
  ],
  // New Zealand
  [[167, -46], [174, -41], [178, -37], [173, -35], [170, -42], [167, -46]],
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

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Converts geographic `[latDeg, lonDeg]` into 3D Y-up Cartesian coordinates on a sphere.
 */
export function latLonToVec3(
  latDeg: number,
  lonDeg: number,
  radius: number
): [number, number, number] {
  const phi = (90 - latDeg) * DEG_TO_RAD;
  const theta = (lonDeg + 180) * DEG_TO_RAD;
  const x = -radius * Math.sin(phi) * Math.cos(theta);
  const y = radius * Math.cos(phi);
  const z = radius * Math.sin(phi) * Math.sin(theta);
  return [x, y, z];
}

function pointInRing(lon: number, lat: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isLandCoordinate(lonDeg: number, latDeg: number): boolean {
  for (const ring of LANDMASS_POLYGONS) {
    if (pointInRing(lonDeg, latDeg, ring)) return true;
  }
  return false;
}

/**
 * Deterministically samples Fibonacci-lattice points on the sphere filtered to
 * continental polygons so 3D globes render a crisp Cloudflare-style dotted Earth.
 */
export function generateLandmassDotPositions(
  radius: number,
  sampleCount = 4600
): Float32Array {
  const coords: number[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < sampleCount; i++) {
    const yNorm = 1 - (2 * (i + 0.5)) / sampleCount;
    const latDeg = Math.asin(Math.max(-1, Math.min(1, yNorm))) * RAD_TO_DEG;
    if (latDeg < -58 || latDeg > 82) continue;

    const lonRad = ((goldenAngle * i) % (2 * Math.PI)) - Math.PI;
    const lonDeg = lonRad * RAD_TO_DEG;
    if (!isLandCoordinate(lonDeg, latDeg)) continue;

    const [x, y, z] = latLonToVec3(latDeg, lonDeg, radius);
    coords.push(x, y, z);
  }

  return new Float32Array(coords);
}

/**
 * Generates an equirectangular dotted landmass lattice on the X/Z plane for the 3D Hex Density view.
 */
export function generateFlatLandmassDotPositions(
  halfWidth = 2.65,
  halfDepth = 1.32,
  lonStep = 4,
  latStep = 4
): Float32Array {
  const coords: number[] = [];
  for (let lat = -56; lat <= 78; lat += latStep) {
    for (let lon = -176; lon <= 176; lon += lonStep) {
      if (!isLandCoordinate(lon, lat)) continue;
      const x = (lon / 180) * halfWidth;
      const z = -(lat / 85) * halfDepth;
      coords.push(x, 0.01, z);
    }
  }
  return new Float32Array(coords);
}

/**
 * Computes elevated spherical great-circle arc points between two `[lon, lat]` endpoints.
 */
export function buildGreatCircleArcPoints(
  sourceLonLat: [number, number],
  targetLonLat: [number, number],
  radius: number,
  altitudePeak = 0.42,
  segments = 44
): Array<[number, number, number]> {
  const [sx, sy, sz] = latLonToVec3(sourceLonLat[1], sourceLonLat[0], 1);
  const [tx, ty, tz] = latLonToVec3(targetLonLat[1], targetLonLat[0], 1);

  const dot = Math.max(-0.9999, Math.min(0.9999, sx * tx + sy * ty + sz * tz));
  const omega = Math.acos(dot);
  const sinOmega = Math.sin(omega);

  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    let ux: number;
    let uy: number;
    let uz: number;

    if (sinOmega < 1e-4) {
      ux = sx + (tx - sx) * t;
      uy = sy + (ty - sy) * t;
      uz = sz + (tz - sz) * t;
      const len = Math.hypot(ux, uy, uz) || 1;
      ux /= len;
      uy /= len;
      uz /= len;
    } else {
      const a = Math.sin((1 - t) * omega) / sinOmega;
      const b = Math.sin(t * omega) / sinOmega;
      ux = a * sx + b * tx;
      uy = a * sy + b * ty;
      uz = a * sz + b * tz;
    }

    const elevation = radius + Math.sin(t * Math.PI) * altitudePeak;
    pts.push([ux * elevation, uy * elevation, uz * elevation]);
  }
  return pts;
}
