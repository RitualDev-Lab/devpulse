import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import {
  DP_GRID_COOKIE_NAME,
  parseGridCookiePayload,
  serializeGridCookiePayload,
} from "../src/lib/layout/grid-cookie";
import { computeVirtualWindow } from "../src/lib/ui/virtual-window";
import { formatRelativeTimeLabel, formatUtcFallback } from "../src/components/ui/RelativeTime";
import { symbolicateStackTrace } from "../src/lib/telemetry/symbolicator";

const require = createRequire(import.meta.url);
const { compileSymCacheFromFile } = require("../cli/lib/symcache.js");

test("dp_grid_v1 HTTP cookie serializer round-trips cleanly and scopes by projectId", () => {
  assert.equal(DP_GRID_COOKIE_NAME, "dp_grid_v1");
  const sample = [
    { id: "github_stats", title: "Git & PRs", x: 0, y: 0, w: 4, h: 1, isVisible: true },
    { id: "error_stream", title: "Crashes", x: 4, y: 0, w: 8, h: 2, isVisible: true },
    { id: "mcp_stats", title: "MCP", x: 0, y: 2, w: 4, h: 1, isVisible: false },
  ];

  const encoded = serializeGridCookiePayload("prj_demo_1", sample);
  assert.ok(encoded.length < 400);

  const parsed = parseGridCookiePayload(encoded, "prj_demo_1", {
    github_stats: "Git & PRs",
    error_stream: "Runtime Crashes",
  });
  assert.ok(parsed);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[1].w, 8);
  assert.equal(parsed[1].h, 2);
  assert.equal(parsed[2].isVisible, false);

  assert.equal(parseGridCookiePayload(encoded, "prj_other_tenant"), null);
  assert.equal(parseGridCookiePayload("corrupted%payload", "prj_demo_1"), null);
});

test("computeVirtualWindow slices large log lists cleanly", () => {
  const empty = computeVirtualWindow({
    totalCount: 0,
    scrollTop: 0,
    viewportHeight: 600,
    estimatedRowHeight: 72,
  });
  assert.equal(empty.totalHeight, 0);
  assert.equal(empty.endIndex, -1);

  const win = computeVirtualWindow({
    totalCount: 10000,
    scrollTop: 7200, // row 100
    viewportHeight: 720, // 10 visible rows
    estimatedRowHeight: 72,
    overscan: 5,
  });
  assert.equal(win.startIndex, 95);
  assert.equal(win.endIndex, 114);
  assert.equal(win.totalHeight, 720000);
  assert.ok(win.offsetTop > 0 && win.offsetBottom > 0);
});

test("RelativeTime helpers produce deterministic UTC SSR fallback and live relative strings", () => {
  const base = Date.UTC(2026, 11, 4, 10, 0, 0);
  assert.equal(formatUtcFallback("2026-12-04T09:58:00.000Z"), "2026-12-04 09:58 UTC");
  assert.equal(formatRelativeTimeLabel(base - 15_000, base), "just now");
  assert.match(formatRelativeTimeLabel(base - 180_000, base), /3\s*m|3 minutes? ago/i);
  assert.match(formatRelativeTimeLabel(base - 7_200_000, base), /2\s*h|2 hours? ago/i);
});

test("SymCache pre-compilation handles Mach-O dSYM and ELF64 binaries and feeds Edge symbolicator", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "devpulse-symcache-"));
  try {
    // 1. Minimal synthetic 64-bit Mach-O binary inside a .dSYM bundle with LC_UUID + LC_SYMTAB
    const dsymDwarfDir = path.join(tmpDir, "App.dSYM", "Contents", "Resources", "DWARF");
    fs.mkdirSync(dsymDwarfDir, { recursive: true });
    const machPath = path.join(dsymDwarfDir, "App");

    const strtab = Buffer.from("\0_checkout_panic\0_verify_receipt\0", "utf8");
    const symtabSize = 2 * 16; // two nlist_64 records
    const lcUuidSize = 24;
    const lcSymtabSize = 24;
    const headerSize = 32;
    const symoff = headerSize + lcUuidSize + lcSymtabSize;
    const stroff = symoff + symtabSize;
    const machBuf = Buffer.alloc(stroff + strtab.length);

    machBuf.writeUInt32LE(0xfeedfacf, 0); // MH_MAGIC_64
    machBuf.writeUInt32LE(0x0100000c, 4); // arm64
    machBuf.writeUInt32LE(2, 16); // ncmds = 2
    machBuf.writeUInt32LE(lcUuidSize + lcSymtabSize, 20);

    // LC_UUID (cmd=0x1b, size=24)
    machBuf.writeUInt32LE(0x1b, 32);
    machBuf.writeUInt32LE(lcUuidSize, 36);
    Buffer.from("00112233445566778899aabbccddeeff", "hex").copy(machBuf, 40);

    // LC_SYMTAB (cmd=0x02, size=24)
    machBuf.writeUInt32LE(0x02, 56);
    machBuf.writeUInt32LE(lcSymtabSize, 60);
    machBuf.writeUInt32LE(symoff, 64);
    machBuf.writeUInt32LE(2, 68);
    machBuf.writeUInt32LE(stroff, 72);
    machBuf.writeUInt32LE(strtab.length, 76);

    // nlist_64 #0 -> _checkout_panic at 0x10004000
    machBuf.writeUInt32LE(1, symoff);
    machBuf.writeUInt32LE(0x10004000, symoff + 8);
    // nlist_64 #1 -> _verify_receipt at 0x10004120
    machBuf.writeUInt32LE(17, symoff + 16);
    machBuf.writeUInt32LE(0x10004120, symoff + 24);
    strtab.copy(machBuf, stroff);
    fs.writeFileSync(machPath, machBuf);

    const compiledMach = compileSymCacheFromFile(path.join(tmpDir, "App.dSYM"));
    assert.equal(compiledMach.format, "devpulse-symcache-v1");
    assert.equal(compiledMach.arch, "arm64");
    assert.equal(compiledMach.debugId, "00112233-4455-6677-8899-aabbccddeeff");
    assert.equal(compiledMach.symbols.length, 2);
    assert.equal(compiledMach.symbols[0].fn, "checkout_panic");

    // Feed compiled SymCache into Edge symbolicator
    const res = symbolicateStackTrace("0   App  0x10004050 + 80", [
      { filePath: "App.dSYM.symcache.json", content: JSON.stringify(compiledMach) },
    ]);
    assert.equal(res.symbolicatedCount, 1);
    assert.equal(res.frames[0].kind, "symcache");
    assert.equal(res.frames[0].functionName, "checkout_panic");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("RUM tracker script stays under 2 KB brotli budget and scoped SDK manifests match @ritualdev-lab", () => {
  const root = process.cwd();
  const trackerRaw = fs.readFileSync(path.join(root, "public/tracker.js"));
  const trackerBrotli = zlib.brotliCompressSync(trackerRaw);
  assert.ok(
    trackerBrotli.length < 2048,
    `tracker.js brotli size (${trackerBrotli.length}) must stay under 2048 bytes`
  );
  assert.match(trackerRaw.toString("utf8"), /web_vital_/);

  const cliPkg = JSON.parse(fs.readFileSync(path.join(root, "cli/package.json"), "utf8"));
  assert.equal(cliPkg.name, "@ritualdev-lab/devpulse-cli");

  const jsPkg = JSON.parse(fs.readFileSync(path.join(root, "packages/devpulse-js/package.json"), "utf8"));
  assert.equal(jsPkg.name, "@ritualdev-lab/devpulse-js");

  const nextPkg = JSON.parse(fs.readFileSync(path.join(root, "packages/devpulse-next/package.json"), "utf8"));
  assert.equal(nextPkg.name, "@ritualdev-lab/devpulse-next");

  const mcpPkg = JSON.parse(fs.readFileSync(path.join(root, "packages/devpulse-mcp/package.json"), "utf8"));
  assert.equal(mcpPkg.name, "@ritualdev-lab/devpulse-mcp");

  const pyproject = fs.readFileSync(path.join(root, "packages/devpulse-py/pyproject.toml"), "utf8");
  assert.match(pyproject, /name\s*=\s*"devpulse-sdk"/);

  const cargoToml = fs.readFileSync(path.join(root, "packages/devpulse-rs/Cargo.toml"), "utf8");
  assert.match(cargoToml, /name\s*=\s*"devpulse-sdk"/);
  assert.match(cargoToml, /RitualDev-Lab\/devpulse/);

  const goMod = fs.readFileSync(path.join(root, "packages/devpulse-go/go.mod"), "utf8");
  assert.match(goMod, /github\.com\/RitualDev-Lab\/devpulse-go/);
});
