import type { GridWidgetItem } from "@/lib/layout/grid-engine";

export const DP_GRID_COOKIE_NAME = "dp_grid_v1";

type CompactWidgetTuple = [string, number, number, number, number, 0 | 1];

interface CompactGridCookiePayload {
  v: 1;
  p: string;
  w: CompactWidgetTuple[];
}

export function serializeGridCookiePayload(
  projectId: string,
  widgets: GridWidgetItem[]
): string {
  const payload: CompactGridCookiePayload = {
    v: 1,
    p: String(projectId || ""),
    w: widgets.map((item) => [
      String(item.id).slice(0, 48),
      Math.max(0, Math.min(11, Math.round(Number(item.x) || 0))),
      Math.max(0, Math.round(Number(item.y) || 0)),
      Math.max(1, Math.min(12, Math.round(Number(item.w) || 4))),
      Math.max(1, Math.min(4, Math.round(Number(item.h) || 1))),
      item.isVisible === false ? 0 : 1,
    ]),
  };
  return encodeURIComponent(JSON.stringify(payload));
}

export function parseGridCookiePayload(
  rawCookieValue: string | undefined | null,
  expectedProjectId: string,
  titleLookup?: Record<string, string>
): GridWidgetItem[] | null {
  if (!rawCookieValue || !expectedProjectId) return null;
  try {
    const decoded = decodeURIComponent(rawCookieValue.trim());
    const parsed = JSON.parse(decoded) as Partial<CompactGridCookiePayload>;
    if (parsed.v !== 1 || parsed.p !== expectedProjectId || !Array.isArray(parsed.w)) {
      return null;
    }

    const widgets: GridWidgetItem[] = [];
    for (const tuple of parsed.w) {
      if (!Array.isArray(tuple) || tuple.length < 5) continue;
      const id = String(tuple[0] || "").trim();
      if (!id) continue;
      widgets.push({
        id,
        title: titleLookup?.[id] || id,
        x: Math.max(0, Math.min(11, Math.round(Number(tuple[1]) || 0))),
        y: Math.max(0, Math.round(Number(tuple[2]) || 0)),
        w: Math.max(1, Math.min(12, Math.round(Number(tuple[3]) || 4))),
        h: Math.max(1, Math.min(4, Math.round(Number(tuple[4]) || 1))),
        isVisible: tuple[5] !== 0,
      });
    }

    return widgets.length > 0 ? widgets : null;
  } catch {
    return null;
  }
}

export function writeGridCookieClient(projectId: string, widgets: GridWidgetItem[]): void {
  if (typeof document === "undefined") return;
  const serialized = serializeGridCookiePayload(projectId, widgets);
  // Respect 4 KB HTTP cookie limit safely
  if (serialized.length > 3800) return;
  const secureAttr =
    typeof window !== "undefined" && window.location?.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${DP_GRID_COOKIE_NAME}=${serialized}; Path=/; Max-Age=31536000; SameSite=Lax${secureAttr}`;
}

export function clearGridCookieClient(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${DP_GRID_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`;
}
