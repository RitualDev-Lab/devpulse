export function isHermesRuntime(g = globalThis) {
  return Boolean(g && typeof g === "object" && "HermesInternal" in g && g.HermesInternal);
}

/**
 * Parses Hermes bytecode stack lines such as:
 *   "at checkout (address at index.android.bundle:1:14280)"
 *   "foo@address at index.ios.bundle:1:4096"
 *   "at anonymous (0x0012a400+48)"
 */
export function parseHermesStackTrace(stackTrace) {
  const lines = String(stackTrace || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const frames = [];
  for (const line of lines) {
    // 1) "at fn (address at file:line:virtualOffset)" or "at address at file:line:virtualOffset"
    const hermesAtParen = /^at\s+(?:(.+?)\s+\()?address at\s+(.+?):(\d+):(\d+)\)?$/i.exec(line);
    if (hermesAtParen) {
      const lineNum = Number(hermesAtParen[3]);
      const virtualOffset = Number(hermesAtParen[4]);
      frames.push({
        raw: line,
        functionName: (hermesAtParen[1] || "anonymous").trim(),
        filename: hermesAtParen[2].trim(),
        line: lineNum,
        virtualOffset,
        instructionAddr: `0x${virtualOffset.toString(16)}`,
        engine: "hermes",
      });
      continue;
    }

    // 2) JSC / Hermes "fn@address at file:line:virtualOffset"
    const hermesJsc = /^(.+?)@address at\s+(.+?):(\d+):(\d+)$/i.exec(line);
    if (hermesJsc) {
      const lineNum = Number(hermesJsc[3]);
      const virtualOffset = Number(hermesJsc[4]);
      frames.push({
        raw: line,
        functionName: hermesJsc[1].trim() || "anonymous",
        filename: hermesJsc[2].trim(),
        line: lineNum,
        virtualOffset,
        instructionAddr: `0x${virtualOffset.toString(16)}`,
        engine: "hermes",
      });
      continue;
    }

    // 3) Standard V8 / Metro "at fn (file:line:col)"
    const standard = /^at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (standard) {
      frames.push({
        raw: line,
        functionName: (standard[1] || "anonymous").trim(),
        filename: standard[2].trim(),
        line: Number(standard[3]),
        virtualOffset: Number(standard[4]),
        instructionAddr: null,
        engine: "js",
      });
    }
  }
  return frames;
}

export function formatHermesFramesForEnvelope(frames) {
  return frames.map((f) => ({
    function: f.functionName,
    filename: f.filename,
    lineno: f.line,
    colno: f.virtualOffset,
    ...(f.instructionAddr ? { instruction_addr: f.instructionAddr, addr_mode: "rel:0" } : {}),
    in_app: !/node_modules|InternalBytecode/i.test(f.filename),
  }));
}
