const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { buildSync } = require("esbuild");

const MAX_GZIP_BYTES = 500 * 1024; // 500 KiB hard ceiling for lightweight ingest worker
const outFile = path.resolve("workers/ingest/dist/worker.js");
fs.mkdirSync(path.dirname(outFile), { recursive: true });

buildSync({
  entryPoints: [path.resolve("workers/ingest/src/index.ts")],
  outfile: outFile,
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  platform: "neutral",
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker", "browser"],
  tsconfig: path.resolve("tsconfig.json"),
  external: ["node:*", "cloudflare:*"],
  logLevel: "info",
});

const rawBytes = fs.readFileSync(outFile);
const gzipBytes = zlib.gzipSync(rawBytes).byteLength;
console.log(
  `Built workers/ingest/dist/worker.js: ${(rawBytes.byteLength / 1024).toFixed(1)} KiB raw, ${(gzipBytes / 1024).toFixed(1)} KiB gzipped (limit ${(MAX_GZIP_BYTES / 1024).toFixed(0)} KiB).`
);
if (gzipBytes >= MAX_GZIP_BYTES) {
  console.error(`FAIL: Ingest worker gzip size (${gzipBytes}) exceeds 500 KiB budget!`);
  process.exit(1);
}
