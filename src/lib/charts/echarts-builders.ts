import type { EChartsCoreOption } from "echarts";
import type { DevPulseVizPalette } from "@/lib/charts/viz-runtime";
import type { SbomPackageEntry } from "@/lib/security/sbom";
import type { AggregatedMcpToolMetric } from "@/lib/integrations/mcp-analytics";
import type { NpmStats } from "@/lib/integrations/npm";
import type { PyPiStats } from "@/lib/integrations/pypi";
import type { RustCrateStats } from "@/lib/integrations/crates";
import type { GoModuleStats } from "@/lib/integrations/go";
import type { DockerRepoStats } from "@/lib/integrations/docker";
import type { VsCodeStats } from "@/lib/integrations/vscode";
import type { ExtraPackageSnapshot } from "@/lib/integrations/registry-adapter";

export interface BuiltEChartSpec {
  option: EChartsCoreOption;
  hasData: boolean;
}

export interface FunnelStepInput {
  event: string;
  users: number;
  conversionFromPrevious: number | null;
  conversionFromStart: number | null;
}

/**
 * Builds an ECharts Sankey diagram mapping step-to-step user conversions and drop-offs.
 */
export function buildFunnelSankeyOption(
  funnel: FunnelStepInput[],
  palette: DevPulseVizPalette
): BuiltEChartSpec {
  if (funnel.length < 2 || funnel.every((s) => s.users <= 0)) {
    return { option: {}, hasData: false };
  }

  const nodes: Array<{ name: string; itemStyle?: { color: string } }> = [];
  const links: Array<{ source: string; target: string; value: number }> = [];
  const addedNodes = new Set<string>();

  const ensureNode = (name: string, color: string) => {
    if (addedNodes.has(name)) return;
    addedNodes.add(name);
    nodes.push({ name, itemStyle: { color } });
  };

  for (let i = 0; i < funnel.length; i++) {
    const cur = funnel[i];
    const stepLabel = `${i + 1}. ${cur.event}`;
    ensureNode(stepLabel, palette.series[i % palette.series.length]);

    if (i < funnel.length - 1) {
      const next = funnel[i + 1];
      const nextLabel = `${i + 2}. ${next.event}`;
      ensureNode(nextLabel, palette.series[(i + 1) % palette.series.length]);

      const progressed = Math.max(0, Math.min(cur.users, next.users));
      if (progressed > 0) {
        links.push({ source: stepLabel, target: nextLabel, value: progressed });
      }
      const dropped = Math.max(0, cur.users - progressed);
      if (dropped > 0) {
        const dropLabel = `Dropped after step ${i + 1}`;
        ensureNode(dropLabel, palette.warning);
        links.push({ source: stepLabel, target: dropLabel, value: dropped });
      }
    }
  }

  return {
    hasData: links.length > 0,
    option: {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "item",
        triggerOn: "mousemove",
        backgroundColor: "#09090b",
        borderColor: palette.border,
        textStyle: { color: palette.textPrimary, fontSize: 11 },
      },
      series: [
        {
          type: "sankey",
          left: 10,
          right: 175,
          top: 12,
          bottom: 12,
          nodeGap: 14,
          emphasis: { focus: "adjacency" },
          lineStyle: { color: "gradient", curveness: 0.45, opacity: 0.45 },
          label: { color: palette.textPrimary, fontSize: 11, fontFamily: "monospace" },
          data: nodes,
          links,
        },
      ],
    },
  };
}

export interface PackageEcosystemInput {
  npmPackage?: string | null;
  pypiPackage?: string | null;
  rustCrate?: string | null;
  goModule?: string | null;
  dockerImage?: string | null;
  vscodeExtension?: string | null;
  npmStats?: NpmStats | null;
  pypiStats?: PyPiStats | null;
  rustStats?: RustCrateStats | null;
  goStats?: GoModuleStats | null;
  dockerStats?: DockerRepoStats | null;
  vscodeStats?: VsCodeStats | null;
  extraPackages?: ExtraPackageSnapshot[];
}

interface HierarchyNode {
  name: string;
  value?: number;
  itemStyle?: { color?: string };
  children?: HierarchyNode[];
}

/**
 * Builds an ECharts Sunburst or Treemap showing package adoption across ecosystems & versions.
 */
export function buildPackageEcosystemHierarchyOption(
  input: PackageEcosystemInput,
  mode: "treemap" | "sunburst",
  palette: DevPulseVizPalette
): BuiltEChartSpec {
  const children: HierarchyNode[] = [];

  if (input.npmPackage && input.npmStats) {
    const val = Math.max(1, input.npmStats.downloadsLastMonth || input.npmStats.downloadsLastWeek || 1);
    children.push({
      name: `npm (${input.npmPackage})`,
      value: val,
      itemStyle: { color: palette.danger },
      children: [{ name: input.npmPackage, value: val }],
    });
  }

  if (input.pypiPackage && input.pypiStats) {
    const pyTotal = Math.max(1, input.pypiStats.downloadsLastMonth || input.pypiStats.downloadsLastWeek || 1);
    const pyVersions = (input.pypiStats.pythonVersions || [])
      .filter((v) => v.downloads > 0)
      .slice(0, 5)
      .map((v) => ({ name: `Python ${v.version}`, value: v.downloads }));
    children.push({
      name: `PyPI (${input.pypiPackage})`,
      value: pyTotal,
      itemStyle: { color: palette.series[0] },
      children: pyVersions.length > 0 ? pyVersions : [{ name: input.pypiPackage, value: pyTotal }],
    });
  }

  if (input.rustCrate && input.rustStats) {
    const total = Math.max(1, input.rustStats.recentDownloads || input.rustStats.totalDownloads || 1);
    const vers = (input.rustStats.versionDownloads?.totals || [])
      .filter((v) => v.downloads > 0)
      .slice(0, 5)
      .map((v) => ({ name: `${input.rustCrate}@${v.version}`, value: v.downloads }));
    children.push({
      name: `Crates (${input.rustCrate})`,
      value: total,
      itemStyle: { color: palette.warning },
      children: vers.length > 0 ? vers : [{ name: input.rustCrate, value: total }],
    });
  }

  if (input.dockerImage && input.dockerStats) {
    const val = Math.max(1, input.dockerStats.pullCount || 1);
    children.push({
      name: `Docker (${input.dockerImage})`,
      value: val,
      itemStyle: { color: palette.series[1] },
      children: [{ name: input.dockerImage, value: val }],
    });
  }

  if (input.vscodeExtension && input.vscodeStats) {
    const val = Math.max(1, input.vscodeStats.installs || 1);
    children.push({
      name: `VS Code (${input.vscodeExtension})`,
      value: val,
      itemStyle: { color: palette.series[3] },
      children: [{ name: input.vscodeExtension, value: val }],
    });
  }

  if (input.goModule && input.goStats) {
    const val = Math.max(1, input.goStats.versionCount || 1);
    children.push({
      name: `Go (${input.goModule})`,
      value: val,
      itemStyle: { color: palette.success },
      children: [{ name: input.goModule, value: val }],
    });
  }

  for (const extra of input.extraPackages || []) {
    const val = Math.max(1, extra.metricValue ?? 1);
    children.push({
      name: `${extra.provider}: ${extra.identifier}`,
      value: val,
      itemStyle: { color: palette.series[2] },
      children: [{ name: extra.identifier, value: val }],
    });
  }

  if (children.length === 0) {
    return { option: {}, hasData: false };
  }

  const series =
    mode === "sunburst"
      ? [
          {
            type: "sunburst",
            radius: ["16%", "88%"],
            sort: undefined,
            emphasis: { focus: "ancestor" },
            data: children,
            levels: [
              {},
              {
                r0: "18%",
                r: "52%",
                label: { rotate: 0, color: palette.textPrimary, fontSize: 10, minAngle: 20 },
              },
              {
                r0: "52%",
                r: "88%",
                label: { rotate: "tangential", color: palette.textPrimary, fontSize: 10, minAngle: 22 },
              },
            ],
            itemStyle: { borderColor: palette.bg, borderWidth: 2, borderRadius: 4 },
          },
        ]
      : [
          {
            type: "treemap",
            roam: false,
            nodeClick: false,
            breadcrumb: { show: false },
            label: {
              show: true,
              position: "inside",
              color: "#ffffff",
              fontSize: 12,
              fontWeight: "bold",
              fontFamily: "monospace",
              formatter: "{b}\n{c}",
            },
            itemStyle: { borderColor: palette.bg, borderWidth: 2, gapWidth: 2 },
            data: children,
          },
        ];

  return {
    hasData: true,
    option: {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "item",
        backgroundColor: "#09090b",
        borderColor: palette.border,
        textStyle: { color: palette.textPrimary, fontSize: 11 },
      },
      series,
    },
  };
}

/**
 * Builds an ECharts Sunburst breaking down SBOM inventory by Ecosystem -> Package -> CVE Severity.
 */
export function buildSbomSunburstOption(
  packages: SbomPackageEntry[],
  palette: DevPulseVizPalette
): BuiltEChartSpec {
  if (packages.length === 0) {
    return { option: {}, hasData: false };
  }

  const byEcosystem = new Map<string, HierarchyNode[]>();

  for (const pkg of packages.slice(0, 40)) {
    const eco = (pkg.ecosystem || "OTHER").toUpperCase();
    const list = byEcosystem.get(eco) || [];
    const vulnCount = pkg.vulnerabilities.length;
    const hasCritical = pkg.vulnerabilities.some(
      (v) => v.severity === "CRITICAL" || v.severity === "HIGH"
    );
    const hasMed = pkg.vulnerabilities.some((v) => v.severity === "MEDIUM");

    const leafChildren: HierarchyNode[] =
      vulnCount > 0
        ? pkg.vulnerabilities.slice(0, 8).map((v) => ({
            name: `${v.id} (${v.severity})`,
            value: v.severity === "CRITICAL" ? 4 : v.severity === "HIGH" ? 3 : 2,
            itemStyle: {
              color:
                v.severity === "CRITICAL" || v.severity === "HIGH"
                  ? palette.danger
                  : palette.warning,
            },
          }))
        : [
            {
              name: "Clean (0 CVEs)",
              value: 1,
              itemStyle: { color: palette.success },
            },
          ];

    list.push({
      name: pkg.packageName,
      itemStyle: {
        color: hasCritical ? palette.danger : hasMed ? palette.warning : palette.series[1],
      },
      children: leafChildren,
    });
    byEcosystem.set(eco, list);
  }

  const data: HierarchyNode[] = Array.from(byEcosystem.entries()).map(([eco, pkgs], idx) => ({
    name: eco,
    itemStyle: { color: palette.series[idx % palette.series.length] },
    children: pkgs,
  }));

  return {
    hasData: true,
    option: {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "item",
        backgroundColor: "#09090b",
        borderColor: palette.border,
        textStyle: { color: palette.textPrimary, fontSize: 11 },
      },
      series: [
        {
          type: "sunburst",
          radius: ["16%", "88%"],
          data,
          itemStyle: { borderColor: palette.bg, borderWidth: 2, borderRadius: 4 },
          levels: [
            {},
            {
              r0: "16%",
              r: "42%",
              label: { rotate: 0, color: palette.textPrimary, fontSize: 10, minAngle: 20 },
            },
            {
              r0: "42%",
              r: "72%",
              label: { rotate: "tangential", color: palette.textPrimary, fontSize: 10, minAngle: 18 },
            },
            {
              r0: "72%",
              r: "88%",
              label: { position: "outside", padding: 3, color: palette.textMuted, fontSize: 9, minAngle: 22 },
            },
          ],
          label: {
            color: palette.textPrimary,
            fontSize: 10,
            minAngle: 20,
            formatter: (params: { name?: string }) => {
              const name = params.name || "";
              return name.length > 16 ? `${name.slice(0, 14)}…` : name;
            },
          },
        },
      ],
    },
  };
}

/**
 * Builds an ECharts GL `scatter3D` plot comparing MCP tools across
 * Latency (p50 ms) × Estimated Tokens × Cost (USD).
 */
export function buildMcpScatter3DOption(
  tools: AggregatedMcpToolMetric[],
  palette: DevPulseVizPalette
): BuiltEChartSpec {
  const activeTools = tools.filter((t) => t.calls > 0 || t.estimatedTokens > 0);
  if (activeTools.length === 0) {
    return { option: {}, hasData: false };
  }

  const maxCalls = Math.max(1, ...activeTools.map((t) => t.calls));

  return {
    hasData: true,
    option: {
      backgroundColor: "transparent",
      tooltip: {
        backgroundColor: "#09090b",
        borderColor: palette.border,
        textStyle: { color: palette.textPrimary, fontSize: 11 },
        formatter: (params: { value?: [number, number, number, string, number, number] }) => {
          const v = params.value;
          if (!v) return "";
          return `<b>${v[3]}</b><br/>p50 Latency: ${v[0]}ms<br/>Tokens: ${v[1].toLocaleString()}<br/>Cost: $${v[2].toFixed(4)}<br/>Calls: ${v[4]} (Err: ${v[5]}%)`;
        },
      },
      xAxis3D: {
        name: "p50 (ms)",
        type: "value",
        nameTextStyle: { color: palette.textMuted, fontSize: 10 },
        axisLabel: { color: palette.textMuted, fontSize: 9 },
        axisLine: { lineStyle: { color: palette.axisLine } },
        splitLine: { lineStyle: { color: palette.gridLine } },
      },
      yAxis3D: {
        name: "Tokens",
        type: "value",
        nameTextStyle: { color: palette.textMuted, fontSize: 10 },
        axisLabel: { color: palette.textMuted, fontSize: 9 },
        axisLine: { lineStyle: { color: palette.axisLine } },
        splitLine: { lineStyle: { color: palette.gridLine } },
      },
      zAxis3D: {
        name: "Cost ($)",
        type: "value",
        nameTextStyle: { color: palette.textMuted, fontSize: 10 },
        axisLabel: { color: palette.textMuted, fontSize: 9 },
        axisLine: { lineStyle: { color: palette.axisLine } },
        splitLine: { lineStyle: { color: palette.gridLine } },
      },
      grid3D: {
        boxWidth: 110,
        boxDepth: 85,
        boxHeight: 75,
        viewControl: { autoRotate: true, autoRotateSpeed: 8, distance: 215 },
        light: { main: { intensity: 1.2 }, ambient: { intensity: 0.45 } },
      },
      series: [
        {
          type: "scatter3D",
          symbolSize: (val: number[]) => Math.max(10, Math.min(28, 10 + ((val[4] || 1) / maxCalls) * 18)),
          itemStyle: {
            color: (params: { value?: number[] }) => {
              const errRate = params.value?.[5] ?? 0;
              return errRate >= 10
                ? palette.danger
                : errRate > 0
                  ? palette.warning
                  : palette.series[1];
            },
            opacity: 0.9,
          },
          data: activeTools.map((t) => [
            t.p50DurationMs,
            t.estimatedTokens,
            Number(t.estimatedCostUsd.toFixed(4)),
            t.toolName,
            t.calls,
            t.errorRatePercent,
          ]),
        },
      ],
    },
  };
}

export interface DailyCohortPoint {
  date: string;
  web: number;
  appCli: number;
  total?: number;
}

/**
 * Builds an ECharts GL `bar3D` histogram plotting Daily Web vs App/CLI active hits over time.
 */
export function buildTrafficBar3DOption(
  cohorts: DailyCohortPoint[],
  palette: DevPulseVizPalette
): BuiltEChartSpec {
  const recent = cohorts.slice(-14);
  if (recent.length === 0 || recent.every((d) => d.web === 0 && d.appCli === 0)) {
    return { option: {}, hasData: false };
  }

  const dates = recent.map((d) => (d.date.length > 5 ? d.date.slice(5) : d.date));
  const channels = ["Web", "App / CLI"];
  const bars: Array<[number, number, number]> = [];

  recent.forEach((d, xIdx) => {
    bars.push([xIdx, 0, Math.max(0, d.web)]);
    bars.push([xIdx, 1, Math.max(0, d.appCli)]);
  });

  const maxVal = Math.max(1, ...bars.map((b) => b[2]));

  return {
    hasData: true,
    option: {
      backgroundColor: "transparent",
      tooltip: {
        backgroundColor: "#09090b",
        borderColor: palette.border,
        textStyle: { color: palette.textPrimary, fontSize: 11 },
        formatter: (params: { value?: [number, number, number] }) => {
          const v = params.value;
          if (!v) return "";
          return `${dates[v[0]] || ""} · ${channels[v[1]] || ""}: <b>${v[2].toLocaleString()}</b>`;
        },
      },
      visualMap: {
        show: false,
        max: maxVal,
        inRange: {
          color: [palette.series[0], palette.series[1], palette.success],
        },
      },
      xAxis3D: {
        type: "category",
        name: "Date",
        data: dates,
        nameTextStyle: { color: palette.textMuted, fontSize: 10 },
        axisLabel: { color: palette.textMuted, fontSize: 9 },
        axisLine: { lineStyle: { color: palette.axisLine } },
      },
      yAxis3D: {
        type: "category",
        name: "Channel",
        data: channels,
        nameTextStyle: { color: palette.textMuted, fontSize: 10 },
        axisLabel: { color: palette.textMuted, fontSize: 9 },
        axisLine: { lineStyle: { color: palette.axisLine } },
      },
      zAxis3D: {
        type: "value",
        name: "Hits",
        nameTextStyle: { color: palette.textMuted, fontSize: 10 },
        axisLabel: { color: palette.textMuted, fontSize: 9 },
        axisLine: { lineStyle: { color: palette.axisLine } },
        splitLine: { lineStyle: { color: palette.gridLine } },
      },
      grid3D: {
        boxWidth: 145,
        boxDepth: 48,
        boxHeight: 72,
        viewControl: { distance: 215, alpha: 24, beta: 32 },
        light: {
          main: { intensity: 1.25, shadow: false },
          ambient: { intensity: 0.4 },
        },
      },
      series: [
        {
          type: "bar3D",
          data: bars,
          shading: "lambert",
          itemStyle: { opacity: 0.92 },
        },
      ],
    },
  };
}

/**
 * 2D fallback chart for Daily Web vs App/CLI hits when WebGL2 or 3D mode is paused.
 */
export function buildTrafficBar2DOption(
  cohorts: DailyCohortPoint[],
  palette: DevPulseVizPalette
): BuiltEChartSpec {
  const recent = cohorts.slice(-14);
  if (recent.length === 0 || recent.every((d) => d.web === 0 && d.appCli === 0)) {
    return { option: {}, hasData: false };
  }

  const dates = recent.map((d) => (d.date.length > 5 ? d.date.slice(5) : d.date));

  return {
    hasData: true,
    option: {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: "#09090b",
        borderColor: palette.border,
        textStyle: { color: palette.textPrimary, fontSize: 11 },
      },
      legend: {
        top: 2,
        right: 8,
        textStyle: { color: palette.textMuted, fontSize: 10 },
      },
      grid: { left: 42, right: 16, top: 30, bottom: 26 },
      xAxis: {
        type: "category",
        data: dates,
        axisLabel: { color: palette.textMuted, fontSize: 10 },
        axisLine: { lineStyle: { color: palette.axisLine } },
      },
      yAxis: {
        type: "value",
        axisLabel: { color: palette.textMuted, fontSize: 10 },
        splitLine: { lineStyle: { color: palette.gridLine } },
      },
      series: [
        {
          name: "Web",
          type: "bar",
          stack: "hits",
          data: recent.map((d) => Math.max(0, d.web)),
          itemStyle: { color: palette.series[1], borderRadius: [0, 0, 2, 2] },
        },
        {
          name: "App / CLI",
          type: "bar",
          stack: "hits",
          data: recent.map((d) => Math.max(0, d.appCli)),
          itemStyle: { color: palette.series[0], borderRadius: [3, 3, 0, 0] },
        },
      ],
    },
  };
}
