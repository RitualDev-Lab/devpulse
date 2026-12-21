#!/usr/bin/env node
/**
 * Submits DevPulse's public canonical URLs to IndexNow (Bing, Yandex, Seznam, Naver).
 * Usage: node scripts/submit-indexnow.mjs [--dry-run]
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const HOST = "devpulse.ritualdev.in";
const BASE_URL = `https://${HOST}`;
const INDEXNOW_ID = "8f4c2a91e7b34d60a1c5e8f2b9d47a13";
const DRY_RUN = process.argv.includes("--dry-run");

const KEY_LOCATION = `${BASE_URL}/${INDEXNOW_ID}.txt`;

const PUBLIC_URLS = [
  `${BASE_URL}/`,
  `${BASE_URL}/ossinsight-alternative`,
  `${BASE_URL}/docs`,
  `${BASE_URL}/docs/devpulse-yaml`,
  `${BASE_URL}/pkg/npm/%40ritualdev-lab/devpulse-js`,
  `${BASE_URL}/pkg/npm/%40ritualdev-lab/devpulse-cli`,
  `${BASE_URL}/pkg/npm/%40ritualdev-lab/devpulse-mcp`,
  `${BASE_URL}/pkg/npm/%40ritualdev-lab/devpulse-react-native`,
  `${BASE_URL}/pkg/pypi/devpulse-sdk`,
  `${BASE_URL}/report/ritual-core`,
  `${BASE_URL}/security`,
  `${BASE_URL}/trust`,
  `${BASE_URL}/privacy`,
  `${BASE_URL}/terms`,
  `${BASE_URL}/accessibility`,
  `${BASE_URL}/llms.txt`,
  `${BASE_URL}/llms-full.txt`,
];

async function main() {
  const keyFile = readFileSync(
    join(process.cwd(), "public", `${INDEXNOW_ID}.txt`),
    "utf8"
  ).trim();
  if (keyFile !== INDEXNOW_ID) {
    throw new Error("IndexNow key file content does not match filename.");
  }

  const payload = {
    host: HOST,
    key: INDEXNOW_ID,
    keyLocation: KEY_LOCATION,
    urlList: PUBLIC_URLS,
  };

  if (DRY_RUN) {
    console.log("[indexnow] Dry run payload:", JSON.stringify(payload, null, 2));
    return;
  }

  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  console.log(`[indexnow] HTTP ${res.status} (${PUBLIC_URLS.length} URLs)`, text || "OK");
  if (!res.ok) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[indexnow] Failed:", err);
  process.exit(1);
});
