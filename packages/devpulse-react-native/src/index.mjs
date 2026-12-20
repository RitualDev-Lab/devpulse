import { collectReactNativeDeviceContext } from "./device-context.mjs";
import {
  formatHermesFramesForEnvelope,
  isHermesRuntime,
  parseHermesStackTrace,
} from "./hermes.mjs";
import { OfflineEnvelopeQueue } from "./offline-queue.mjs";

let activeState = null;

function defaultFetch(...args) {
  return globalThis.fetch(...args);
}

export function initDevPulseReactNative(config) {
  if (!config || !config.apiKey) {
    throw new Error("initDevPulseReactNative requires { apiKey }");
  }

  const endpoint = String(config.endpoint || "https://devpulse.ritualdev.in").replace(/\/+$/, "");
  const queue = new OfflineEnvelopeQueue({
    storage: config.storage,
    maxSize: config.maxOfflineQueueSize || 50,
  });

  const state = {
    apiKey: config.apiKey,
    projectId: config.projectId || null,
    endpoint,
    release: config.release || "0.0.0",
    environment: config.environment || "production",
    fetchFn: config.fetchFn || defaultFetch,
    queue,
    breadcrumbs: [],
    maxBreadcrumbs: config.maxBreadcrumbs || 30,
    deviceContext: collectReactNativeDeviceContext(config.deviceContext),
    unhook: null,
  };

  activeState = state;

  // Hook React Native ErrorUtils.setGlobalHandler when available
  const errorUtils = config.errorUtils || globalThis.ErrorUtils;
  if (
    config.captureGlobalErrors !== false &&
    errorUtils &&
    typeof errorUtils.setGlobalHandler === "function"
  ) {
    const prevHandler =
      typeof errorUtils.getGlobalHandler === "function" ? errorUtils.getGlobalHandler() : null;
    errorUtils.setGlobalHandler((error, isFatal) => {
      void captureException(error, {
        level: isFatal ? "fatal" : "error",
        handled: false,
      });
      if (typeof prevHandler === "function") {
        prevHandler(error, isFatal);
      }
    });
    state.unhook = () => {
      if (typeof prevHandler === "function") {
        errorUtils.setGlobalHandler(prevHandler);
      }
    };
  }

  // Hook global unhandledrejection when available
  if (
    config.captureUnhandledRejections !== false &&
    typeof globalThis.addEventListener === "function"
  ) {
    const onUnhandled = (ev) => {
      const reason = ev && "reason" in ev ? ev.reason : new Error("Unhandled Promise Rejection");
      void captureException(reason, { level: "error", handled: false, mechanism: "onunhandledrejection" });
    };
    globalThis.addEventListener("unhandledrejection", onUnhandled);
  }

  if (config.autoFlush !== false) {
    void flushDevPulseQueue();
  }

  return {
    captureException,
    captureMessage,
    addBreadcrumb,
    flush: flushDevPulseQueue,
    getDeviceContext: () => ({ ...state.deviceContext }),
  };
}

export function addBreadcrumb(crumb) {
  if (!activeState) return;
  activeState.breadcrumbs.push({
    timestamp: new Date().toISOString(),
    category: crumb?.category || "app",
    message: String(crumb?.message || ""),
    level: crumb?.level || "info",
    data: crumb?.data || undefined,
  });
  if (activeState.breadcrumbs.length > activeState.maxBreadcrumbs) {
    activeState.breadcrumbs.shift();
  }
}

async function deliverPayload(state, payload) {
  const res = await state.fetchFn(`${state.endpoint}/api/v1/event`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${state.apiKey}`,
    },
    body: JSON.stringify(payload),
  });
  return Boolean(res && res.ok);
}

export async function captureException(error, extra = {}) {
  if (!activeState) return { sent: false, queued: false };
  const errObj = error instanceof Error ? error : new Error(String(error || "Unknown error"));
  const hermesFrames = parseHermesStackTrace(errObj.stack || "");
  const formattedFrames = formatHermesFramesForEnvelope(hermesFrames);
  const ctx = collectReactNativeDeviceContext(activeState.deviceContext);

  const payload = {
    errorName: errObj.name || "Error",
    message: errObj.message || "Unhandled React Native error",
    stackTrace: errObj.stack || "",
    runtime: ctx.jsEngine === "hermes" ? "react_native_hermes" : "react_native",
    platform: "react_native",
    version: activeState.release,
    environment: activeState.environment,
    os: ctx.osVersion ? `${ctx.os} ${ctx.osVersion}` : ctx.os,
    deviceModel: ctx.deviceModel || undefined,
    appBuild: ctx.appBuild || undefined,
    breadcrumbs: [...activeState.breadcrumbs],
    hermes: {
      enabled: isHermesRuntime() || ctx.jsEngine === "hermes",
      bytecodeVersion: ctx.hermesBytecodeVersion,
      frames: formattedFrames,
    },
    deviceContext: ctx,
    extra,
  };

  try {
    const ok = await deliverPayload(activeState, payload);
    if (ok) return { sent: true, queued: false };
  } catch {
    // Queue offline cleanly
  }

  const queueSize = await activeState.queue.enqueue(payload);
  return { sent: false, queued: true, queueSize };
}

export async function captureMessage(message, extra = {}) {
  return captureException(new Error(String(message)), { ...extra, isMessage: true });
}

export async function flushDevPulseQueue() {
  if (!activeState) return { flushed: 0, remaining: 0 };
  const state = activeState;
  return state.queue.flush((payload) => deliverPayload(state, payload));
}

export function resetDevPulseReactNativeForTest() {
  if (activeState?.unhook) {
    activeState.unhook();
  }
  activeState = null;
}

export {
  collectReactNativeDeviceContext,
  formatHermesFramesForEnvelope,
  isHermesRuntime,
  OfflineEnvelopeQueue,
  parseHermesStackTrace,
};
