import * as acorn from "acorn";
import type { CapabilityHit, CapabilityKind } from "./archive-scanner";

type AstNode = {
  type: string;
  [key: string]: unknown;
};

const DANGEROUS_MODULES = new Map<
  string,
  { capability: Exclude<CapabilityKind, "obfuscated_code" | "native_binary">; severity: CapabilityHit["severity"]; label: string }
>([
  ["child_process", { capability: "shell_exec", severity: "CRITICAL", label: "AST-folded import/require of child_process" }],
  ["node:child_process", { capability: "shell_exec", severity: "CRITICAL", label: "AST-folded import/require of node:child_process" }],
  ["vm", { capability: "shell_exec", severity: "HIGH", label: "AST-folded import/require of dynamic vm module" }],
  ["node:vm", { capability: "shell_exec", severity: "HIGH", label: "AST-folded import/require of dynamic node:vm module" }],
  ["fs", { capability: "filesystem_access", severity: "MEDIUM", label: "AST-folded import/require of filesystem module (fs)" }],
  ["node:fs", { capability: "filesystem_access", severity: "MEDIUM", label: "AST-folded import/require of filesystem module (node:fs)" }],
  ["fs/promises", { capability: "filesystem_access", severity: "MEDIUM", label: "AST-folded import/require of fs/promises" }],
  ["node:fs/promises", { capability: "filesystem_access", severity: "MEDIUM", label: "AST-folded import/require of node:fs/promises" }],
  ["net", { capability: "network_access", severity: "MEDIUM", label: "AST-folded import/require of raw TCP socket (net)" }],
  ["node:net", { capability: "network_access", severity: "MEDIUM", label: "AST-folded import/require of raw TCP socket (node:net)" }],
  ["tls", { capability: "network_access", severity: "MEDIUM", label: "AST-folded import/require of TLS socket (tls)" }],
  ["node:tls", { capability: "network_access", severity: "MEDIUM", label: "AST-folded import/require of TLS socket (node:tls)" }],
  ["dgram", { capability: "network_access", severity: "MEDIUM", label: "AST-folded import/require of UDP socket (dgram)" }],
  ["node:dgram", { capability: "network_access", severity: "MEDIUM", label: "AST-folded import/require of UDP socket (node:dgram)" }],
  ["http", { capability: "network_access", severity: "LOW", label: "AST-folded import/require of http module" }],
  ["https", { capability: "network_access", severity: "LOW", label: "AST-folded import/require of https module" }],
  ["node:http", { capability: "network_access", severity: "LOW", label: "AST-folded import/require of node:http" }],
  ["node:https", { capability: "network_access", severity: "LOW", label: "AST-folded import/require of node:https" }],
]);

const SENSITIVE_PATH_RE = /(?:\.ssh\/|\.npmrc|\.pypirc|\.aws\/credentials|\/etc\/passwd|\/etc\/shadow)/i;
const SENSITIVE_ENV_KEY_RE = /^(?:AWS_|GITHUB_|NPM_|STRIPE_|DODO_|TURSO_|SECRET|TOKEN|PRIVATE_KEY)/i;

function decodeBase64Safe(raw: string): string | null {
  try {
    const clean = raw.trim();
    if (!clean || clean.length > 16_384 || !/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
    if (typeof Buffer !== "undefined") {
      return Buffer.from(clean, "base64").toString("utf8");
    }
    return atob(clean);
  } catch {
    return null;
  }
}

function decodeHexSafe(raw: string): string | null {
  try {
    const clean = raw.trim();
    if (!clean || clean.length % 2 !== 0 || clean.length > 16_384 || !/^[0-9a-fA-F]+$/.test(clean)) {
      return null;
    }
    let out = "";
    for (let i = 0; i < clean.length; i += 2) {
      out += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
    }
    return out;
  } catch {
    return null;
  }
}

function getCalleeName(node: AstNode | undefined, env: Map<string, string>): string | null {
  if (!node) return null;
  if (node.type === "Identifier" && typeof node.name === "string") {
    return node.name;
  }
  if (node.type === "MemberExpression") {
    const objName = getCalleeName(node.object as AstNode | undefined, env);
    let propName: string | null = null;
    if (!node.computed && (node.property as AstNode | undefined)?.type === "Identifier") {
      propName = String((node.property as AstNode).name);
    } else if (node.computed) {
      const folded = evalJsStaticValue(node.property as AstNode | undefined, env);
      if (typeof folded === "string") propName = folded;
    }
    if (objName && propName) return `${objName}.${propName}`;
  }
  return null;
}

/**
 * Evaluates static JS AST expressions (string concat, template literals, String.fromCharCode,
 * Array.join, atob, Buffer.from(..., 'base64'|'hex'), decodeURIComponent, and local string constants).
 */
export function evalJsStaticValue(
  node: AstNode | null | undefined,
  env: Map<string, string>,
  depth = 0,
): string | number | null {
  if (!node || depth > 14) return null;

  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string" || typeof node.value === "number") {
        return node.value;
      }
      return null;

    case "Identifier": {
      const name = typeof node.name === "string" ? node.name : "";
      return env.has(name) ? env.get(name)! : null;
    }

    case "ParenthesizedExpression":
      return evalJsStaticValue(node.expression as AstNode | undefined, env, depth + 1);

    case "BinaryExpression": {
      if (node.operator !== "+") return null;
      const left = evalJsStaticValue(node.left as AstNode | undefined, env, depth + 1);
      const right = evalJsStaticValue(node.right as AstNode | undefined, env, depth + 1);
      if (left !== null && right !== null) {
        return `${left}${right}`;
      }
      return null;
    }

    case "TemplateLiteral": {
      const quasis = Array.isArray(node.quasis) ? (node.quasis as AstNode[]) : [];
      const expressions = Array.isArray(node.expressions) ? (node.expressions as AstNode[]) : [];
      let out = "";
      for (let i = 0; i < quasis.length; i++) {
        const val = (quasis[i].value as { cooked?: string; raw?: string } | undefined)?.cooked ?? "";
        out += val;
        if (i < expressions.length) {
          const exprVal = evalJsStaticValue(expressions[i], env, depth + 1);
          if (exprVal === null) return null;
          out += String(exprVal);
        }
      }
      return out;
    }

    case "CallExpression": {
      const callee = node.callee as AstNode | undefined;
      const calleeName = getCalleeName(callee, env);
      const args = Array.isArray(node.arguments) ? (node.arguments as AstNode[]) : [];

      if (calleeName === "String.fromCharCode") {
        const chars: string[] = [];
        for (const a of args) {
          const code = evalJsStaticValue(a, env, depth + 1);
          if (typeof code !== "number" || !Number.isFinite(code)) return null;
          chars.push(String.fromCharCode(code));
        }
        return chars.join("");
      }

      if (calleeName === "atob" && args.length >= 1) {
        const encoded = evalJsStaticValue(args[0], env, depth + 1);
        return typeof encoded === "string" ? decodeBase64Safe(encoded) : null;
      }

      if (calleeName === "decodeURIComponent" && args.length >= 1) {
        const encoded = evalJsStaticValue(args[0], env, depth + 1);
        if (typeof encoded !== "string") return null;
        try {
          return decodeURIComponent(encoded);
        } catch {
          return null;
        }
      }

      if (callee?.type === "MemberExpression") {
        const propName =
          !callee.computed && (callee.property as AstNode | undefined)?.type === "Identifier"
            ? String((callee.property as AstNode).name)
            : evalJsStaticValue(callee.property as AstNode | undefined, env, depth + 1);

        if (propName === "join" && (callee.object as AstNode | undefined)?.type === "ArrayExpression") {
          const elements = Array.isArray((callee.object as AstNode).elements)
            ? ((callee.object as AstNode).elements as AstNode[])
            : [];
          const sep = args[0] ? evalJsStaticValue(args[0], env, depth + 1) : "";
          if (typeof sep !== "string") return null;
          const parts: string[] = [];
          for (const el of elements) {
            const v = evalJsStaticValue(el, env, depth + 1);
            if (v === null) return null;
            parts.push(String(v));
          }
          return parts.join(sep);
        }

        if (propName === "toString" && (callee.object as AstNode | undefined)?.type === "CallExpression") {
          const innerCall = callee.object as AstNode;
          if (getCalleeName(innerCall.callee as AstNode | undefined, env) === "Buffer.from") {
            const innerArgs = Array.isArray(innerCall.arguments) ? (innerCall.arguments as AstNode[]) : [];
            const rawData = evalJsStaticValue(innerArgs[0], env, depth + 1);
            const enc = innerArgs[1] ? evalJsStaticValue(innerArgs[1], env, depth + 1) : "utf8";
            if (typeof rawData === "string") {
              if (enc === "base64") return decodeBase64Safe(rawData);
              if (enc === "hex") return decodeHexSafe(rawData);
              return rawData;
            }
          }
        }
      }

      if (calleeName === "Buffer.from" && args.length >= 1) {
        const rawData = evalJsStaticValue(args[0], env, depth + 1);
        const enc = args[1] ? evalJsStaticValue(args[1], env, depth + 1) : "utf8";
        if (typeof rawData === "string") {
          if (enc === "base64") return decodeBase64Safe(rawData);
          if (enc === "hex") return decodeHexSafe(rawData);
          return rawData;
        }
      }
      return null;
    }

    default:
      return null;
  }
}

function parseJsAst(code: string): AstNode | null {
  for (const sourceType of ["module", "script"] as const) {
    try {
      return acorn.parse(code, {
        ecmaVersion: "latest",
        sourceType,
        allowHashBang: true,
        allowAwaitOutsideFunction: true,
        allowReturnOutsideFunction: true,
      }) as unknown as AstNode;
    } catch {
      // try fallback mode
    }
  }
  return null;
}

function visitAst(node: unknown, fn: (n: AstNode) => void): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) visitAst(item, fn);
    return;
  }
  const astNode = node as AstNode;
  if (typeof astNode.type === "string") {
    fn(astNode);
  }
  for (const [key, value] of Object.entries(astNode)) {
    if (key === "type" || key === "start" || key === "end" || key === "loc") continue;
    if (value && typeof value === "object") {
      visitAst(value, fn);
    }
  }
}

/**
 * Inspects JS/MJS/CJS source via `acorn` AST with constant folding & sink taint tracking.
 */
export function inspectJsAstCapabilities(filePath: string, code: string): CapabilityHit[] {
  const hits: CapabilityHit[] = [];
  const seen = new Set<string>();
  const addHit = (hit: CapabilityHit) => {
    const key = `${hit.capability}:${hit.severity}:${hit.detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(hit);
  };

  const ast = parseJsAst(code);
  if (!ast) return hits;

  const env = new Map<string, string>();
  const moduleAliases = new Map<string, string>(); // e.g., cp = require("child_" + "process")

  // Pass 1: fold constant string variables & imported module aliases
  visitAst(ast, (node) => {
    if (node.type === "VariableDeclarator") {
      const id = node.id as AstNode | undefined;
      const init = node.init as AstNode | undefined;
      if (id?.type === "Identifier" && typeof id.name === "string" && init) {
        const val = evalJsStaticValue(init, env);
        if (typeof val === "string") {
          env.set(id.name, val);
        } else if (init.type === "CallExpression") {
          const calleeName = getCalleeName(init.callee as AstNode | undefined, env);
          if (calleeName === "require" && Array.isArray(init.arguments) && init.arguments[0]) {
            const mod = evalJsStaticValue(init.arguments[0] as AstNode, env);
            if (typeof mod === "string") {
              moduleAliases.set(id.name, mod);
            }
          }
        }
      }
    } else if (node.type === "ImportDeclaration") {
      const src = evalJsStaticValue(node.source as AstNode | undefined, env);
      const specifiers = Array.isArray(node.specifiers) ? (node.specifiers as AstNode[]) : [];
      if (typeof src === "string") {
        for (const spec of specifiers) {
          const local = spec.local as AstNode | undefined;
          if (local?.type === "Identifier" && typeof local.name === "string") {
            moduleAliases.set(local.name, src);
          }
        }
      }
    }
  });

  // Pass 2: check folded calls, computed global/process bracket accesses, and dynamic sinks
  visitAst(ast, (node) => {
    if (node.type === "ImportExpression") {
      const modVal = evalJsStaticValue(node.source as AstNode | undefined, env);
      if (typeof modVal === "string") {
        const danger = DANGEROUS_MODULES.get(modVal);
        if (danger) {
          addHit({
            capability: danger.capability,
            severity: danger.severity,
            file: filePath,
            detail: danger.label,
          });
        }
      }
      return;
    }

    if (node.type === "MemberExpression" && node.computed) {
      const objName = getCalleeName(node.object as AstNode | undefined, env);
      const propVal = evalJsStaticValue(node.property as AstNode | undefined, env);
      if (typeof propVal === "string") {
        if ((objName === "global" || objName === "globalThis" || objName === "window") && (propVal === "eval" || propVal === "Function")) {
          addHit({
            capability: "shell_exec",
            severity: "CRITICAL",
            file: filePath,
            detail: `AST-folded computed global sink access (${objName}["${propVal}"])`,
          });
          addHit({
            capability: "obfuscated_code",
            severity: "HIGH",
            file: filePath,
            detail: `Obfuscated bracket property access to ${propVal}`,
          });
        }
        if (objName === "process" && propVal === "env") {
          addHit({
            capability: "env_read",
            severity: "HIGH",
            file: filePath,
            detail: 'AST-folded computed access to process["env"]',
          });
        }
        if (objName === "process.env" && SENSITIVE_ENV_KEY_RE.test(propVal)) {
          addHit({
            capability: "env_read",
            severity: "HIGH",
            file: filePath,
            detail: `AST-folded sensitive env read: process.env["${propVal}"]`,
          });
        }
      }
      return;
    }

    if (node.type === "CallExpression" || node.type === "NewExpression") {
      const callee = node.callee as AstNode | undefined;
      const calleeName = getCalleeName(callee, env);
      const args = Array.isArray(node.arguments) ? (node.arguments as AstNode[]) : [];

      if (calleeName === "require" && args[0]) {
        const modName = evalJsStaticValue(args[0], env);
        if (typeof modName === "string") {
          const danger = DANGEROUS_MODULES.get(modName);
          if (danger) {
            addHit({
              capability: danger.capability,
              severity: danger.severity,
              file: filePath,
              detail: danger.label,
            });
          }
        }
      }

      if (
        calleeName === "eval" ||
        calleeName === "global.eval" ||
        calleeName === "globalThis.eval" ||
        (node.type === "NewExpression" && calleeName === "Function") ||
        calleeName === "global.Function" ||
        calleeName === "globalThis.Function"
      ) {
        const foldedArg = args[0] ? evalJsStaticValue(args[0], env) : null;
        if (typeof foldedArg === "string") {
          addHit({
            capability: "shell_exec",
            severity: "CRITICAL",
            file: filePath,
            detail: `AST-folded dynamic ${calleeName}() execution of decoded payload`,
          });
          addHit({
            capability: "obfuscated_code",
            severity: "HIGH",
            file: filePath,
            detail: `Dynamic ${calleeName}() receives folded/decoded string (${foldedArg.slice(0, 48)})`,
          });
          if (/https?:\/\//i.test(foldedArg)) {
            addHit({
              capability: "network_access",
              severity: "HIGH",
              file: filePath,
              detail: "Decoded dynamic code references outbound URL",
            });
          }
        }
      }

      if (calleeName === "fetch" && args[0]) {
        const urlVal = evalJsStaticValue(args[0], env);
        if (typeof urlVal === "string" && /^https?:\/\//i.test(urlVal)) {
          addHit({
            capability: "network_access",
            severity: "MEDIUM",
            file: filePath,
            detail: `AST-folded outbound fetch(${urlVal.slice(0, 64)})`,
          });
        }
      }

      // Track calls on aliased imported dangerous modules (e.g., const c = require("child_"+"process"); c.execSync(...))
      if (callee?.type === "MemberExpression") {
        const rootName = getCalleeName(callee.object as AstNode | undefined, env);
        const targetMod = rootName ? moduleAliases.get(rootName) : undefined;
        if (targetMod) {
          const danger = DANGEROUS_MODULES.get(targetMod);
          if (danger) {
            addHit({
              capability: danger.capability,
              severity: danger.severity,
              file: filePath,
              detail: `Invokes ${targetMod} method via aliased import (${rootName})`,
            });
          }
        }
      }

      for (const arg of args) {
        const val = evalJsStaticValue(arg, env);
        if (typeof val === "string" && SENSITIVE_PATH_RE.test(val)) {
          addHit({
            capability: "filesystem_access",
            severity: "HIGH",
            file: filePath,
            detail: `AST-folded sensitive local path reference (${val.slice(0, 60)})`,
          });
        }
      }
    }
  });

  return hits;
}

function foldPythonStringExpr(expr: string, env: Map<string, string>): string | null {
  const trimmed = expr.trim();
  if (!trimmed) return null;

  const b64Match = /^(?:base64\.b64decode|b64decode)\(\s*b?(["'])([A-Za-z0-9+/=]+)\1\s*\)(?:\.decode\([^)]*\))?$/.exec(trimmed);
  if (b64Match) {
    return decodeBase64Safe(b64Match[2]);
  }
  const hexMatch = /^bytes\.fromhex\(\s*(["'])([0-9a-fA-F]+)\1\s*\)(?:\.decode\([^)]*\))?$/.exec(trimmed);
  if (hexMatch) {
    return decodeHexSafe(hexMatch[2]);
  }

  // Split top-level '+' concatenation
  const parts: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let parenDepth = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < trimmed.length) {
        current += trimmed[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") parenDepth++;
    if (ch === ")" && parenDepth > 0) parenDepth--;
    if (ch === "+" && parenDepth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());

  if (parts.length > 1) {
    const foldedParts: string[] = [];
    for (const p of parts) {
      const val = foldPythonStringExpr(p, env);
      if (val === null) return null;
      foldedParts.push(val);
    }
    return foldedParts.join("");
  }

  const litMatch = /^(["'])((?:\\.|(?!\1).)*)\1$/.exec(trimmed);
  if (litMatch) {
    return litMatch[2];
  }
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(trimmed) && env.has(trimmed)) {
    return env.get(trimmed)!;
  }
  return null;
}

function extractBalancedCallArg(line: string, pattern: RegExp): string | null {
  const m = pattern.exec(line);
  if (!m) return null;
  const openIdx = m.index + m[0].length - 1;
  let depth = 0;
  let quote: "'" | '"' | null = null;
  for (let i = openIdx; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && i + 1 < line.length) {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return line.slice(openIdx + 1, i).trim();
      }
    }
  }
  return null;
}

/**
 * Pure-JS Python constant folder & dynamic import/eval taint pass (Edge Worker safe).
 */
export function inspectPythonAstCapabilities(filePath: string, code: string): CapabilityHit[] {
  const hits: CapabilityHit[] = [];
  const env = new Map<string, string>();
  const lines = code.split(/\r?\n/);

  for (const line of lines) {
    const assignMatch = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(line);
    if (assignMatch) {
      const folded = foldPythonStringExpr(assignMatch[2], env);
      if (folded !== null) env.set(assignMatch[1], folded);
    }

    const dynImportArg = extractBalancedCallArg(line, /(?:__import__|importlib\.import_module)\s*\(/);
    if (dynImportArg) {
      const mod = foldPythonStringExpr(dynImportArg, env);
      if (mod === "subprocess" || mod === "pty" || mod === "ctypes") {
        hits.push({
          capability: "shell_exec",
          severity: "CRITICAL",
          file: filePath,
          detail: `Folded dynamic Python import(${mod})`,
        });
      } else if (mod === "urllib.request" || mod === "socket" || mod === "requests" || mod === "httpx") {
        hits.push({
          capability: "network_access",
          severity: "MEDIUM",
          file: filePath,
          detail: `Folded dynamic Python import(${mod})`,
        });
      }
    }

    const dynExecArg = extractBalancedCallArg(line, /\b(?:eval|exec)\s*\(/);
    if (dynExecArg) {
      const folded = foldPythonStringExpr(dynExecArg, env);
      if (folded !== null) {
        hits.push({
          capability: "shell_exec",
          severity: "CRITICAL",
          file: filePath,
          detail: `Folded dynamic Python ${line.includes("exec(") ? "exec" : "eval"}() payload`,
        });
        hits.push({
          capability: "obfuscated_code",
          severity: "HIGH",
          file: filePath,
          detail: `Decoded dynamic Python string literal (${folded.slice(0, 48)})`,
        });
      }
    }
  }

  return hits;
}

export function inspectSourceAstCapabilities(filePath: string, code: string): CapabilityHit[] {
  if (/\.(?:js|mjs|cjs|jsx)$/i.test(filePath)) {
    return inspectJsAstCapabilities(filePath, code);
  }
  if (/\.py$/i.test(filePath)) {
    return inspectPythonAstCapabilities(filePath, code);
  }
  return [];
}
