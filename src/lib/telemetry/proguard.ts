export interface ProguardMethodMapping {
  obfMethod: string;
  origMethod: string;
  returnType: string;
  obfStart: number | null;
  obfEnd: number | null;
  origStart: number | null;
  origEnd: number | null;
}

export interface ProguardClassMapping {
  origClass: string;
  obfClass: string;
  methodsByObfName: Map<string, ProguardMethodMapping[]>;
}

export interface ParsedProguardMapping {
  classesByObfName: Map<string, ProguardClassMapping>;
}

const CLASS_HEADER_RE = /^([a-zA-Z0-9_.$<>-]+)\s*->\s*([a-zA-Z0-9_.$<>-]+):$/;
const METHOD_LINE_RE =
  /^\s+(?:(\d+):(\d+):)?([^\s]+)\s+([^\s(]+)\(([^)]*)\)(?::(\d+)(?::(\d+))?)?\s*->\s*([a-zA-Z0-9_$<>-]+)$/;

/**
 * Checks whether an uploaded artifact looks like an Android ProGuard/R8 mapping.txt file.
 */
export function isProguardMappingArtifact(filePath: string, content: string): boolean {
  const lower = filePath.toLowerCase();
  if (lower.endsWith("mapping.txt") || lower.includes("proguard")) {
    return /->\s*[a-zA-Z0-9_.$]+:/m.test(content);
  }
  return /^\s*#\s*(?:compiler|compiler_version|min_api|id.*r8)/im.test(content) && /->\s*[a-zA-Z0-9_.$]+:/m.test(content);
}

/**
 * Parses Android ProGuard / R8 `mapping.txt` into class + line-ranged method lookups.
 */
export function parseProguardMapping(content: string): ParsedProguardMapping {
  const classesByObfName = new Map<string, ProguardClassMapping>();
  let currentClass: ProguardClassMapping | null = null;

  for (const rawLine of String(content || "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (!rawLine.startsWith(" ") && !rawLine.startsWith("\t")) {
      const clsMatch = CLASS_HEADER_RE.exec(trimmed);
      if (clsMatch) {
        currentClass = {
          origClass: clsMatch[1],
          obfClass: clsMatch[2],
          methodsByObfName: new Map(),
        };
        classesByObfName.set(clsMatch[2], currentClass);
      } else {
        currentClass = null;
      }
      continue;
    }

    if (!currentClass) continue;
    const mMatch = METHOD_LINE_RE.exec(rawLine);
    if (!mMatch) continue;

    const obfStart = mMatch[1] ? Number(mMatch[1]) : null;
    const obfEnd = mMatch[2] ? Number(mMatch[2]) : obfStart;
    const origStart = mMatch[6] ? Number(mMatch[6]) : null;
    const origEnd = mMatch[7] ? Number(mMatch[7]) : origStart;
    const entry: ProguardMethodMapping = {
      returnType: mMatch[3],
      origMethod: mMatch[4],
      obfMethod: mMatch[8],
      obfStart,
      obfEnd,
      origStart,
      origEnd,
    };

    const existing = currentClass.methodsByObfName.get(entry.obfMethod) || [];
    existing.push(entry);
    currentClass.methodsByObfName.set(entry.obfMethod, existing);
  }

  return { classesByObfName };
}

const JAVA_STACK_FRAME_RE =
  /^(?:at\s+)?([a-zA-Z0-9_.$]+)\.([a-zA-Z0-9_$<>-]+)\(([^:)]+)(?::(\d+))?\)$/;

/**
 * Retraces an obfuscated JVM/Android stack frame against parsed ProGuard/R8 mapping tables.
 */
export function resolveProguardStackFrame(
  rawLine: string,
  mappings: Array<{ filePath: string; parsed: ParsedProguardMapping }>,
): {
  raw: string;
  symbolicated: true;
  kind: "proguard";
  originalFile: string;
  originalLine: number;
  originalColumn: number;
  functionName: string;
  mapFileUsed: string;
} | null {
  const m = JAVA_STACK_FRAME_RE.exec(rawLine.trim());
  if (!m) return null;

  const [, obfClass, obfMethod, sourceLabel, lineStr] = m;
  const obfLine = lineStr ? Number(lineStr) : null;

  for (const mapEntry of mappings) {
    const cls = mapEntry.parsed.classesByObfName.get(obfClass);
    if (!cls) continue;

    const candidates = cls.methodsByObfName.get(obfMethod) || [];
    let best: ProguardMethodMapping | null = null;

    if (obfLine !== null) {
      best =
        candidates.find(
          (c) =>
            c.obfStart !== null &&
            c.obfEnd !== null &&
            obfLine >= c.obfStart &&
            obfLine <= c.obfEnd,
        ) || null;
    }
    if (!best && candidates.length > 0) {
      best = candidates[0];
    }

    const origMethod = best ? best.origMethod : obfMethod;
    let origLine = obfLine ?? 1;
    if (best && best.origStart !== null) {
      if (obfLine !== null && best.obfStart !== null) {
        origLine = best.origStart + Math.max(0, obfLine - best.obfStart);
      } else {
        origLine = best.origStart;
      }
    }

    const topClass = cls.origClass.split("$")[0];
    const originalFile =
      sourceLabel && sourceLabel !== "SourceFile" && sourceLabel !== "Unknown Source"
        ? sourceLabel
        : `${topClass.replace(/\./g, "/")}.java`;

    return {
      raw: rawLine,
      symbolicated: true,
      kind: "proguard",
      originalFile,
      originalLine: origLine,
      originalColumn: 1,
      functionName: `${cls.origClass}.${origMethod}`,
      mapFileUsed: mapEntry.filePath,
    };
  }

  return null;
}
