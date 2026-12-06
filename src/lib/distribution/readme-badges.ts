/** Badge types served by src/app/api/badge/[type]/[slug]/route.ts. */
export const README_BADGE_TYPES = [
  { type: "downloads", label: "DevPulse Downloads" },
  { type: "health", label: "DevPulse Health" },
  { type: "security", label: "DevPulse Security" },
  { type: "stars", label: "DevPulse Stars" },
] as const;

export interface ReadmeBadge {
  type: (typeof README_BADGE_TYPES)[number]["type"];
  label: string;
  imageUrl: string;
  markdown: string;
}

/** Markdown image snippets for a project's README, served from the app's own badge endpoints. */
export function buildReadmeBadges(baseUrl: string, slug: string): ReadmeBadge[] {
  const origin = baseUrl.replace(/\/$/, "");
  const safeSlug = encodeURIComponent(slug);
  return README_BADGE_TYPES.map(({ type, label }) => {
    const imageUrl = `${origin}/api/badge/${type}/${safeSlug}.svg`;
    return { type, label, imageUrl, markdown: `![${label}](${imageUrl})` };
  });
}
