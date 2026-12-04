/**
 * Trims leading and/or trailing occurrences of a single ASCII character in O(n) time
 * without regular-expression backtracking.
 */
export function trimCharEdges(
  input: string,
  ch: string,
  sides: { start?: boolean; end?: boolean } = { start: true, end: true }
): string {
  let start = 0;
  let end = input.length;
  if (sides.start !== false) {
    while (start < end && input[start] === ch) start++;
  }
  if (sides.end !== false) {
    while (end > start && input[end - 1] === ch) end--;
  }
  return input.slice(start, end);
}

/**
 * Safely checks whether a URL string's parsed hostname matches an exact domain or its subdomain.
 */
export function hasExactOrSubdomainHost(
  rawUrl: string | null | undefined,
  expectedHost: string
): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    const target = expectedHost.toLowerCase();
    return host === target || host.endsWith(`.${target}`);
  } catch {
    return false;
  }
}
