export interface VirtualWindowRange {
  startIndex: number;
  endIndex: number;
  offsetTop: number;
  offsetBottom: number;
  totalHeight: number;
}

export function computeVirtualWindow(params: {
  totalCount: number;
  scrollTop: number;
  viewportHeight: number;
  estimatedRowHeight: number;
  overscan?: number;
}): VirtualWindowRange {
  const totalCount = Math.max(0, Math.floor(params.totalCount));
  const rowHeight = Math.max(24, params.estimatedRowHeight || 64);
  const totalHeight = totalCount * rowHeight;

  if (totalCount === 0) {
    return { startIndex: 0, endIndex: -1, offsetTop: 0, offsetBottom: 0, totalHeight: 0 };
  }

  const overscan = Math.max(1, params.overscan ?? 6);
  const safeScrollTop = Math.max(0, params.scrollTop);
  const safeViewport = Math.max(rowHeight, params.viewportHeight || 480);

  const visibleStart = Math.floor(safeScrollTop / rowHeight);
  const visibleEnd = Math.ceil((safeScrollTop + safeViewport) / rowHeight) - 1;

  const startIndex = Math.max(0, visibleStart - overscan);
  const endIndex = Math.min(totalCount - 1, visibleEnd + overscan);

  const offsetTop = startIndex * rowHeight;
  const renderedHeight = (endIndex - startIndex + 1) * rowHeight;
  const offsetBottom = Math.max(0, totalHeight - offsetTop - renderedHeight);

  return {
    startIndex,
    endIndex,
    offsetTop,
    offsetBottom,
    totalHeight,
  };
}
