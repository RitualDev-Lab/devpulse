"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { computeVirtualWindow } from "@/lib/ui/virtual-window";

interface VirtualizedLogListProps<T> {
  items: T[];
  estimatedRowHeight?: number;
  maxHeightPx?: number;
  overscan?: number;
  getKey: (item: T, index: number) => string;
  renderRow: (item: T, index: number) => React.ReactNode;
  ariaLabel?: string;
}

export function VirtualizedLogList<T>({
  items,
  estimatedRowHeight = 68,
  maxHeightPx = 640,
  overscan = 6,
  getKey,
  renderRow,
  ariaLabel = "Virtualized log stream",
}: VirtualizedLogListProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(maxHeightPx);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    setViewportHeight(el.clientHeight || maxHeightPx);
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect?.height) setViewportHeight(rect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [maxHeightPx]);

  const windowRange = useMemo(
    () =>
      computeVirtualWindow({
        totalCount: items.length,
        scrollTop,
        viewportHeight,
        estimatedRowHeight,
        overscan,
      }),
    [items.length, scrollTop, viewportHeight, estimatedRowHeight, overscan]
  );

  const visibleSlice = useMemo(() => {
    if (windowRange.endIndex < windowRange.startIndex) return [];
    return items.slice(windowRange.startIndex, windowRange.endIndex + 1);
  }, [items, windowRange.startIndex, windowRange.endIndex]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
      tabIndex={0}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      style={{ maxHeight: `${maxHeightPx}px` }}
      className="overflow-y-auto divide-y divide-zinc-800/70 font-mono text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
    >
      <div
        role="table"
        aria-label={ariaLabel}
        aria-rowcount={items.length}
        data-virtualized-window={`${windowRange.startIndex}:${windowRange.endIndex}:${items.length}`}
      >
        <div
          role="rowgroup"
          className="divide-y divide-zinc-800/70"
          style={{
            paddingTop: windowRange.offsetTop > 0 ? `${windowRange.offsetTop}px` : undefined,
            paddingBottom: windowRange.offsetBottom > 0 ? `${windowRange.offsetBottom}px` : undefined,
          }}
        >
          {visibleSlice.map((item, idx) => {
            const actualIndex = windowRange.startIndex + idx;
            return (
              <div key={getKey(item, actualIndex)} role="row" aria-rowindex={actualIndex + 1}>
                <div role="cell" className="min-w-0">
                  {renderRow(item, actualIndex)}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
