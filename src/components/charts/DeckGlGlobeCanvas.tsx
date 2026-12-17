"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { shouldAutoRotate, type DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import {
  buildDeckGeoDatasets,
  buildGreatCircleArcPoints,
  generateFlatLandmassDotPositions,
  generateLandmassDotPositions,
  GRATICULE_PATHS,
  LANDMASS_POLYGONS,
  latLonToVec3,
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

const GLOBE_RADIUS = 1.85;
const FLAT_HALF_W = 2.65;
const FLAT_HALF_D = 1.32;
const UP_VEC = new THREE.Vector3(0, 1, 0);

const OCEAN_VERTEX_SHADER = `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const OCEAN_FRAGMENT_SHADER = `
  uniform vec3 uDeepColor;
  uniform vec3 uRimColor;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.8);
    float coreGlow = smoothstep(0.0, 0.95, ndotv);
    vec3 base = mix(uDeepColor * 0.72, uDeepColor * 1.35, coreGlow);
    vec3 color = mix(base, uRimColor, fresnel * 0.58);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const ATMOSPHERE_VERTEX_SHADER = `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const ATMOSPHERE_FRAGMENT_SHADER = `
  uniform vec3 uGlowColor;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float intensity = pow(clamp(0.68 - dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0), 3.1);
    gl_FragColor = vec4(uGlowColor, intensity * 0.78);
  }
`;

const LAND_DOT_VERTEX_SHADER = `
  uniform float uSize;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize * (5.2 / max(1.0, -mvPosition.z));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const LAND_DOT_FRAGMENT_SHADER = `
  uniform vec3 uDotColor;
  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float alpha = smoothstep(0.5, 0.14, d);
    gl_FragColor = vec4(uDotColor, alpha * 0.88);
  }
`;

const ARC_TUBE_VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ARC_TUBE_FRAGMENT_SHADER = `
  uniform vec3 uSourceColor;
  uniform vec3 uTargetColor;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float taper = smoothstep(0.0, 0.16, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
    float head = fract(uTime * uSpeed);
    float dist = abs(vUv.x - head);
    dist = min(dist, 1.0 - dist);
    float packetGlow = exp(-dist * 16.0);
    vec3 color = mix(uSourceColor, uTargetColor, vUv.x) + uTargetColor * packetGlow * 0.75;
    float alpha = taper * (uOpacity * 0.48 + packetGlow * 0.55);
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

const HEAT_DISC_VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const HEAT_DISC_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    float d = length(vUv - vec2(0.5)) * 2.0;
    if (d > 1.0) discard;
    float glow = exp(-d * d * 3.4);
    gl_FragColor = vec4(uColor, glow * uAlpha);
  }
`;

function useBadgeSpriteTexture(code: string, selected: boolean) {
  const texture = useMemo(() => {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 44;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = selected ? "rgba(8, 51, 68, 0.92)" : "rgba(9, 9, 11, 0.86)";
    ctx.strokeStyle = selected ? "rgba(34, 211, 238, 0.95)" : "rgba(82, 82, 91, 0.9)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(6, 4, 84, 36, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = selected ? "#a5f3fc" : "#f4f4f5";
    ctx.font = "700 20px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(code.slice(0, 4), 48, 22);

    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }, [code, selected]);

  useEffect(() => {
    return () => {
      texture?.dispose();
    };
  }, [texture]);

  return texture;
}

function AtmosphericGlobeShell({
  palette,
  mode,
}: {
  palette: DevPulseVizPalette;
  mode: "traffic" | "errors";
}) {
  const landGeometry = useMemo(() => {
    const positions = generateLandmassDotPositions(GLOBE_RADIUS + 0.012, 6400);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return geom;
  }, []);

  const graticuleGeometry = useMemo(() => {
    const positions: number[] = [];
    for (const item of GRATICULE_PATHS) {
      for (let i = 0; i < item.path.length - 1; i++) {
        const [lon1, lat1] = item.path[i];
        const [lon2, lat2] = item.path[i + 1];
        const p1 = latLonToVec3(lat1, lon1, GLOBE_RADIUS + 0.005);
        const p2 = latLonToVec3(lat2, lon2, GLOBE_RADIUS + 0.005);
        positions.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    return geom;
  }, []);

  const coastGeometry = useMemo(() => {
    const positions: number[] = [];
    for (const ring of LANDMASS_POLYGONS) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [lon1, lat1] = ring[i];
        const [lon2, lat2] = ring[i + 1];
        const p1 = latLonToVec3(lat1, lon1, GLOBE_RADIUS + 0.008);
        const p2 = latLonToVec3(lat2, lon2, GLOBE_RADIUS + 0.008);
        positions.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    return geom;
  }, []);

  useEffect(() => {
    return () => {
      landGeometry.dispose();
      graticuleGeometry.dispose();
      coastGeometry.dispose();
    };
  }, [landGeometry, graticuleGeometry, coastGeometry]);

  const oceanUniforms = useMemo(
    () => ({
      uDeepColor: { value: new THREE.Color(palette.globeOcean || "#071426") },
      uRimColor: {
        value: new THREE.Color(mode === "errors" ? "#f59e0b" : palette.globeArc || "#22d3ee"),
      },
    }),
    [palette.globeOcean, palette.globeArc, mode]
  );

  const atmosphereUniforms = useMemo(
    () => ({
      uGlowColor: {
        value: new THREE.Color(mode === "errors" ? "#fb923c" : "#38bdf8"),
      },
    }),
    [mode]
  );

  const landDotUniforms = useMemo(
    () => ({
      uSize: { value: 3.4 },
      uDotColor: {
        value: new THREE.Color(palette.globeLandStroke || "#38bdf8").lerp(
          new THREE.Color("#7dd3fc"),
          0.62
        ),
      },
    }),
    [palette.globeLandStroke]
  );

  return (
    <group>
      <mesh>
        <sphereGeometry args={[GLOBE_RADIUS, 64, 64]} />
        <shaderMaterial
          vertexShader={OCEAN_VERTEX_SHADER}
          fragmentShader={OCEAN_FRAGMENT_SHADER}
          uniforms={oceanUniforms}
        />
      </mesh>

      <mesh>
        <sphereGeometry args={[GLOBE_RADIUS * 1.13, 64, 64]} />
        <shaderMaterial
          vertexShader={ATMOSPHERE_VERTEX_SHADER}
          fragmentShader={ATMOSPHERE_FRAGMENT_SHADER}
          uniforms={atmosphereUniforms}
          side={THREE.BackSide}
          transparent
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>

      <lineSegments geometry={graticuleGeometry}>
        <lineBasicMaterial color={palette.gridLine} transparent opacity={0.14} />
      </lineSegments>

      <lineSegments geometry={coastGeometry}>
        <lineBasicMaterial
          color={mode === "errors" ? "#fbbf24" : "#38bdf8"}
          transparent
          opacity={0.22}
        />
      </lineSegments>

      <points geometry={landGeometry}>
        <shaderMaterial
          vertexShader={LAND_DOT_VERTEX_SHADER}
          fragmentShader={LAND_DOT_FRAGMENT_SHADER}
          uniforms={landDotUniforms}
          transparent
          depthWrite={false}
        />
      </points>
    </group>
  );
}

function GreatCircleTrafficArc({
  arc,
  index,
  mode,
  palette,
  layerMode,
  prefersReducedMotion,
}: {
  arc: DeckGeoArc;
  index: number;
  mode: "traffic" | "errors";
  palette: DevPulseVizPalette;
  layerMode: DeckGlobeLayerMode;
  prefersReducedMotion: boolean;
}) {
  const packet1Ref = useRef<THREE.Mesh>(null);
  const packet2Ref = useRef<THREE.Mesh>(null);
  const shaderRef = useRef<THREE.ShaderMaterial>(null);

  const speed = 0.24 + (index % 4) * 0.045;
  const sourceHex = mode === "errors" ? palette.warning : palette.globeArc;
  const targetHex = mode === "errors" ? palette.danger : palette.success;

  const { curve, geometry } = useMemo(() => {
    const rawPts = buildGreatCircleArcPoints(
      arc.source,
      arc.target,
      GLOBE_RADIUS + 0.015,
      layerMode === "arcs" ? 0.56 : 0.44,
      48
    );
    const vecs = rawPts.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const crv = new THREE.CatmullRomCurve3(vecs);
    const radius = Math.max(0.008, Math.min(0.018, arc.width * 0.0036));
    const geom = new THREE.TubeGeometry(crv, 48, radius, 6, false);
    return { curve: crv, geometry: geom };
  }, [arc, layerMode]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  const uniforms = useMemo(
    () => ({
      uSourceColor: { value: new THREE.Color(sourceHex) },
      uTargetColor: { value: new THREE.Color(targetHex) },
      uTime: { value: (index * 0.19) % 1 },
      uSpeed: { value: speed },
      uOpacity: { value: layerMode === "arcs" ? 0.92 : 0.78 },
    }),
    [sourceHex, targetHex, index, speed, layerMode]
  );

  useFrame(({ clock }) => {
    const tBase = prefersReducedMotion ? 0.42 : clock.getElapsedTime();
    if (shaderRef.current) {
      shaderRef.current.uniforms.uTime.value = tBase + index * 0.27;
    }
    if (!prefersReducedMotion) {
      if (packet1Ref.current) {
        const t1 = (tBase * speed + index * 0.19) % 1;
        curve.getPointAt(t1, packet1Ref.current.position);
      }
      if (packet2Ref.current) {
        const t2 = (tBase * speed + index * 0.19 + 0.5) % 1;
        curve.getPointAt(t2, packet2Ref.current.position);
      }
    }
  });

  return (
    <group>
      <mesh geometry={geometry}>
        <shaderMaterial
          ref={shaderRef}
          vertexShader={ARC_TUBE_VERTEX_SHADER}
          fragmentShader={ARC_TUBE_FRAGMENT_SHADER}
          uniforms={uniforms}
          transparent
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>

      {!prefersReducedMotion && (
        <>
          <mesh ref={packet1Ref}>
            <sphereGeometry args={[0.028, 10, 10]} />
            <meshBasicMaterial color={targetHex} />
          </mesh>
          <mesh ref={packet2Ref}>
            <sphereGeometry args={[0.022, 8, 8]} />
            <meshBasicMaterial color={sourceHex} />
          </mesh>
        </>
      )}
    </group>
  );
}

function PopBeaconMarker({
  node,
  index,
  mode,
  showPillar,
  prefersReducedMotion,
  onHover,
  onSelect,
}: {
  node: DeckGeoNode;
  index: number;
  mode: "traffic" | "errors";
  showPillar: boolean;
  prefersReducedMotion: boolean;
  onHover: (node: DeckGeoNode | null) => void;
  onSelect: (node: DeckGeoNode) => void;
}) {
  const ring1Ref = useRef<THREE.Mesh>(null);
  const ring2Ref = useRef<THREE.Mesh>(null);

  const colorHex = useMemo(() => {
    if (node.isSelected) return "#38bdf8";
    if (mode === "errors") return node.pct >= 25 ? "#fb7185" : "#fbbf24";
    return node.pct >= 25 ? "#22d3ee" : "#34d399";
  }, [node.isSelected, node.pct, mode]);

  const { position, quaternion, pillarHeight } = useMemo(() => {
    const [lon, lat] = node.position;
    const [x, y, z] = latLonToVec3(lat, lon, GLOBE_RADIUS + 0.018);
    const normal = new THREE.Vector3(x, y, z).normalize();
    const quat = new THREE.Quaternion().setFromUnitVectors(UP_VEC, normal);
    const height = Math.max(0.14, Math.min(0.62, (node.elevationMeters / 2_100_000) * 0.62));
    return { position: [x, y, z] as [number, number, number], quaternion: quat, pillarHeight: height };
  }, [node.position, node.elevationMeters]);

  useFrame(({ clock }) => {
    if (prefersReducedMotion) return;
    const t = clock.getElapsedTime() * 0.65 + index * 0.21;
    if (ring1Ref.current) {
      const p1 = t % 1;
      const scale1 = 0.65 + p1 * 2.1;
      ring1Ref.current.scale.set(scale1, scale1, 1);
      const mat1 = ring1Ref.current.material as THREE.MeshBasicMaterial;
      mat1.opacity = (1 - p1) * (node.isSelected ? 0.9 : 0.72);
    }
    if (ring2Ref.current) {
      const p2 = (t + 0.5) % 1;
      const scale2 = 0.65 + p2 * 2.1;
      ring2Ref.current.scale.set(scale2, scale2, 1);
      const mat2 = ring2Ref.current.material as THREE.MeshBasicMaterial;
      mat2.opacity = (1 - p2) * (node.isSelected ? 0.85 : 0.62);
    }
  });

  const showCodeBadge = node.isSelected || node.pct >= 12;
  const badgeTexture = useBadgeSpriteTexture(node.code, Boolean(node.isSelected));

  return (
    <group position={position} quaternion={quaternion}>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover(node);
          if (typeof document !== "undefined") document.body.style.cursor = "pointer";
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onHover(null);
          if (typeof document !== "undefined") document.body.style.cursor = "auto";
        }}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(node);
        }}
      >
        <circleGeometry args={[node.isSelected ? 0.052 : 0.038, 20]} />
        <meshBasicMaterial color={colorHex} />
      </mesh>

      <mesh ref={ring1Ref} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]}>
        <ringGeometry args={[0.042, 0.058, 28]} />
        <meshBasicMaterial
          color={colorHex}
          transparent
          opacity={0.7}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      <mesh ref={ring2Ref} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
        <ringGeometry args={[0.042, 0.054, 28]} />
        <meshBasicMaterial
          color={colorHex}
          transparent
          opacity={0.5}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {showPillar && (
        <mesh position={[0, pillarHeight / 2, 0]}>
          <cylinderGeometry args={[0.004, 0.018, pillarHeight, 8]} />
          <meshBasicMaterial
            color={colorHex}
            transparent
            opacity={node.isSelected ? 0.92 : 0.65}
          />
        </mesh>
      )}

      {showCodeBadge && badgeTexture && (
        <sprite
          position={[0, showPillar ? pillarHeight + 0.14 : 0.15, 0]}
          scale={[0.36, 0.165, 1]}
          renderOrder={12}
        >
          <spriteMaterial
            map={badgeTexture}
            transparent
            depthTest={true}
            depthWrite={false}
          />
        </sprite>
      )}
    </group>
  );
}

function HexRegionTower({
  node,
  mode,
  onHover,
  onSelect,
}: {
  node: DeckGeoNode;
  mode: "traffic" | "errors";
  onHover: (node: DeckGeoNode | null) => void;
  onSelect: (node: DeckGeoNode) => void;
}) {
  const x = (node.position[0] / 180) * FLAT_HALF_W;
  const z = -(node.position[1] / 85) * FLAT_HALF_D;
  const height = Math.max(0.14, Math.min(1.05, (node.elevationMeters / 2_100_000) * 1.05));
  const colorHex = node.isSelected
    ? "#38bdf8"
    : mode === "errors"
      ? node.pct >= 25
        ? "#fb7185"
        : "#fbbf24"
      : node.pct >= 25
        ? "#22d3ee"
        : "#34d399";

  const badgeTexture = useBadgeSpriteTexture(node.code, Boolean(node.isSelected));
  const heatUniforms = useMemo(
    () => ({
      uColor: { value: new THREE.Color(colorHex) },
      uAlpha: { value: node.isSelected ? 0.85 : 0.6 },
    }),
    [colorHex, node.isSelected]
  );

  return (
    <group position={[x, 0.02, z]}>
      {/* Thermal radial heatmap spot on the map plane */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
        <planeGeometry args={[0.72, 0.72]} />
        <shaderMaterial
          vertexShader={HEAT_DISC_VERTEX_SHADER}
          fragmentShader={HEAT_DISC_FRAGMENT_SHADER}
          uniforms={heatUniforms}
          transparent
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>

      {/* Extruded 3D Hexagonal Density Prism */}
      <mesh
        position={[0, height / 2, 0]}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover(node);
          if (typeof document !== "undefined") document.body.style.cursor = "pointer";
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onHover(null);
          if (typeof document !== "undefined") document.body.style.cursor = "auto";
        }}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(node);
        }}
      >
        <cylinderGeometry args={[0.068, 0.088, height, 6]} />
        <meshStandardMaterial
          color={colorHex}
          emissive={colorHex}
          emissiveIntensity={node.isSelected ? 0.95 : 0.5}
          roughness={0.25}
          metalness={0.55}
        />
      </mesh>

      {badgeTexture && (node.isSelected || node.pct >= 12) && (
        <sprite position={[0, height + 0.14, 0]} scale={[0.34, 0.155, 1]}>
          <spriteMaterial map={badgeTexture} transparent depthWrite={false} />
        </sprite>
      )}
    </group>
  );
}

function HexDensityMap3D({
  dataset,
  mode,
  palette,
  hasGlassOverlay,
  onHoverNode,
  onSelectNode,
}: {
  dataset: ReturnType<typeof buildDeckGeoDatasets>;
  mode: "traffic" | "errors";
  palette: DevPulseVizPalette;
  hasGlassOverlay: boolean;
  onHoverNode: (node: DeckGeoNode | null) => void;
  onSelectNode: (node: DeckGeoNode) => void;
}) {
  const flatLandDots = useMemo(() => {
    const pos = generateFlatLandmassDotPositions(FLAT_HALF_W, FLAT_HALF_D, 4, 4);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    return geom;
  }, []);

  const coastLines = useMemo(() => {
    const pts: number[] = [];
    for (const ring of LANDMASS_POLYGONS) {
      for (let i = 0; i < ring.length - 1; i++) {
        const x1 = (ring[i][0] / 180) * FLAT_HALF_W;
        const z1 = -(ring[i][1] / 85) * FLAT_HALF_D;
        const x2 = (ring[i + 1][0] / 180) * FLAT_HALF_W;
        const z2 = -(ring[i + 1][1] / 85) * FLAT_HALF_D;
        pts.push(x1, 0.008, z1, x2, 0.008, z2);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return geom;
  }, []);

  useEffect(() => {
    return () => {
      flatLandDots.dispose();
      coastLines.dispose();
    };
  }, [flatLandDots, coastLines]);

  const dotUniforms = useMemo(
    () => ({
      uSize: { value: 3.1 },
      uDotColor: { value: new THREE.Color("#7dd3fc") },
    }),
    []
  );

  const cameraTarget: [number, number, number] = hasGlassOverlay ? [0.75, 0.1, 0] : [0, 0.1, 0];

  return (
    <>
      <ambientLight intensity={0.65} />
      <directionalLight position={[4, 6, 4]} intensity={1.35} color="#bae6fd" />
      <pointLight position={[-3, 4, -2]} intensity={0.8} color="#6366f1" />

      <group rotation={[0.14, 0, 0]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[FLAT_HALF_W * 2.08, FLAT_HALF_D * 2.15]} />
          <meshBasicMaterial color={palette.globeOcean || "#071426"} transparent opacity={0.85} />
        </mesh>

        <lineSegments geometry={coastLines}>
          <lineBasicMaterial
            color={mode === "errors" ? "#fbbf24" : "#38bdf8"}
            transparent
            opacity={0.35}
          />
        </lineSegments>

        <points geometry={flatLandDots}>
          <shaderMaterial
            vertexShader={LAND_DOT_VERTEX_SHADER}
            fragmentShader={LAND_DOT_FRAGMENT_SHADER}
            uniforms={dotUniforms}
            transparent
            depthWrite={false}
          />
        </points>

        {dataset.nodes.map((node) => (
          <HexRegionTower
            key={node.code}
            node={node}
            mode={mode}
            onHover={onHoverNode}
            onSelect={onSelectNode}
          />
        ))}
      </group>

      <OrbitControls
        target={cameraTarget}
        enableDamping
        dampingFactor={0.07}
        minDistance={3.2}
        maxDistance={8.5}
      />
    </>
  );
}

function GlobeSceneContent({
  dataset,
  mode,
  layerMode,
  palette,
  focusLon,
  focusLat,
  spinning,
  prefersReducedMotion,
  hasGlassOverlay,
  onHoverNode,
  onSelectNode,
}: {
  dataset: ReturnType<typeof buildDeckGeoDatasets>;
  mode: "traffic" | "errors";
  layerMode: DeckGlobeLayerMode;
  palette: DevPulseVizPalette;
  focusLon?: number | null;
  focusLat?: number | null;
  spinning: boolean;
  prefersReducedMotion: boolean;
  hasGlassOverlay: boolean;
  onHoverNode: (node: DeckGeoNode | null) => void;
  onSelectNode: (node: DeckGeoNode) => void;
}) {
  const globeGroupRef = useRef<THREE.Group>(null);
  const isInteractingRef = useRef(false);

  const initialYaw = useMemo(
    () => -((dataset.centerLon + 90) * Math.PI) / 180,
    [dataset.centerLon]
  );

  useFrame((_, delta) => {
    const group = globeGroupRef.current;
    if (!group) return;

    if (focusLon != null && focusLat != null && !isInteractingRef.current) {
      const targetYaw = -((focusLon + 90) * Math.PI) / 180;
      const targetPitch = Math.max(-0.55, Math.min(0.65, (focusLat * Math.PI) / 180));
      group.rotation.y +=
        Math.atan2(
          Math.sin(targetYaw - group.rotation.y),
          Math.cos(targetYaw - group.rotation.y)
        ) * 0.08;
      group.rotation.x += (targetPitch - group.rotation.x) * 0.08;
    } else if (shouldAutoRotate(spinning && !isInteractingRef.current, prefersReducedMotion)) {
      group.rotation.y += delta * 0.14;
    }
  });

  const cameraTarget: [number, number, number] = hasGlassOverlay ? [0.85, -0.02, 0] : [0, 0, 0];

  return (
    <>
      <ambientLight intensity={0.45} />
      <directionalLight position={[5, 4, 5]} intensity={1.3} color="#bae6fd" />
      <directionalLight position={[-5, -3, -4]} intensity={0.55} color="#6366f1" />

      <group ref={globeGroupRef} rotation={[0.26, initialYaw, 0]}>
        <AtmosphericGlobeShell palette={palette} mode={mode} />

        {dataset.arcs.map((arc, idx) => (
          <GreatCircleTrafficArc
            key={`${arc.sourceCode}-${arc.targetCode}`}
            arc={arc}
            index={idx}
            mode={mode}
            palette={palette}
            layerMode={layerMode}
            prefersReducedMotion={prefersReducedMotion}
          />
        ))}

        {dataset.nodes.map((node, idx) => (
          <PopBeaconMarker
            key={node.code}
            node={node}
            index={idx}
            mode={mode}
            showPillar={layerMode === "pillars"}
            prefersReducedMotion={prefersReducedMotion}
            onHover={onHoverNode}
            onSelect={onSelectNode}
          />
        ))}
      </group>

      <OrbitControls
        target={cameraTarget}
        enableDamping
        dampingFactor={0.07}
        enablePan={false}
        minDistance={3.3}
        maxDistance={7.8}
        onStart={() => {
          isInteractingRef.current = true;
        }}
        onEnd={() => {
          isInteractingRef.current = false;
        }}
      />
    </>
  );
}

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
  const cleanupRef = useRef<(() => void) | null>(null);
  const [isWide, setIsWide] = useState(true);
  const [hoveredNode, setHoveredNode] = useState<{
    name: string;
    code: string;
    count: number;
    pct: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateSize = () => setIsWide(el.clientWidth >= 620);
    updateSize();
    const obs = new ResizeObserver(updateSize);
    obs.observe(el);
    return () => {
      obs.disconnect();
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const dataset = useMemo(
    () => buildDeckGeoDatasets(points, mode, palette, selectedCountry),
    [points, mode, palette, selectedCountry]
  );

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[380px] sm:h-[420px] rounded-2xl overflow-hidden bg-gradient-to-br from-zinc-950 via-[#070b14] to-zinc-950 border border-zinc-800/90"
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          background:
            mode === "errors"
              ? "radial-gradient(circle at 34% 50%, rgba(245, 158, 11, 0.16), transparent 62%)"
              : "radial-gradient(circle at 34% 50%, rgba(56, 189, 248, 0.16), transparent 62%)",
        }}
      />

      {/* Single persistent WebGL2 Canvas across 3D Pillars, Arcs & Hex Density (zero context teardown/removeChild glitches) */}
      <Canvas
        dpr={[1, 2]}
        camera={{ position: [0, 0.25, 5.85], fov: 39 }}
        gl={{ antialias: true, powerPreference: "high-performance", alpha: true }}
        onCreated={({ gl }) => {
          cleanupRef.current?.();
          const canvas = gl.domElement;
          const handleContextLost = (event: Event) => {
            event.preventDefault();
            onWebGlError?.();
          };
          canvas.addEventListener("webglcontextlost", handleContextLost);
          cleanupRef.current = () => {
            canvas.removeEventListener("webglcontextlost", handleContextLost);
          };
        }}
      >
        {layerMode === "heatmap" ? (
          <HexDensityMap3D
            dataset={dataset}
            mode={mode}
            palette={palette}
            hasGlassOverlay={isWide}
            onHoverNode={(node) => {
              onHoverCountry?.(node?.code ?? null);
              if (!node) setHoveredNode(null);
              else setHoveredNode({ name: node.name, code: node.code, count: node.count, pct: node.pct });
            }}
            onSelectNode={(node) => {
              onSelectCountry?.(node.isSelected ? null : node.code);
            }}
          />
        ) : (
          <GlobeSceneContent
            dataset={dataset}
            mode={mode}
            layerMode={layerMode}
            palette={palette}
            focusLon={focusLon}
            focusLat={focusLat}
            spinning={spinning}
            prefersReducedMotion={prefersReducedMotion}
            hasGlassOverlay={isWide}
            onHoverNode={(node) => {
              onHoverCountry?.(node?.code ?? null);
              if (!node) setHoveredNode(null);
              else setHoveredNode({ name: node.name, code: node.code, count: node.count, pct: node.pct });
            }}
            onSelectNode={(node) => {
              onSelectCountry?.(node.isSelected ? null : node.code);
            }}
          />
        )}
      </Canvas>

      {hoveredNode && (
        <div
          style={{ left: 16, bottom: 16 }}
          className="pointer-events-none absolute z-20 px-3 py-1.5 rounded-xl bg-zinc-950/90 backdrop-blur-md border border-zinc-700/80 shadow-2xl text-[11px] font-mono text-white whitespace-nowrap"
        >
          <span className="font-bold">{hoveredNode.name}</span>{" "}
          <span className="text-zinc-400">({hoveredNode.code})</span>:{" "}
          <span className={mode === "errors" ? "text-amber-300" : "text-cyan-300"}>
            {hoveredNode.count.toLocaleString()} ({hoveredNode.pct}%)
          </span>
        </div>
      )}
    </div>
  );
}
