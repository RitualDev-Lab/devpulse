"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, Line, OrbitControls, Sparkles } from "@react-three/drei";
import * as THREE from "three";
import { shouldAutoRotate, type DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import type { Graph3DDataset, Graph3DEdge, Graph3DNode } from "@/lib/charts/three-graph";

function EdgePulseStream({
  edge,
  start,
  end,
  highlighted,
  prefersReducedMotion,
}: {
  edge: Graph3DEdge;
  start: [number, number, number];
  end: [number, number, number];
  highlighted: boolean;
  prefersReducedMotion: boolean;
}) {
  const pulseRef = useRef<THREE.Mesh>(null);
  const offsetRef = useRef((edge.id.length * 0.17) % 1);

  useFrame((_, delta) => {
    const mesh = pulseRef.current;
    if (!mesh || prefersReducedMotion) return;
    offsetRef.current = (offsetRef.current + delta * edge.pulseSpeed * 0.45) % 1;
    const t = offsetRef.current;
    mesh.position.set(
      start[0] + (end[0] - start[0]) * t,
      start[1] + (end[1] - start[1]) * t,
      start[2] + (end[2] - start[2]) * t
    );
  });

  return (
    <group>
      <Line
        points={[start, end]}
        color={edge.color}
        transparent
        opacity={highlighted ? 0.85 : 0.34}
        lineWidth={highlighted ? 2.1 : 1.1}
      />
      {!prefersReducedMotion && (
        <mesh ref={pulseRef} position={start}>
          <sphereGeometry args={[highlighted ? 0.07 : 0.045, 10, 10]} />
          <meshBasicMaterial color={edge.color} />
        </mesh>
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

  useFrame((_, delta) => {
    if (groupRef.current) {
      const targetScale = isSelected ? 1.25 : isHovered ? 1.16 : 1.0;
      groupRef.current.scale.lerp(
        new THREE.Vector3(targetScale, targetScale, targetScale),
        0.16
      );
      if (!prefersReducedMotion && (node.role === "hub" || node.role === "shield")) {
        groupRef.current.rotation.y += delta * 0.45;
      }
    }
    if (haloRef.current && !prefersReducedMotion) {
      haloRef.current.rotation.z += delta * 0.6;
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
    return <sphereGeometry args={[node.radius, 20, 20]} />;
  };

  const displayLabel = showLabel || isSelected || isHovered || node.role === "hub";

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
        <mesh>
          {renderGeometry()}
          <meshStandardMaterial
            color={node.color}
            emissive={node.color}
            emissiveIntensity={isSelected || isHovered ? 0.85 : node.status === "error" ? 0.65 : 0.35}
            roughness={0.25}
            metalness={0.55}
          />
        </mesh>

        {(node.role === "hub" || isSelected || node.status === "error") && (
          <mesh ref={haloRef} rotation={[Math.PI / 2.6, 0, 0]}>
            <torusGeometry args={[node.radius * 1.48, 0.018, 12, 36]} />
            <meshBasicMaterial
              color={node.status === "error" ? "#fb7185" : node.color}
              transparent
              opacity={0.75}
            />
          </mesh>
        )}
      </group>

      {displayLabel && (
        <Html
          center
          distanceFactor={9}
          position={[0, node.radius + 0.32, 0]}
          style={{ pointerEvents: "none" }}
        >
          <div
            className={`px-2 py-0.5 rounded-md border text-[10px] font-mono whitespace-nowrap shadow-lg backdrop-blur-md ${
              isSelected || isHovered
                ? "bg-zinc-950/95 border-cyan-400/70 text-white"
                : "bg-zinc-950/80 border-zinc-700/80 text-zinc-200"
            }`}
          >
            {node.label}
          </div>
        </Html>
      )}
    </group>
  );
}

function OrbitalGridRing({ color }: { color: string }) {
  return (
    <group rotation={[Math.PI / 2, 0, 0]}>
      <mesh>
        <ringGeometry args={[3.95, 4.0, 64]} />
        <meshBasicMaterial color={color} transparent opacity={0.14} side={THREE.DoubleSide} />
      </mesh>
      <mesh>
        <ringGeometry args={[2.15, 2.18, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0.1} side={THREE.DoubleSide} />
      </mesh>
    </group>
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
    <div className="relative w-full h-[320px] rounded-xl overflow-hidden bg-zinc-950 border border-zinc-800/90">
      <Canvas
        dpr={[1, 2]}
        camera={{ position: [0, 2.4, 7.6], fov: 46 }}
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
        <fog attach="fog" args={[palette.bg, 8.5, 19]} />

        <ambientLight intensity={0.65} />
        <pointLight position={[6, 7, 6]} intensity={1.8} color={palette.accent} />
        <pointLight position={[-6, -4, -5]} intensity={1.1} color={palette.series[1]} />

        {!prefersReducedMotion && (
          <Sparkles
            count={45}
            scale={10}
            size={1.4}
            speed={0.25}
            opacity={0.35}
            color={palette.series[1]}
          />
        )}

        <OrbitalGridRing color={palette.accent} />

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
          maxDistance={14}
          autoRotate={shouldAutoRotate(autoRotate && !hoveredId, prefersReducedMotion)}
          autoRotateSpeed={0.85}
        />
      </Canvas>
    </div>
  );
}
