import { PUBLIC_APP_URL } from "@/lib/config/app-url";
import type { PrSupplyChainDiffReport } from "@/lib/security/pr-diff";

export const PR_BOT_MARKER = "<!-- devpulse-pr-bot -->";

export interface PrBotCommentInput {
  projectName: string;
  projectSlug: string;
  prNumber: number | string;
  branch?: string | null;
  previewUrl?: string | null;
  webVitalsDelta?: {
    lcpMs?: number | null;
    inpMs?: number | null;
    cls?: number | null;
  } | null;
  vulnerabilities?: Array<{
    packageName: string;
    ecosystem: string;
    severity: string;
    id: string;
  }>;
  touchedCrashes?: Array<{
    errorName: string;
    count: number;
    topFrame?: string | null;
  }>;
  supplyChainDiff?: PrSupplyChainDiffReport | null;
}

export function buildPrIntelligenceComment(input: PrBotCommentInput): string {
  const lines: string[] = [
    PR_BOT_MARKER,
    `### DevPulse PR Intelligence — \`${input.projectName}\` (#${input.prNumber})`,
    "",
  ];

  if (input.branch || input.previewUrl) {
    lines.push(
      `Branch: \`${input.branch || "unknown"}\`${
        input.previewUrl ? ` • Preview: ${input.previewUrl}` : ""
      }`
    );
    lines.push("");
  }

  lines.push("#### 1. Core Web Vitals Preview Budget");
  if (input.webVitalsDelta && (input.webVitalsDelta.lcpMs != null || input.webVitalsDelta.inpMs != null || input.webVitalsDelta.cls != null)) {
    const lcp = input.webVitalsDelta.lcpMs != null ? `${Math.round(input.webVitalsDelta.lcpMs)} ms` : "n/a";
    const inp = input.webVitalsDelta.inpMs != null ? `${Math.round(input.webVitalsDelta.inpMs)} ms` : "n/a";
    const cls = input.webVitalsDelta.cls != null ? input.webVitalsDelta.cls.toFixed(3) : "n/a";
    lines.push(`- **LCP p75:** ${lcp} • **INP p75:** ${inp} • **CLS p75:** ${cls}`);
  } else {
    lines.push("- No regressions detected in preview RUM baseline.");
  }
  lines.push("");

  const vulns = input.vulnerabilities || [];
  lines.push(`#### 2. Dependency & SBOM Security (${vulns.length} advisory check(s))`);
  if (vulns.length === 0) {
    lines.push("- 0 known OSV.dev / deps.dev vulnerabilities across attached packages.");
  } else {
    for (const v of vulns.slice(0, 6)) {
      lines.push(`- **[${v.severity}]** \`${v.packageName}\` (${v.ecosystem}) — \`${v.id}\``);
    }
  }
  lines.push("");

  const crashes = input.touchedCrashes || [];
  lines.push(`#### 3. Related Unresolved Crash Regressions (${crashes.length})`);
  if (crashes.length === 0) {
    lines.push("- No open crash groups match recent frames on this workspace.");
  } else {
    for (const c of crashes.slice(0, 5)) {
      lines.push(
        `- \`${c.errorName}\` (${c.count} occurrences)${c.topFrame ? ` at \`${c.topFrame}\`` : ""}`
      );
    }
  }

  if (input.supplyChainDiff) {
    const diff = input.supplyChainDiff;
    lines.push("");
    lines.push(
      `#### 4. Supply-Chain Lockfile Diff & Capability Gate (${diff.blocked ? "BLOCKED" : "PASSED"})`
    );
    lines.push(`- ${diff.summaryText}`);
    const notable = diff.packages
      .filter((p) => p.blocked || p.riskScore > 0 || p.capabilities.length > 0 || p.watchdogFindings.length > 0)
      .slice(0, 12);
    if (notable.length > 0) {
      lines.push("");
      lines.push("| Package | Change | Capabilities | CVEs / Watchdog | Risk |");
      lines.push("|---|---|---|---|---|");
      for (const item of notable) {
        const ver =
          item.change.changeType === "upgraded"
            ? `${item.change.previousVersion || "?"} -> ${item.change.nextVersion || "?"}`
            : `added ${item.change.nextVersion || "latest"}`;
        const caps =
          item.capabilities.length > 0
            ? item.capabilities.map((c) => `\`${c}\``).join(", ")
            : "none";
        const alerts = [
          ...item.vulnerabilities.map((v) => `${v.severity}:${v.id}`),
          ...item.watchdogFindings.map((w) => `${w.severity}:${w.category}`),
        ]
          .slice(0, 3)
          .join(", ") || "clean";
        lines.push(
          `| \`${item.change.ecosystem}:${item.change.packageName}\` | ${ver} | ${caps} | ${alerts} | **${item.riskScore}/100 (${item.grade})** |`
        );
      }
    }
  }

  lines.push("");
  lines.push(
    `[Open DevPulse Security & Crashes](${PUBLIC_APP_URL}/dashboard/security?project=${encodeURIComponent(
      input.projectSlug
    )})`
  );

  return lines.join("\n");
}

export async function postGitHubPrComment(params: {
  repo: string;
  prNumber: number;
  token: string;
  body: string;
}): Promise<{ ok: boolean; status: number; commentUrl?: string }> {
  const res = await fetch(
    `https://api.github.com/repos/${params.repo}/issues/${params.prNumber}/comments`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "DevPulse-PR-Bot",
      },
      body: JSON.stringify({ body: params.body }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as { html_url?: string };
  return { ok: res.ok, status: res.status, commentUrl: data.html_url };
}

export async function upsertGitHubPrComment(params: {
  repo: string;
  prNumber: number;
  token: string;
  body: string;
}): Promise<{ ok: boolean; status: number; commentUrl?: string; updated?: boolean }> {
  const headers = {
    Authorization: `Bearer ${params.token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "DevPulse-PR-Bot",
  };
  const existingRes = await fetch(
    `https://api.github.com/repos/${params.repo}/issues/${params.prNumber}/comments?per_page=30`,
    { headers }
  ).catch(() => null);

  if (existingRes && existingRes.ok) {
    const comments = (await existingRes.json().catch(() => [])) as Array<{
      id?: number;
      body?: string;
      html_url?: string;
    }>;
    const match = comments.find((c) => typeof c.body === "string" && c.body.includes(PR_BOT_MARKER));
    if (match?.id) {
      const patchRes = await fetch(
        `https://api.github.com/repos/${params.repo}/issues/comments/${match.id}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({ body: params.body }),
        }
      );
      const patched = (await patchRes.json().catch(() => ({}))) as { html_url?: string };
      return {
        ok: patchRes.ok,
        status: patchRes.status,
        commentUrl: patched.html_url || match.html_url,
        updated: true,
      };
    }
  }

  return await postGitHubPrComment(params);
}

export async function postGitHubCheckRun(params: {
  repo: string;
  headSha: string;
  token: string;
  name?: string;
  conclusion: "success" | "failure" | "neutral";
  title: string;
  summary: string;
  text?: string;
}): Promise<{ ok: boolean; status: number; htmlUrl?: string; checkRunId?: number }> {
  const res = await fetch(`https://api.github.com/repos/${params.repo}/check-runs`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "DevPulse-PR-Bot",
    },
    body: JSON.stringify({
      name: params.name || "devpulse/supply-chain-gate",
      head_sha: params.headSha,
      status: "completed",
      conclusion: params.conclusion,
      completed_at: new Date().toISOString(),
      output: {
        title: params.title.slice(0, 120),
        summary: params.summary.slice(0, 4000),
        ...(params.text ? { text: params.text.slice(0, 16000) } : {}),
      },
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { id?: number; html_url?: string };
  return {
    ok: res.ok,
    status: res.status,
    htmlUrl: data.html_url,
    checkRunId: data.id,
  };
}

export async function postGitLabMrNote(params: {
  baseUrl?: string | null;
  projectPath: string;
  mrIid: number;
  token: string;
  body: string;
}): Promise<{ ok: boolean; status: number }> {
  const origin = (params.baseUrl || "https://gitlab.com").replace(/\/$/, "");
  const res = await fetch(
    `${origin}/api/v4/projects/${encodeURIComponent(params.projectPath)}/merge_requests/${params.mrIid}/notes`,
    {
      method: "POST",
      headers: {
        "PRIVATE-TOKEN": params.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ body: params.body }),
    }
  );
  return { ok: res.ok, status: res.status };
}
