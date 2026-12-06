export type BacklinkImportRow = {
  sourceUrl: string;
  targetUrl: string | null;
  anchorText: string | null;
  linkCount: number | null;
};

export type BacklinkImportResult = {
  rows: BacklinkImportRow[];
  importedAt: string;
  totalRows: number;
  truncated: boolean;
};

export const MAX_BACKLINK_CSV_BYTES = 2_000_000;
export const MAX_BACKLINK_ROWS = 1_000;

function parseCsv(csv: string): { rows: string[][]; truncated: boolean } | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let afterQuote = false;
  let truncated = false;
  const maxRows = MAX_BACKLINK_ROWS * 2 + 2;
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (quoted) {
      if (char === '"' && csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        cell += char;
        if (cell.length > 10_000) return null;
      }
    } else if (char === '"' && cell.trim().length === 0 && !afterQuote) {
      cell = "";
      quoted = true;
    } else if (char === ",") {
      if (row.length >= 127) return null;
      row.push(cell.trim());
      cell = "";
      afterQuote = false;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && csv[i + 1] === "\n") i++;
      if (row.length >= 128) return null;
      row.push(cell.trim());
      if (row.some((value) => value.length > 0)) {
        rows.push(row);
        if (rows.length >= maxRows) {
          truncated = i < csv.length - 1;
          break;
        }
      }
      row = [];
      cell = "";
      afterQuote = false;
    } else {
      if (afterQuote && char !== " " && char !== "\t") return null;
      if (!afterQuote) {
        cell += char;
        if (cell.length > 10_000) return null;
      }
    }
  }
  if (quoted) return null;
  if (!truncated) {
    if (row.length >= 128) return null;
    row.push(cell.trim());
    if (row.some((value) => value.length > 0)) rows.push(row);
  }
  return { rows, truncated };
}

function normalizeHttpUrl(value: string): string | null {
  try {
    const trimmed = value.trim();
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    // These are public links, but strip query strings to avoid importing incidental identifiers.
    url.search = "";
    url.hash = "";
    const normalized = url.toString();
    return normalized.length <= 2048 ? normalized : null;
  } catch {
    return null;
  }
}

/** Parses the CSV export from Search Console's Links > External links table. */
export function parseSearchConsoleBacklinksCsv(csv: string, importedAt = new Date().toISOString()): BacklinkImportResult {
  if (new TextEncoder().encode(csv).byteLength > MAX_BACKLINK_CSV_BYTES) throw new Error("CSV exceeds the 2 MB limit");
  const parsed = parseCsv(csv.replace(/^\uFEFF/, ""));
  if (!parsed?.rows.length) throw new Error("CSV is empty or malformed");
  const parsedRows = parsed.rows;
  const header = parsedRows[0];
  const normalized = header.map((cell) => cell.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const sourceIndex = normalized.findIndex((cell) => ["sourceurl", "linkingpage", "linkingpageurl", "linkingsite", "toplinkingsite", "toplinkingsites", "source"].includes(cell));
  const targetIndex = normalized.findIndex((cell) => ["targeturl", "targeturlifdifferent", "targetpage", "targetpageurl", "target"].includes(cell));
  const anchorIndex = normalized.findIndex((cell) => ["anchortext", "anchor", "linkingtext"].includes(cell));
  const countIndex = normalized.findIndex((cell) => ["links", "externallinks", "linkcount", "numberoflinks", "linkingpages", "targetpages"].includes(cell));
  if (sourceIndex < 0) {
    throw new Error("CSV must include a Linking page or source URL column from the Search Console Links export");
  }

  const unique = new Map<string, BacklinkImportRow>();
  let truncated = parsed.truncated;
  let seen = 0;
  for (const cells of parsedRows.slice(1)) {
    if (unique.size >= MAX_BACKLINK_ROWS) {
      truncated = true;
      break;
    }
    if (++seen > MAX_BACKLINK_ROWS * 2) {
      truncated = true;
      break;
    }
    const sourceUrl = normalizeHttpUrl(cells[sourceIndex] ?? "");
    const targetValue = targetIndex >= 0 ? (cells[targetIndex] ?? "").trim() : "";
    const targetUrl = targetValue ? normalizeHttpUrl(targetValue) : null;
    if (!sourceUrl || (targetValue && !targetUrl)) continue;
    const anchorText = anchorIndex >= 0 ? (cells[anchorIndex]?.trim().slice(0, 500) || null) : null;
    const rawCount = countIndex >= 0 ? Number((cells[countIndex] ?? "").replace(/,/g, "")) : NaN;
    const linkCount = Number.isSafeInteger(rawCount) && rawCount >= 0 ? rawCount : null;
    const key = `${sourceUrl}\n${targetUrl ?? ""}\n${anchorText ?? ""}`;
    if (unique.has(key)) continue;
    if (unique.size >= MAX_BACKLINK_ROWS) {
      truncated = true;
      break;
    }
    unique.set(key, { sourceUrl, targetUrl, anchorText, linkCount });
  }
  if (!unique.size) throw new Error("CSV contains no valid backlink rows");
  const rows = [...unique.values()];
  return { rows, importedAt, totalRows: rows.length, truncated: truncated || parsedRows.length > MAX_BACKLINK_ROWS * 2 + 2 };
}
