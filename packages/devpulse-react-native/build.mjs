import fs from "node:fs";
import path from "node:path";

fs.mkdirSync("dist", { recursive: true });

function readSrc(file) {
  return fs.readFileSync(path.join("src", file), "utf8").replace(/\r\n/g, "\n");
}

function stripImports(code) {
  return code
    .replace(/^import\s+\{[\s\S]*?\}\s+from\s+["']\.\/[^"']+["'];?\s*/gm, "")
    .replace(/^import\s+[^;]+from\s+["']\.\/[^"']+["'];?\s*/gm, "");
}

const hermes = stripImports(readSrc("hermes.mjs")).replace(/^export\s+/gm, "");
const queue = stripImports(readSrc("offline-queue.mjs")).replace(/^export\s+/gm, "");
const device = stripImports(readSrc("device-context.mjs")).replace(/^export\s+/gm, "");
const entry = stripImports(readSrc("index.mjs"))
  .replace(/^export\s+\{[\s\S]*?\};?\s*$/gm, "")
  .replace(/^export\s+/gm, "");

const sharedBody = [
  "// Built by @ritualdev-lab/devpulse-react-native/build.mjs",
  hermes.trim(),
  queue.trim(),
  device.trim(),
  entry.trim(),
].join("\n\n");

const exportedNames = [
  "initDevPulseReactNative",
  "captureException",
  "captureMessage",
  "addBreadcrumb",
  "flushDevPulseQueue",
  "resetDevPulseReactNativeForTest",
  "collectReactNativeDeviceContext",
  "formatHermesFramesForEnvelope",
  "isHermesRuntime",
  "OfflineEnvelopeQueue",
  "parseHermesStackTrace",
];

fs.writeFileSync(
  path.join("dist", "index.mjs"),
  `${sharedBody}\n\nexport {\n  ${exportedNames.join(",\n  ")}\n};\n`,
  "utf8"
);

fs.writeFileSync(
  path.join("dist", "index.cjs"),
  `"use strict";\n\n${sharedBody}\n\nmodule.exports = {\n  ${exportedNames.join(",\n  ")}\n};\n`,
  "utf8"
);

fs.writeFileSync(
  path.join("dist", "index.d.ts"),
  `export interface HermesFrame {
  raw: string;
  functionName: string;
  filename: string;
  line: number;
  virtualOffset: number;
  instructionAddr: string | null;
  engine: "hermes" | "js";
}

export interface ReactNativeDeviceContext {
  platform: "react_native";
  jsEngine: string;
  hermesBytecodeVersion: number | string | null;
  expoSdkVersion: string | null;
  os: string;
  osVersion: string | null;
  deviceModel: string | null;
  appVersion: string | null;
  appBuild: string | null;
  networkType: string | null;
  batteryLevel: number | null;
}

export interface DevPulseReactNativeConfig {
  apiKey: string;
  projectId?: string;
  endpoint?: string;
  release?: string;
  environment?: string;
  storage?: unknown;
  maxOfflineQueueSize?: number;
  maxBreadcrumbs?: number;
  captureGlobalErrors?: boolean;
  captureUnhandledRejections?: boolean;
  autoFlush?: boolean;
  deviceContext?: Partial<ReactNativeDeviceContext>;
  errorUtils?: {
    setGlobalHandler: (handler: (err: unknown, isFatal?: boolean) => void) => void;
    getGlobalHandler?: () => ((err: unknown, isFatal?: boolean) => void) | undefined;
  };
  fetchFn?: typeof fetch;
}

export function initDevPulseReactNative(config: DevPulseReactNativeConfig): {
  captureException: typeof captureException;
  captureMessage: typeof captureMessage;
  addBreadcrumb: typeof addBreadcrumb;
  flush: typeof flushDevPulseQueue;
  getDeviceContext: () => ReactNativeDeviceContext;
};

export function captureException(
  error: unknown,
  extra?: Record<string, unknown>
): Promise<{ sent: boolean; queued: boolean; queueSize?: number }>;

export function captureMessage(
  message: string,
  extra?: Record<string, unknown>
): Promise<{ sent: boolean; queued: boolean; queueSize?: number }>;

export function addBreadcrumb(crumb: {
  category?: string;
  message: string;
  level?: string;
  data?: Record<string, unknown>;
}): void;

export function flushDevPulseQueue(): Promise<{ flushed: number; remaining: number }>;
export function resetDevPulseReactNativeForTest(): void;
export function isHermesRuntime(g?: unknown): boolean;
export function parseHermesStackTrace(stackTrace: string): HermesFrame[];
export function formatHermesFramesForEnvelope(frames: HermesFrame[]): Array<Record<string, unknown>>;
export function collectReactNativeDeviceContext(
  overrides?: Partial<ReactNativeDeviceContext>
): ReactNativeDeviceContext;

export class OfflineEnvelopeQueue {
  constructor(options?: { storage?: unknown; storageKey?: string; maxSize?: number });
  load(): Promise<Array<Record<string, unknown>>>;
  save(items: Array<Record<string, unknown>>): Promise<number>;
  enqueue(item: Record<string, unknown>): Promise<number>;
  flush(sender: (item: Record<string, unknown>) => Promise<boolean>): Promise<{ flushed: number; remaining: number }>;
}
`,
  "utf8"
);

console.log("Built @ritualdev-lab/devpulse-react-native dist artifacts cleanly.");
