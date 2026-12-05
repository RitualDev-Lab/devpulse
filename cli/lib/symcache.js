"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const SYMCACHE_FORMAT = "devpulse-symcache-v1";

function parseAddressNumber(val) {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const clean = val.trim();
    const parsed = clean.startsWith("0x") || clean.startsWith("0X")
      ? Number.parseInt(clean.slice(2), 16)
      : Number.parseInt(clean, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function readCString(buf, offset, maxLen = 512) {
  if (offset < 0 || offset >= buf.length) return "";
  let end = offset;
  const limit = Math.min(buf.length, offset + maxLen);
  while (end < limit && buf[end] !== 0) end++;
  return buf.slice(offset, end).toString("utf8");
}

function formatUuidHex(bytes) {
  const hex = Buffer.from(bytes).toString("hex");
  if (hex.length < 32) return hex;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Pure-JS Mach-O 64-bit / dSYM parser: extracts LC_UUID and LC_SYMTAB symbols.
 */
function parseMachOBinary(buf, imageName) {
  if (buf.length < 32) return null;
  const magic = buf.readUInt32LE(0);
  // MH_MAGIC_64 (LE 0xfeedfacf) or MH_CIGAM_64
  if (magic !== 0xfeedfacf && magic !== 0xcffaedfe) return null;

  const isLE = magic === 0xfeedfacf;
  const u32 = (off) => (isLE ? buf.readUInt32LE(off) : buf.readUInt32BE(off));
  const u64 = (off) => {
    const lo = isLE ? buf.readUInt32LE(off) : buf.readUInt32BE(off + 4);
    const hi = isLE ? buf.readUInt32LE(off + 4) : buf.readUInt32BE(off);
    return hi * 0x100000000 + lo;
  };

  const cputype = u32(4);
  const arch =
    (cputype & 0xff) === 12
      ? "arm64"
      : (cputype & 0xff) === 7
      ? "x86_64"
      : `macho-${cputype}`;

  const ncmds = u32(16);
  let offset = 32; // mach_header_64 size
  let debugId = null;
  const symbols = [];

  for (let i = 0; i < ncmds && offset + 8 <= buf.length; i++) {
    const cmd = u32(offset);
    const cmdsize = u32(offset + 4);
    if (cmdsize < 8 || offset + cmdsize > buf.length) break;

    // LC_UUID = 0x1b
    if (cmd === 0x1b && cmdsize >= 24) {
      debugId = formatUuidHex(buf.subarray(offset + 8, offset + 24));
    }

    // LC_SYMTAB = 0x02
    if (cmd === 0x02 && cmdsize >= 24) {
      const symoff = u32(offset + 8);
      const nsyms = u32(offset + 12);
      const stroff = u32(offset + 16);
      const strsize = u32(offset + 20);
      const safeSyms = Math.min(nsyms, 100000);
      const strEnd = Math.min(buf.length, stroff + strsize);

      for (let s = 0; s < safeSyms; s++) {
        const entryOff = symoff + s * 16; // nlist_64
        if (entryOff + 16 > buf.length) break;
        const nStrx = u32(entryOff);
        const nType = buf[entryOff + 4];
        const nValue = u64(entryOff + 8);
        // Skip STAB debug flags or zero addresses unless symbol has name
        if ((nType & 0xe0) !== 0 && nValue === 0) continue;
        if (nStrx > 0 && stroff + nStrx < strEnd && nValue > 0) {
          const fn = readCString(buf, stroff + nStrx, 256);
          if (fn && !fn.startsWith(".")) {
            symbols.push({
              addr: nValue,
              fn: fn.startsWith("_") ? fn.slice(1) : fn,
              file: imageName,
              line: 1,
            });
          }
        }
      }
    }

    offset += cmdsize;
  }

  return {
    debugId: debugId || crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32),
    arch,
    symbols,
  };
}

/**
 * Pure-JS ELF64 parser: extracts GNU Build-ID note and .symtab/.dynsym function symbols.
 */
function parseElfBinary(buf, imageName) {
  if (buf.length < 64) return null;
  if (buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) {
    return null;
  }
  const eiClass = buf[4]; // 2 = ELF64
  const isLE = buf[5] === 1;
  if (eiClass !== 2) return null;

  const u16 = (off) => (isLE ? buf.readUInt16LE(off) : buf.readUInt16BE(off));
  const u32 = (off) => (isLE ? buf.readUInt32LE(off) : buf.readUInt32BE(off));
  const u64 = (off) => {
    const lo = isLE ? buf.readUInt32LE(off) : buf.readUInt32BE(off + 4);
    const hi = isLE ? buf.readUInt32LE(off + 4) : buf.readUInt32BE(off);
    return hi * 0x100000000 + lo;
  };

  const eMachine = u16(18);
  const arch = eMachine === 183 ? "arm64" : eMachine === 62 ? "x86_64" : `elf-${eMachine}`;
  const eShoff = u64(40);
  const eShentsize = u16(58);
  const eShnum = u16(60);

  let debugId = null;
  const sections = [];

  if (eShoff > 0 && eShentsize >= 64) {
    for (let i = 0; i < Math.min(eShnum, 256); i++) {
      const shOff = eShoff + i * eShentsize;
      if (shOff + 64 > buf.length) break;
      sections.push({
        type: u32(shOff + 4),
        offset: u64(shOff + 24),
        size: u64(shOff + 32),
        link: u32(shOff + 40),
        entsize: u64(shOff + 56),
      });
    }
  }

  const symbols = [];
  for (const sec of sections) {
    // SHT_NOTE = 7 (GNU Build-ID)
    if (sec.type === 7 && !debugId && sec.size >= 16 && sec.offset + sec.size <= buf.length) {
      let off = sec.offset;
      const end = sec.offset + sec.size;
      while (off + 12 <= end) {
        const namesz = u32(off);
        const descsz = u32(off + 4);
        const noteType = u32(off + 8);
        const nameStart = off + 12;
        const descStart = nameStart + ((namesz + 3) & ~3);
        const noteName = readCString(buf, nameStart, 16);
        if (noteName === "GNU" && noteType === 3 && descStart + descsz <= end) {
          debugId = buf.subarray(descStart, descStart + descsz).toString("hex");
          break;
        }
        off = descStart + ((descsz + 3) & ~3);
      }
    }

    // SHT_SYMTAB = 2 or SHT_DYNSYM = 11
    if ((sec.type === 2 || sec.type === 11) && sec.entsize >= 24 && sec.link < sections.length) {
      const strSec = sections[sec.link];
      if (!strSec || strSec.offset + strSec.size > buf.length) continue;
      const count = Math.min(Math.floor(sec.size / sec.entsize), 100000);
      for (let idx = 0; idx < count; idx++) {
        const symOff = sec.offset + idx * sec.entsize;
        if (symOff + 24 > buf.length) break;
        const stName = u32(symOff);
        const stInfo = buf[symOff + 4];
        const stType = stInfo & 0xf;
        const stValue = u64(symOff + 8);
        const stSize = u64(symOff + 16);
        // STT_FUNC = 2
        if ((stType === 2 || stValue > 0) && stName > 0 && stValue > 0) {
          const fn = readCString(buf, strSec.offset + stName, 256);
          if (fn) {
            symbols.push({
              addr: stValue,
              ...(stSize > 0 ? { endAddr: stValue + stSize } : {}),
              fn,
              file: imageName,
              line: 1,
            });
          }
        }
      }
    }
  }

  return {
    debugId: debugId || crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32),
    arch,
    symbols,
  };
}

/**
 * Optional host enhancement via llvm-dwarfdump / nm when native debug tools are installed.
 */
function tryHostNmEnrichment(binaryPath) {
  try {
    const stdout = execFileSync("nm", ["-n", "--defined-only", binaryPath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
    const out = [];
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.match(/^([0-9a-fA-F]+)\s+[Tt]\s+(.+)$/);
      if (m) {
        out.push({
          addr: Number.parseInt(m[1], 16),
          fn: m[2].trim().replace(/^_/, ""),
          file: path.basename(binaryPath),
          line: 1,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Universal (fat) Mach-O: select one 64-bit slice (arm64 preferred), so its LC_UUID matches crash reports.
 */
function parseFatMachO(buf, imageName) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0xcafebabe) return null;
  const nfat = buf.readUInt32BE(4);
  const slices = [];
  for (let i = 0; i < Math.min(nfat, 16); i++) {
    const off = 8 + i * 20;
    if (off + 20 > buf.length) break;
    const sliceOff = buf.readUInt32BE(off + 8);
    const sliceSize = buf.readUInt32BE(off + 12);
    if (sliceOff + sliceSize > buf.length) continue;
    const parsed = parseMachOBinary(buf.subarray(sliceOff, sliceOff + sliceSize), imageName);
    if (parsed) slices.push(parsed);
  }
  return slices.find((s) => s.arch === "arm64") || slices[0] || null;
}

/**
 * Resolve an Apple .dSYM bundle directory down to its inner DWARF Mach-O payload.
 */
function resolveNativeDebugInputPath(inputPath) {
  const resolved = path.resolve(inputPath);
  if (resolved.endsWith(".dSYM") && fs.statSync(resolved).isDirectory()) {
    const dwarfDir = path.join(resolved, "Contents", "Resources", "DWARF");
    if (fs.existsSync(dwarfDir)) {
      const entries = fs.readdirSync(dwarfDir);
      if (entries.length > 0) {
        return path.join(dwarfDir, entries[0]);
      }
    }
  }
  return resolved;
}

/**
 * Compile a native DWARF / Mach-O / dSYM / ELF or Rust symbol JSON artifact
 * into a sorted, compact `devpulse-symcache-v1` index ready for Edge lookup.
 */
function compileSymCacheFromFile(inputPath) {
  const actualPath = resolveNativeDebugInputPath(inputPath);
  const imageName = path.basename(actualPath);
  if (fs.statSync(actualPath).isDirectory()) {
    throw new Error(
      `"${inputPath}" is a directory; pass the debug file itself (for a .dSYM bundle, the DWARF file under Contents/Resources/DWARF).`
    );
  }
  const buf = fs.readFileSync(actualPath);

  if (actualPath.endsWith(".dwarf.json") || actualPath.endsWith(".sym.json")) {
    const raw = JSON.parse(buf.toString("utf8"));
    const entries = Array.isArray(raw.symbols) ? raw.symbols : [];
    const normalized = entries
      .map((s) => {
        const addr = parseAddressNumber(s.addr ?? s.address) ?? 0;
        return {
          addr,
          fn: String(s.fn || s.function || s.symbol || "<unknown>"),
          file: String(s.file || imageName),
          line: Number(s.line || 1),
          col: Number(s.column || s.col || 1),
        };
      })
      .sort((a, b) => a.addr - b.addr);

    return {
      format: SYMCACHE_FORMAT,
      debugId: String(raw.debugId || raw.debug_id || crypto.createHash("sha256").update(buf).digest("hex").slice(0, 32)),
      arch: String(raw.arch || "unknown"),
      imageName,
      compiledAt: new Date().toISOString(),
      sourceBytes: buf.length,
      symbols: normalized,
    };
  }

  // Fail loudly: a hash-based debugId never matches a crash report's debug image UUID.
  const parsed =
    parseMachOBinary(buf, imageName) || parseFatMachO(buf, imageName) || parseElfBinary(buf, imageName);
  if (!parsed) {
    throw new Error(
      `Unsupported debug file "${imageName}": expected a 64-bit Mach-O, universal Mach-O, ELF64, or a .dwarf.json/.sym.json symbol file.`
    );
  }

  if (parsed.symbols.length === 0) {
    parsed.symbols = tryHostNmEnrichment(actualPath);
  }

  const dedup = new Map();
  for (const sym of parsed.symbols) {
    const key = `${sym.addr}:${sym.fn}`;
    if (!dedup.has(key)) dedup.set(key, sym);
  }
  const sorted = Array.from(dedup.values()).sort((a, b) => a.addr - b.addr);

  // Fill inferred endAddr gaps so O(log N) address range lookups work cleanly
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].endAddr == null && i + 1 < sorted.length && sorted[i + 1].addr > sorted[i].addr) {
      sorted[i].endAddr = sorted[i + 1].addr;
    }
  }

  return {
    format: SYMCACHE_FORMAT,
    debugId: parsed.debugId,
    arch: parsed.arch,
    imageName,
    compiledAt: new Date().toISOString(),
    sourceBytes: buf.length,
    symbols: sorted,
  };
}

module.exports = {
  SYMCACHE_FORMAT,
  compileSymCacheFromFile,
  parseMachOBinary,
  parseElfBinary,
  resolveNativeDebugInputPath,
};
