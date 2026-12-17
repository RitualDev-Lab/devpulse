"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, OrbitControls, Sparkles } from "@react-three/drei";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { shouldAutoRotate, type DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import type { Graph3DDataset, Graph3DEdge, Graph3DNode } from "@/lib/charts/three-graph";

const RADAR_VERTEX_SHADER = `
  varying vec2 vLocalPos;
  void main() {
    vLocalPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RADAR_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uTime;
  varying vec2 vLocalPos;
  void main() {
    float r = length(vLocalPos);
    if (r > 4.8) discard;

    float radialFade = 1.0 - smoothstep(3.2, 4.8, r);
    float ring1 = smoothstep(0.032, 0.0, abs(r - 1.55));
    float ring2 = smoothstep(0.032, 0.0, abs(r - 2.85));
    float ring3 = smoothstep(0.04, 0.0, abs(r - 4.15));

    float angle = atan(vLocalPos.y, vLocalPos.x);
    float sector = mod(angle + 3.14159265, 6.2831853);
    float tickStep10 = abs(fract(angle / 0.1745329 + 0.5) - 0.5) * 0.1745329 * r;
    float minorTicks = smoothstep(0.025, 0.0, tickStep10) * step(3.98, r) * (1.0 - step(4.15, r));

    float tickStep45 = abs(fract(angle / 0.785398 + 0.5) - 0.5) * 0.785398 * r;
    float majorTicks = smoothstep(0.032, 0.0, tickStep45) * step(2.65, r) * (1.0 - step(4.25, r));

    float axisX = smoothstep(0.018, 0.0, abs(vLocalPos.y)) * 0.25;
    float axisY = smoothstep(0.018, 0.0, abs(vLocalPos.x)) * 0.25;

    float sweepAngle = mod(-uTime * 0.45, 6.2831853);
    float diffAngle = mod(sector - sweepAngle + 6.2831853, 6.2831853);
    float sweepGlow = exp(-diffAngle * 4.5) * 0.14 * step(0.35, r);

    float intensity = (ring1 * 0.34 + ring2 * 0.28 + ring3 * 0.42 + minorTicks * 0.35 + majorTicks * 0.5 + axisX + axisY + sweepGlow) * radialFade;
    gl_FragColor = vec4(uColor, clamp(intensity, 0.0, 0.68));
  }
`;

const NODE_AURA_VERTEX_SHADER = `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const NODE_AURA_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float rim = pow(clamp(0.75 - dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0), 2.4);
    gl_FragColor = vec4(uColor * 1.4, rim * uIntensity);
  }
`;

const EDGE_TUBE_VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const EDGE_TUBE_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uOpacity;
  uniform float uReverseFlow;
  varying vec2 vUv;
  void main() {
    float pos = mix(vUv.x, 1.0 - vUv.x, uReverseFlow);
    float head = fract(uTime * uSpeed);
    float dist = abs(pos - head);
    dist = min(dist, 1.0 - dist);
    float wave = exp(-dist * 12.0);
    float endFade = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x));
    vec3 color = uColor * (0.9 + wave * 1.35);
    float alpha = endFade * (uOpacity * 0.42 + wave * 0.62);
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

const ROLE_BADGE_MAP: Record<Graph3DNode["role"], { tag: string; tint: string }> = {
  hub: { tag: "GATEWAY", tint: "text-indigo-300 border-indigo-400/50" },
  shield: { tag: "GUARD", tint: "text-emerald-300 border-emerald-400/50" },
  service: { tag: "API", tint: "text-cyan-300 border-cyan-400/50" },
  dependency: { tag: "STORE", tint: "text-purple-300 border-purple-400/50" },
  span: { tag: "SPAN", tint: "text-sky-300 border-sky-400/50" },
  tool: { tag: "MCP", tint: "text-amber-300 border-amber-400/50" },
};

function TopologyBloomPass({
  enabled,
}: {
  enabled: boolean;
}) {
  const { gl, scene, camera, size } = useThree();
  const composerRef = useRef<EffectComposer | null>(null);

  useEffect(() => {
    if (!enabled) return;

    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.08;

    const composer = new EffectComposer(gl);
    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(size.width, size.height),
      0.62,
      0.48,
      0.56
    );
    const outputPass = new OutputPass();

    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);
    composerRef.current = composer;

    return () => {
      composerRef.current = null;
      bloomPass.dispose();
      renderPass.dispose();
      outputPass.dispose();
      composer.dispose();
    };
  }, [enabled, gl, scene, camera, size.width, size.height]);

  useFrame(() => {
    if (enabled && composerRef.current) {
      composerRef.current.render();
    }
  }, 1);

  return null;
}

function EdgePulseStream({
  edge,
  start,
  end,
  fromRole,
  highlighted,
  prefersReducedMotion,
}: {
  edge: Graph3DEdge;
  start: [number, number, number];
  end: [number, number, number];
  fromRole?: Graph3DNode["role"];
  highlighted: boolean;
  prefersReducedMotion: boolean;
}) {
  const packet1Ref = useRef<THREE.Mesh>(null);
  const packet2Ref = useRef<THREE.Mesh>(null);
  const shaderRef = useRef<THREE.ShaderMaterial>(null);

  // Pull packets inward toward central hub when edge originates at hub
  const reverseFlow = fromRole === "hub";
  const speed = edge.pulseSpeed * 0.42;

  const { curve, geometry } = useMemo(() => {
    const vStart = new THREE.Vector3(...start);
    const vEnd = new THREE.Vector3(...end);
    const mid = vStart.clone().add(vEnd).multiplyScalar(0.5);
    const dir = vEnd.clone().sub(vStart);
    const perp = new THREE.Vector3(-dir.z, 0.35, dir.x);
    if (perp.lengthSq() > 0.001) perp.normalize();
    const archHeight = Math.min(0.85, Math.max(0.28, dir.length() * 0.24));
    const control = mid.add(perp.multiplyScalar(archHeight * 0.55));
    control.y += archHeight * 0.72;

    const bezier = new THREE.QuadraticBezierCurve3(vStart, control, vEnd);
    const geom = new THREE.TubeGeometry(bezier, 28, highlighted ? 0.022 : 0.013, 8, false);
    return { curve: bezier, geometry: geom };
  }, [start, end, highlighted]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  const uniforms = useMemo(
    () => ({
      uColor: { value: new THREE.Color(edge.color) },
      uTime: { value: (edge.id.length * 0.17) % 1 },
      uSpeed: { value: speed },
      uOpacity: { value: highlighted ? 1.0 : 0.72 },
      uReverseFlow: { value: reverseFlow ? 1.0 : 0.0 },
    }),
    [edge.color, edge.id.length, speed, highlighted, reverseFlow]
  );

  useFrame(({ clock }) => {
    const tElapsed = prefersReducedMotion ? 0.35 : clock.getElapsedTime();
    if (shaderRef.current) {
      shaderRef.current.uniforms.uTime.value = tElapsed + (edge.id.length * 0.17);
    }
    if (!prefersReducedMotion) {
      const rawT1 = (tElapsed * speed + (edge.id.length * 0.17)) % 1;
      const rawT2 = (rawT1 + 0.5) % 1;
      const t1 = reverseFlow ? 1 - rawT1 : rawT1;
      const t2 = reverseFlow ? 1 - rawT2 : rawT2;
      if (packet1Ref.current) curve.getPointAt(t1, packet1Ref.current.position);
      if (packet2Ref.current) curve.getPointAt(t2, packet2Ref.current.position);
    }
  });

  return (
    <group>
      <mesh geometry={geometry}>
        <shaderMaterial
          ref={shaderRef}
          vertexShader={EDGE_TUBE_VERTEX_SHADER}
          fragmentShader={EDGE_TUBE_FRAGMENT_SHADER}
          uniforms={uniforms}
          transparent
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>

      {!prefersReducedMotion && (
        <>
          <mesh ref={packet1Ref} position={reverseFlow ? end : start}>
            <sphereGeometry args={[highlighted ? 0.068 : 0.048, 12, 12]} />
            <meshBasicMaterial color={edge.color} toneMapped={false} />
          </mesh>
          <mesh ref={packet2Ref} position={reverseFlow ? end : start}>
            <sphereGeometry args={[highlighted ? 0.05 : 0.036, 10, 10]} />
            <meshBasicMaterial color="#ffffff" toneMapped={false} />
          </mesh>
        </>
      )}
    </group>
  );
}

function GraphNodeMesh({
  node,
  isSelected,
  isHovered,
  showLabel,
  prefersReducedMotion,
  onSelect,
  onHover,
}: {
  node: Graph3DNode;
  isSelected: boolean;
  isHovered: boolean;
  showLabel: boolean;
  prefersReducedMotion: boolean;
  onSelect: (node: Graph3DNode) => void;
  onHover: (id: string | null) => void;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const haloRef = useRef<THREE.Mesh>(null);
  const outerRingRef = useRef<THREE.Mesh>(null);

  const auraUniforms = useMemo(
    () => ({
      uColor: { value: new THREE.Color(node.status === "error" ? "#fb7185" : node.color) },
      uIntensity: {
        value: isSelected || isHovered ? 0.95 : node.role === "hub" ? 0.8 : 0.55,
      },
    }),
    [node.color, node.status, node.role, isSelected, isHovered]
  );

  useFrame((_, delta) => {
    if (groupRef.current) {
      const targetScale = isSelected ? 1.24 : isHovered ? 1.15 : 1.0;
      groupRef.current.scale.lerp(
        new THREE.Vector3(targetScale, targetScale, targetScale),
        0.16
      );
      if (!prefersReducedMotion && (node.role === "hub" || node.role === "shield")) {
        groupRef.current.rotation.y += delta * 0.42;
      }
    }
    if (haloRef.current && !prefersReducedMotion) {
      haloRef.current.rotation.z += delta * 0.55;
    }
    if (outerRingRef.current && !prefersReducedMotion) {
      outerRingRef.current.rotation.z -= delta * 0.32;
    }
  });

  const renderGeometry = () => {
    if (node.role === "hub") {
      return <icosahedronGeometry args={[node.radius, 1]} />;
    }
    if (node.role === "shield") {
      return <octahedronGeometry args={[node.radius, 0]} />;
    }
    if (node.role === "service") {
      return <dodecahedronGeometry args={[node.radius, 0]} />;
    }
    return <sphereGeometry args={[node.radius, 24, 24]} />;
  };

  // Show HUD badges for primary infrastructure roles even when "All Labels" is off
  const isPrimaryInfra =
    node.role === "hub" ||
    node.role === "shield" ||
    node.role === "service" ||
    node.role === "dependency" ||
    node.status !== "ok";
  const displayLabel = showLabel || isSelected || isHovered || isPrimaryInfra;
  const badgeMeta = ROLE_BADGE_MAP[node.role];

  return (
    <group position={node.position}>
      <group
        ref={groupRef}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover(node.id);
          if (typeof document !== "undefined") {
            document.body.style.cursor = "pointer";
          }
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onHover(null);
          if (typeof document !== "undefined") {
            document.body.style.cursor = "auto";
          }
        }}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(node);
        }}
      >
        {/* Glossy PBR physical outer shell with metallic sheen + clearcoat */}
        <mesh>
          {renderGeometry()}
          <meshPhysicalMaterial
            color={node.color}
            emissive={node.color}
            emissiveIntensity={
              isSelected || isHovered
                ? 1.55
                : node.status === "error"
                  ? 1.35
                  : node.role === "hub"
                    ? 1.15
                    : 0.72
            }
            metalness={0.68}
            roughness={0.18}
            clearcoat={0.95}
            clearcoatRoughness={0.12}
            toneMapped={false}
          />
        </mesh>

        {/* Inner radiant energy core */}
        <mesh>
          <sphereGeometry args={[node.radius * 0.44, 16, 16]} />
          <meshBasicMaterial color="#ffffff" toneMapped={false} transparent opacity={0.85} />
        </mesh>

        {/* Fresnel glow aura shell */}
        <mesh>
          <sphereGeometry args={[node.radius * 1.48, 24, 24]} />
          <shaderMaterial
            vertexShader={NODE_AURA_VERTEX_SHADER}
            fragmentShader={NODE_AURA_FRAGMENT_SHADER}
            uniforms={auraUniforms}
            side={THREE.BackSide}
            transparent
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </mesh>

        {/* Precision orbital halo rings */}
        {(node.role === "hub" || isSelected || node.status === "error") && (
          <>
            <mesh ref={haloRef} rotation={[Math.PI / 2.4, 0, 0]}>
              <torusGeometry args={[node.radius * 1.54, 0.018, 12, 48]} />
              <meshBasicMaterial
                color={node.status === "error" ? "#fb7185" : node.color}
                toneMapped={false}
                transparent
                opacity={0.82}
              />
            </mesh>
            {node.role === "hub" && (
              <mesh ref={outerRingRef} rotation={[-Math.PI / 3.2, 0.4, 0]}>
                <torusGeometry args={[node.radius * 1.92, 0.01, 10, 56]} />
                <meshBasicMaterial
                  color="#38bdf8"
                  transparent
                  opacity={0.45}
                />
              </mesh>
            )}
          </>
        )}
      </group>

      {displayLabel && (
        <Html
          center
          zIndexRange={[10, 0]}
          position={[0, node.radius + 0.34, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div className="flex flex-col items-center">
            <div
              className={`px-2 py-0.5 rounded-lg border text-[9.5px] font-mono whitespace-nowrap shadow-xl backdrop-blur-md flex items-center gap-1.5 ${
                isSelected || isHovered
                  ? "bg-zinc-950/95 border-cyan-400/80 text-white"
                  : "bg-zinc-950/85 border-zinc-700/80 text-zinc-100"
              }`}
            >
              <span
                className={`px-1 py-[1px] rounded border text-[8px] font-bold tracking-wider ${badgeMeta.tint}`}
              >
                {badgeMeta.tag}
              </span>
              <span className="max-w-[125px] truncate">{node.label}</span>
            </div>
            <div className="w-[1px] h-2 bg-gradient-to-b from-zinc-500/80 to-transparent" />
          </div>
        </Html>
      )}
    </group>
  );
}

function PrecisionRadarPlane({
  color,
  prefersReducedMotion,
}: {
  color: string;
  prefersReducedMotion: boolean;
}) {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const uniforms = useMemo(
    () => ({
      uColor: { value: new THREE.Color(color) },
      uTime: { value: 0 },
    }),
    [color]
  );

  useFrame(({ clock }) => {
    if (matRef.current && !prefersReducedMotion) {
      matRef.current.uniforms.uTime.value = clock.getElapsedTime();
    }
  });

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.08, 0]}>
      <circleGeometry args={[4.8, 96]} />
      <shaderMaterial
        ref={matRef}
        vertexShader={RADAR_VERTEX_SHADER}
        fragmentShader={RADAR_FRAGMENT_SHADER}
        uniforms={uniforms}
        transparent
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </mesh>
  );
}

export default function ThreeNodeGraphCanvas({
  dataset,
  palette,
  selectedNodeId,
  autoRotate,
  showAllLabels,
  prefersReducedMotion = false,
  onSelectNode,
  onWebGlError,
}: {
  dataset: Graph3DDataset;
  palette: DevPulseVizPalette;
  selectedNodeId?: string | null;
  autoRotate: boolean;
  showAllLabels: boolean;
  prefersReducedMotion?: boolean;
  onSelectNode?: (node: Graph3DNode) => void;
  onWebGlError?: () => void;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const nodeMap = useMemo(
    () => new Map(dataset.nodes.map((n) => [n.id, n])),
    [dataset.nodes]
  );

  return (
    <div className="relative w-full h-[380px] sm:h-[420px] rounded-2xl overflow-hidden bg-gradient-to-br from-zinc-950 via-[#080a16] to-zinc-950 border border-zinc-800/90">
      <div
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          background:
            "radial-gradient(circle at 50% 48%, rgba(99, 102, 241, 0.16), transparent 64%)",
        }}
      />

      <Canvas
        dpr={[1, 2]}
        camera={{ position: [0, 2.75, 8.6], fov: 42 }}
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
        <color attach="background" args={[palette.bg]} />
        <fog attach="fog" args={[palette.bg, 9.5, 20]} />

        <ambientLight intensity={0.45} />
        <pointLight position={[5, 6, 5]} intensity={2.2} color={palette.accent} />
        <pointLight position={[-5, -4, -5]} intensity={1.4} color={palette.series[1]} />
        <pointLight position={[0, 3, -4]} intensity={1.1} color={palette.success} />

        {!prefersReducedMotion && (
          <Sparkles
            count={48}
            scale={10}
            size={1.4}
            speed={0.22}
            opacity={0.32}
            color={palette.series[1]}
          />
        )}

        <PrecisionRadarPlane
          color={palette.accent}
          prefersReducedMotion={prefersReducedMotion}
        />

        {dataset.edges.map((edge) => {
          const from = nodeMap.get(edge.from);
          const to = nodeMap.get(edge.to);
          if (!from || !to) return null;
          const highlighted =
            edge.from === hoveredId ||
            edge.to === hoveredId ||
            edge.from === selectedNodeId ||
            edge.to === selectedNodeId;
          return (
            <EdgePulseStream
              key={edge.id}
              edge={edge}
              start={from.position}
              end={to.position}
              fromRole={from.role}
              highlighted={highlighted}
              prefersReducedMotion={prefersReducedMotion}
            />
          );
        })}

        {dataset.nodes.map((node) => (
          <GraphNodeMesh
            key={node.id}
            node={node}
            isSelected={selectedNodeId === node.id}
            isHovered={hoveredId === node.id}
            showLabel={showAllLabels}
            prefersReducedMotion={prefersReducedMotion}
            onSelect={(n) => onSelectNode?.(n)}
            onHover={setHoveredId}
          />
        ))}

        <OrbitControls
          enableDamping
          dampingFactor={0.07}
          minDistance={3.2}
          maxDistance={13.5}
          autoRotate={shouldAutoRotate(autoRotate && !hoveredId, prefersReducedMotion)}
          autoRotateSpeed={0.75}
        />

        <TopologyBloomPass enabled />
      </Canvas>
    </div>
  );
}
