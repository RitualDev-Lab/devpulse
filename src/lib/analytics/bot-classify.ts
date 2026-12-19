export type TrafficActorKind = "human" | "ai_crawler" | "search_crawler" | "automated_bot";

export interface UserAgentClassification {
  kind: TrafficActorKind;
  botName: string | null;
}

const AI_CRAWLER_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: "GPTBot", re: /\bGPTBot\b/i },
  { name: "OAI-SearchBot", re: /\bOAI-SearchBot\b/i },
  { name: "ChatGPT-User", re: /\bChatGPT-User\b/i },
  { name: "ClaudeBot", re: /\bClaudeBot\b|\bClaude-Web\b|\banthropic-ai\b/i },
  { name: "PerplexityBot", re: /\bPerplexityBot\b/i },
  { name: "Google-Extended", re: /\bGoogle-Extended\b/i },
  { name: "Applebot-Extended", re: /\bApplebot-Extended\b/i },
  { name: "Bytespider", re: /\bBytespider\b/i },
  { name: "CCBot", re: /\bCCBot\b/i },
  { name: "Meta-ExternalAgent", re: /\bmeta-externalagent\b/i },
];

const SEARCH_CRAWLER_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: "Googlebot", re: /\bGooglebot\b|\bGoogle-InspectionTool\b/i },
  { name: "Bingbot", re: /\bBingbot\b|\bBingPreview\b/i },
  { name: "DuckDuckBot", re: /\bDuckDuckBot\b/i },
  { name: "Applebot", re: /\bApplebot\b/i },
  { name: "YandexBot", re: /\bYandex(?:Bot)?\b/i },
  { name: "Slurp", re: /\bSlurp\b/i },
  { name: "PetalBot", re: /\bPetalBot\b/i },
  { name: "Baiduspider", re: /\bBaiduspider\b/i },
  { name: "Semrush/Ahrefs", re: /\b(?:SemrushBot|AhrefsBot|MJ12bot|DotBot)\b/i },
  { name: "SocialPreview", re: /\b(?:facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|whatsapp|telegrambot)\b/i },
];

const AUTOMATED_BOT_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: "HeadlessBrowser", re: /\b(?:headlesschrome|puppeteer|playwright|selenium)\b/i },
  { name: "Lighthouse/Speed", re: /\b(?:lighthouse|pagespeed|gtmetrix)\b/i },
  { name: "UptimeMonitor", re: /\b(?:pingdom|uptimerobot)\b/i },
  { name: "ScriptClient", re: /^(?:curl|wget|python-requests|python-urllib|go-http-client|node-fetch|undici|axios)\b/i },
  { name: "GenericBot", re: /\b(?:bot|crawler|spider)\b/i },
];

export function classifyUserAgent(userAgent?: string | null): UserAgentClassification {
  const ua = (userAgent || "").trim();
  if (!ua) return { kind: "human", botName: null };

  for (const p of AI_CRAWLER_PATTERNS) {
    if (p.re.test(ua)) return { kind: "ai_crawler", botName: p.name };
  }
  for (const p of SEARCH_CRAWLER_PATTERNS) {
    if (p.re.test(ua)) return { kind: "search_crawler", botName: p.name };
  }
  for (const p of AUTOMATED_BOT_PATTERNS) {
    if (p.re.test(ua)) return { kind: "automated_bot", botName: p.name };
  }
  return { kind: "human", botName: null };
}

export interface BotTrafficSummary {
  totalBotHits: number;
  aiCrawlerHits: number;
  searchCrawlerHits: number;
  automatedBotHits: number;
  humanSessions: number;
  humanSharePct: number;
  topBots: Array<{ name: string; kind: Exclude<TrafficActorKind, "human">; hits: number }>;
}

export function buildBotTrafficSummary(input: {
  humanSessions: number;
  hourlyBotRows: Array<{ sourceType: string; hits: number }>;
  botCrawlEventRows: Array<{ name: string; botKind?: string | null; count: number }>;
}): BotTrafficSummary {
  let aiCrawlerHits = 0;
  let searchCrawlerHits = 0;
  let automatedBotHits = 0;

  for (const r of input.hourlyBotRows) {
    const h = Number(r.hits || 0);
    if (r.sourceType === "ai_crawler") aiCrawlerHits += h;
    else if (r.sourceType === "search_crawler") searchCrawlerHits += h;
    else if (r.sourceType === "automated_bot") automatedBotHits += h;
  }

  const totalBotHits = aiCrawlerHits + searchCrawlerHits + automatedBotHits;
  const totalInteractions = Math.max(0, input.humanSessions) + totalBotHits;
  const humanSharePct =
    totalInteractions > 0
      ? Number(((Math.max(0, input.humanSessions) / totalInteractions) * 100).toFixed(1))
      : 100;

  const topBots = input.botCrawlEventRows
    .map((r) => {
      const botName = r.name.replace(/^bot_crawl:/, "");
      const kind: Exclude<TrafficActorKind, "human"> =
        r.botKind === "ai_crawler" || r.botKind === "search_crawler"
          ? r.botKind
          : classifyUserAgent(botName).kind === "human"
          ? "automated_bot"
          : (classifyUserAgent(botName).kind as Exclude<TrafficActorKind, "human">);
      return { name: botName, kind, hits: Number(r.count || 0) };
    })
    .filter((b) => b.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 10);

  return {
    totalBotHits,
    aiCrawlerHits,
    searchCrawlerHits,
    automatedBotHits,
    humanSessions: Math.max(0, input.humanSessions),
    humanSharePct,
    topBots,
  };
}
