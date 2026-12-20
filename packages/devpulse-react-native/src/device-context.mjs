import { isHermesRuntime } from "./hermes.mjs";

/**
 * Collects React Native / Expo runtime & device metadata safely without hard native deps.
 */
export function collectReactNativeDeviceContext(overrides = {}) {
  const g = typeof globalThis !== "undefined" ? globalThis : {};
  const hermes = isHermesRuntime(g);
  const hermesProps =
    hermes && typeof g.HermesInternal?.getRuntimeProperties === "function"
      ? g.HermesInternal.getRuntimeProperties()
      : null;

  const os =
    overrides.os ||
    (typeof g.navigator !== "undefined" && g.navigator?.product === "ReactNative"
      ? "react-native"
      : process?.platform || "unknown");

  return {
    platform: "react_native",
    jsEngine: hermes ? "hermes" : overrides.jsEngine || "jsc",
    hermesBytecodeVersion: hermesProps?.["Bytecode Version"] ?? null,
    expoSdkVersion: overrides.expoSdkVersion ?? null,
    os,
    osVersion: overrides.osVersion ?? null,
    deviceModel: overrides.deviceModel ?? null,
    appVersion: overrides.appVersion ?? null,
    appBuild: overrides.appBuild ?? null,
    networkType: overrides.networkType ?? null,
    batteryLevel: typeof overrides.batteryLevel === "number" ? overrides.batteryLevel : null,
  };
}
