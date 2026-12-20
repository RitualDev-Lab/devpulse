import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  addBreadcrumb,
  captureException,
  flushDevPulseQueue,
  initDevPulseReactNative,
  parseHermesStackTrace,
  resetDevPulseReactNativeForTest,
} from "./dist/index.mjs";

const require = createRequire(import.meta.url);
const plugin = require("./app.plugin.js");
const cjs = require("./dist/index.cjs");

test("parses Hermes bytecode virtualOffset frames cleanly", () => {
  const stack = [
    "TypeError: Cannot read property 'id' of undefined",
    "    at checkout (address at index.android.bundle:1:14280)",
    "    onPress@address at index.ios.bundle:1:4096",
  ].join("\n");

  const frames = parseHermesStackTrace(stack);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].functionName, "checkout");
  assert.equal(frames[0].virtualOffset, 14280);
  assert.equal(frames[0].instructionAddr, "0x37c8");
  assert.equal(frames[1].functionName, "onPress");
  assert.equal(frames[1].filename, "index.ios.bundle");
});

test("queues offline crash envelopes in MMKV-like storage and flushes when online", async () => {
  const mmkvMap = new Map();
  const mmkv = {
    getString: (k) => mmkvMap.get(k),
    set: (k, v) => mmkvMap.set(k, v),
  };

  let online = false;
  const sent = [];

  initDevPulseReactNative({
    apiKey: "dp_live_rn_test",
    endpoint: "https://devpulse.ritualdev.in",
    release: "2.1.0",
    storage: mmkv,
    autoFlush: false,
    deviceContext: { os: "android", osVersion: "15", deviceModel: "Pixel 9", expoSdkVersion: "52.0.0" },
    fetchFn: async (_url, init) => {
      if (!online) throw new Error("Network offline");
      sent.push(JSON.parse(init.body));
      return { ok: true, status: 201 };
    },
  });

  addBreadcrumb({ category: "navigation", message: "Opened CheckoutScreen" });
  const queued = await captureException(new Error("Hermes checkout crash"));
  assert.equal(queued.sent, false);
  assert.equal(queued.queued, true);
  assert.equal(queued.queueSize, 1);

  online = true;
  const flushed = await flushDevPulseQueue();
  assert.equal(flushed.flushed, 1);
  assert.equal(flushed.remaining, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].platform, "react_native");
  assert.equal(sent[0].deviceModel, "Pixel 9");
  assert.equal(sent[0].breadcrumbs.length, 1);

  assert.equal(typeof cjs.initDevPulseReactNative, "function");
  resetDevPulseReactNativeForTest();
});

test("Expo config plugin wires iOS/Android metadata and EAS upload helper", () => {
  const cfg = plugin(
    { name: "MyApp", version: "3.0.0", ios: {}, android: {} },
    { projectId: "prj_rn_1", endpoint: "https://devpulse.ritualdev.in" }
  );
  assert.equal(cfg.extra.devpulse.projectId, "prj_rn_1");
  assert.equal(cfg.ios.infoPlist.DevPulseProjectId, "prj_rn_1");
  assert.equal(cfg.android.manifestApplicationMetaData["in.ritualdev.devpulse.projectId"], "prj_rn_1");
  assert.ok(plugin.buildEasSourceMapUploadCommand({ dir: "./dist" }).includes("upload-sourcemaps"));
});
