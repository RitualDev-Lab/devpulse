import { createHash } from "node:crypto";

/** SEO-relevant facts read from one server-rendered HTML document. */
export type PageSignals = {
  title: string | null;
  description: string | null;
  canonical: string | null;
  /** Lowercased, comma-joined content of robots / googlebot meta tags. */
  robotsDirectives: string;
  h1Count: number;
  lang: string | null;
  imagesMissingAlt: number;
  hasViewport: boolean;
  /** Raw href values of <a> tags, excluding empty and same-page fragment links. */
  hrefs: string[];
  textLength: number;
  /** Hash of normalized visible text; null when the page has too little text to compare. */
  textHash: string | null;
};

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const MIN_TEXT_FOR_DUPLICATE_CHECK = 200;
const ATTRIBUTE_PATTERN = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

export function decodeEntities(value: string): string {
  return value.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith("#")) {
      const isHex = body[1] === "x" || body[1] === "X";
      const code = isHex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Reads attributes from a single start tag. Names are lowercased; the first occurrence wins. */
export function readAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const inner = tag.replace(/^<[^\s>/]+/, "").replace(/\/?>$/, "");
  for (const match of inner.matchAll(ATTRIBUTE_PATTERN)) {
    const name = match[1].toLowerCase();
    if (!attributes.has(name)) {
      attributes.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ""));
    }
  }
  return attributes;
}

/** Removes comments and elements whose text is not visible page content. */
function stripNoise(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, " ");
}

export function extractPageSignals(html: string): PageSignals {
  const cleaned = stripNoise(html);

  const titleMatch = cleaned.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const title = titleMatch ? collapse(decodeEntities(titleMatch[1])) || null : null;

  let description: string | null = null;
  let robotsDirectives = "";
  let hasViewport = false;
  for (const tag of cleaned.match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes = readAttributes(tag);
    const key = (attributes.get("name") ?? attributes.get("property") ?? "").trim().toLowerCase();
    const content = collapse(attributes.get("content") ?? "");
    if (key === "description" && description === null && content) description = content;
    if (key === "robots" || key === "googlebot") robotsDirectives += `${content.toLowerCase()},`;
    if (key === "viewport") hasViewport = true;
  }

  let canonical: string | null = null;
  for (const tag of cleaned.match(/<link\b[^>]*>/gi) ?? []) {
    const attributes = readAttributes(tag);
    const rel = (attributes.get("rel") ?? "").toLowerCase().split(/\s+/);
    const href = (attributes.get("href") ?? "").trim();
    if (rel.includes("canonical") && href && canonical === null) canonical = href;
  }

  const htmlTag = cleaned.match(/<html\b[^>]*>/i);
  const lang = htmlTag ? (readAttributes(htmlTag[0]).get("lang") ?? "").trim() || null : null;

  let imagesMissingAlt = 0;
  for (const tag of cleaned.match(/<img\b[^>]*>/gi) ?? []) {
    if (!readAttributes(tag).has("alt")) imagesMissingAlt += 1;
  }

  const hrefs: string[] = [];
  for (const tag of cleaned.match(/<a\b[^>]*>/gi) ?? []) {
    const href = (readAttributes(tag).get("href") ?? "").trim();
    if (href && !href.startsWith("#")) hrefs.push(href);
  }

  const text = collapse(decodeEntities(cleaned.replace(/<[^>]+>/g, " "))).toLowerCase();
  const textHash =
    text.length >= MIN_TEXT_FOR_DUPLICATE_CHECK ? createHash("sha256").update(text).digest("hex") : null;

  return {
    title,
    description,
    canonical,
    robotsDirectives,
    h1Count: (cleaned.match(/<h1\b/gi) ?? []).length,
    lang,
    imagesMissingAlt,
    hasViewport,
    hrefs,
    textLength: text.length,
    textHash,
  };
}
