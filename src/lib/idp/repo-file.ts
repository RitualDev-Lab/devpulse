/** Reads one file from a GitHub repo via the contents API. Returns null on any failure. */
export async function fetchRepoFileText(
  repoSlug: string,
  filePath: string,
  token?: string | null
): Promise<string | null> {
  if (!repoSlug.includes("/")) return null;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.raw+json",
    "User-Agent": "DevPulse-IDP-Indexer",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(
    `https://api.github.com/repos/${repoSlug}/contents/${filePath.replace(/^\/+/, "")}`,
    { headers, signal: AbortSignal.timeout(4000) }
  ).catch(() => null);
  if (!res || !res.ok) return null;
  return await res.text().catch(() => null);
}
