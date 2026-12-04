const fs = require("fs");
const path = require("path");
const { buildSync } = require("esbuild");

const openNextDir = path.resolve(".open-next");
const openNextWorkerFile = path.join(openNextDir, "worker.js");

if (!fs.existsSync(openNextDir) || !fs.existsSync(openNextWorkerFile)) {
  console.error(".open-next/worker.js not found! Run `opennextjs-cloudflare build` first.");
  process.exit(1);
}

// 1. Guard against any remaining cookie@1.x default.parse() calls in OpenNext bundles
for (const rel of [
  "worker.js",
  "middleware/handler.mjs",
  "server-functions/default/handler.mjs",
  "server-functions/default/index.mjs",
]) {
  const bundlePath = path.join(openNextDir, rel);
  if (fs.existsSync(bundlePath)) {
    const orig = fs.readFileSync(bundlePath, "utf-8");
    const fixed = orig.replace(
      /import_cookie\.default\.parse\(/g,
      "(import_cookie.parse || import_cookie.default?.parse)("
    );
    if (fixed !== orig) {
      fs.writeFileSync(bundlePath, fixed, "utf-8");
      console.log(`Patched import_cookie.default.parse in ${rel}`);
    }
  }
}

// 2. Bundle Cloudflare Workers extensions (Queue Consumer, Scheduled Cron, Durable Objects)
const extensionsOut = path.join(openNextDir, "worker-extensions.mjs");
buildSync({
  entryPoints: [path.resolve("src/cloudflare/worker-extensions.ts")],
  outfile: extensionsOut,
  bundle: true,
  format: "esm",
  target: "es2022",
  platform: "neutral",
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker", "browser"],
  tsconfig: path.resolve("tsconfig.json"),
  external: ["node:*", "cloudflare:*"],
  logLevel: "info",
});

// 3. Emit native Workers entrypoint wrapping OpenNext's worker.js + Queue/Cron/DO exports
const customWorkerContent = `import openNextWorker, {
  DOQueueHandler,
  DOShardedTagCache,
  BucketCachePurge,
} from "./worker.js";
import {
  DevPulseLiveRoom,
  DevPulseRateLimiter,
  handleFastPathPreRouter,
  handleIngestQueue,
  handleScheduledCron,
} from "./worker-extensions.mjs";

export {
  DOQueueHandler,
  DOShardedTagCache,
  BucketCachePurge,
  DevPulseLiveRoom,
  DevPulseRateLimiter,
};

export default {
  async fetch(request, env, ctx) {
    const fastRes = await handleFastPathPreRouter(
      request,
      env,
      ctx,
      openNextWorker.fetch.bind(openNextWorker)
    );
    if (fastRes) return fastRes;
    return openNextWorker.fetch(request, env, ctx);
  },
  async scheduled(controller, env, ctx) {
    return handleScheduledCron(controller, env, ctx, openNextWorker.fetch.bind(openNextWorker));
  },
  async queue(batch, env, ctx) {
    return handleIngestQueue(batch, env, ctx);
  },
};
`;

fs.writeFileSync(path.join(openNextDir, "worker-custom.mjs"), customWorkerContent, "utf-8");
console.log("Generated .open-next/worker-custom.mjs for Cloudflare Workers + Static Assets.");
