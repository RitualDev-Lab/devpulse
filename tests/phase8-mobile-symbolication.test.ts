import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { isProguardMappingArtifact, parseProguardMapping } from "../src/lib/telemetry/proguard";
import { symbolicateStackTrace } from "../src/lib/telemetry/symbolicator";

const require = createRequire(import.meta.url);
const { compileSymCacheFromFile, parseElfBinary, parseBreakpadSym } = require("../cli/lib/symcache.js");

const ROOT = path.resolve(__dirname, "..");

function buildSyntheticElf32ArmSo(funcName: string, funcAddr: number, funcSize: number): Buffer {
  // Minimal valid little-endian ELF32 shared library with .note.gnu.build-id, .symtab, .strtab, .shstrtab
  const ehdrSize = 52;
  const shdrSize = 40;
  const shstrtab = Buffer.from("\0.note.gnu.build-id\0.symtab\0.strtab\0.shstrtab\0", "ascii");
  const strtab = Buffer.from(`\0${funcName}\0`, "ascii");

  // GNU Build-ID note: namesz=4 ("GNU\0"), descsz=4 (0xdeadbeef), type=3
  const note = Buffer.alloc(20);
  note.writeUInt32LE(4, 0);
  note.writeUInt32LE(4, 4);
  note.writeUInt32LE(3, 8);
  note.write("GNU\0", 12, "ascii");
  Buffer.from([0xde, 0xad, 0xbe, 0xef]).copy(note, 16);

  // Two ELF32_Sym entries (16 bytes each): index 0 null, index 1 FUNC
  const symtab = Buffer.alloc(32);
  symtab.writeUInt32LE(1, 16); // st_name offset 1 in strtab
  symtab.writeUInt32LE(funcAddr, 20); // st_value
  symtab.writeUInt32LE(funcSize, 24); // st_size
  symtab[28] = 0x12; // STB_GLOBAL (1) << 4 | STT_FUNC (2)

  const noteOff = ehdrSize;
  const symOff = noteOff + note.length;
  const strOff = symOff + symtab.length;
  const shstrOff = strOff + strtab.length;
  const shOff = shstrOff + shstrtab.length;

  const shdrs = Buffer.alloc(shdrSize * 5);
  const writeShdr = (idx: number, type: number, offset: number, size: number, link = 0, entsize = 0) => {
    const base = idx * shdrSize;
    shdrs.writeUInt32LE(type, base + 4);
    shdrs.writeUInt32LE(offset, base + 16);
    shdrs.writeUInt32LE(size, base + 20);
    shdrs.writeUInt32LE(link, base + 24);
    shdrs.writeUInt32LE(entsize, base + 36);
  };
  writeShdr(1, 7, noteOff, note.length); // SHT_NOTE
  writeShdr(2, 2, symOff, symtab.length, 3, 16); // SHT_SYMTAB -> .strtab (#3)
  writeShdr(3, 3, strOff, strtab.length); // SHT_STRTAB
  writeShdr(4, 3, shstrOff, shstrtab.length);

  const ehdr = Buffer.alloc(ehdrSize);
  ehdr[0] = 0x7f;
  ehdr[1] = 0x45;
  ehdr[2] = 0x4c;
  ehdr[3] = 0x46;
  ehdr[4] = 1; // ELFCLASS32
  ehdr[5] = 1; // ELFDATA2LSB
  ehdr[6] = 1; // EV_CURRENT
  ehdr.writeUInt16LE(3, 16); // ET_DYN
  ehdr.writeUInt16LE(40, 18); // EM_ARM
  ehdr.writeUInt32LE(ehdrSize, 28);
  ehdr.writeUInt32LE(shOff, 32); // e_shoff
  ehdr.writeUInt16LE(ehdrSize, 40);
  ehdr.writeUInt16LE(shdrSize, 46); // e_shentsize
  ehdr.writeUInt16LE(5, 48); // e_shnum
  ehdr.writeUInt16LE(4, 50); // e_shstrndx

  return Buffer.concat([ehdr, note, symtab, strtab, shstrtab, shdrs]);
}

test("Phase 8: Android ProGuard/R8 mapping.txt retraces obfuscated Java/Kotlin frames", () => {
  const mappingTxt = [
    "# compiler: R8",
    "com.ritualdev.app.CheckoutActivity -> a.b.c:",
    "    10:25:void submitOrder(java.lang.String):42:57 -> a",
    "com.ritualdev.app.PaymentClient -> a.b.d:",
    "    1:5:boolean verifyToken():18:22 -> b",
  ].join("\n");

  assert.equal(isProguardMappingArtifact("android/app/mapping.txt", mappingTxt), true);
  const parsed = parseProguardMapping(mappingTxt);
  assert.ok(parsed.classesByObfName.has("a.b.c"));

  const stack = [
    "java.lang.IllegalStateException: Token missing",
    "    at a.b.c.a(SourceFile:15)",
    "    at a.b.d.b(SourceFile:3)",
  ].join("\n");

  const result = symbolicateStackTrace(stack, [
    { filePath: "android/mapping.txt", content: mappingTxt },
  ]);

  assert.equal(result.symbolicatedCount, 2);
  const first = result.frames.find((f) => f.symbolicated);
  assert.ok(first);
  assert.equal(first.kind, "proguard");
  assert.equal(first.functionName, "com.ritualdev.app.CheckoutActivity.submitOrder");
  assert.equal(first.originalFile, "com/ritualdev/app/CheckoutActivity.java");
  assert.equal(first.originalLine, 47); // 42 + (15 - 10)
});

test("Phase 8: Hermes address-at bytecode frames decode via Source Map v3", () => {
  // Minimal valid v3 source map mapping line 1 col 0 -> App.tsx line 1 col 0 ("checkout")
  const sourceMap = JSON.stringify({
    version: 3,
    file: "index.android.bundle",
    sources: ["src/screens/CheckoutScreen.tsx"],
    names: ["checkout"],
    mappings: "AAAAA",
  });

  const hermesStack = [
    "TypeError: undefined is not an object",
    "    at checkout (address at index.android.bundle:1:1)",
  ].join("\n");

  const result = symbolicateStackTrace(hermesStack, [
    { filePath: "index.android.bundle.map", content: sourceMap },
  ]);

  assert.equal(result.symbolicatedCount, 1);
  const symFrame = result.frames.find((f) => f.symbolicated);
  assert.ok(symFrame);
  assert.equal(symFrame.kind, "sourcemap");
  assert.equal(symFrame.originalFile, "src/screens/CheckoutScreen.tsx");
  assert.equal(symFrame.functionName, "checkout");
});

test("Phase 8: Android NDK ELF32 .so & Breakpad .sym compile to SymCache v1 and resolve addresses", () => {
  const elfBuf = buildSyntheticElf32ArmSo("Java_com_ritualdev_NativeEngine_render", 0x1400, 0x80);
  const elfParsed = parseElfBinary(elfBuf, "libnative.so");
  assert.ok(elfParsed);
  assert.equal(elfParsed.arch, "arm");
  assert.equal(elfParsed.debugId, "deadbeef");
  assert.equal(elfParsed.symbols[0].fn, "Java_com_ritualdev_NativeEngine_render");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "devpulse-ndk-"));
  try {
    const soPath = path.join(tmpDir, "libnative.so");
    fs.writeFileSync(soPath, elfBuf);
    const symcache = compileSymCacheFromFile(soPath);
    assert.equal(symcache.format, "devpulse-symcache-v1");
    assert.equal(symcache.arch, "arm");

    const breakpadPath = path.join(tmpDir, "libcrash.sym");
    fs.writeFileSync(
      breakpadPath,
      [
        "MODULE android arm64 ABCDEF1234567890 libcrash.so",
        "FUNC 2000 100 0 devpulse_ndk_abort",
      ].join("\n"),
      "utf8",
    );
    const bpParsed = parseBreakpadSym(fs.readFileSync(breakpadPath), "libcrash.sym");
    assert.ok(bpParsed);
    assert.equal(bpParsed.arch, "arm64");
    const bpSymcache = compileSymCacheFromFile(breakpadPath);

    const ndkTrace = [
      "backtrace:",
      "    #00 pc 0x1418 /data/app/lib/arm/libnative.so",
      "    #01 pc 0x2040 /data/app/lib/arm64/libcrash.so",
    ].join("\n");

    const symResult = symbolicateStackTrace(ndkTrace, [
      { filePath: "libnative.so.symcache.json", content: JSON.stringify(symcache) },
      { filePath: "libcrash.sym.symcache.json", content: JSON.stringify(bpSymcache) },
    ]);

    assert.equal(symResult.symbolicatedCount, 2);
    assert.equal(symResult.frames[1].functionName, "Java_com_ritualdev_NativeEngine_render");
    assert.equal(symResult.frames[2].functionName, "devpulse_ndk_abort");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Phase 8: CLI supports mapping.txt/.so/.sym & devpulse-react-native package exports are valid", async () => {
  const cliSrc = fs.readFileSync(path.join(ROOT, "cli/bin/devpulse.js"), "utf8");
  assert.ok(cliSrc.includes("mapping.txt"));
  assert.ok(cliSrc.includes('".so"'));
  assert.ok(cliSrc.includes('".sym"'));

  const rnPkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, "packages/devpulse-react-native/package.json"), "utf8"),
  );
  assert.equal(rnPkg.name, "@ritualdev-lab/devpulse-react-native");
  assert.equal(rnPkg.publishConfig.access, "public");
  assert.ok(fs.existsSync(path.join(ROOT, "packages/devpulse-react-native/app.plugin.js")));
});
