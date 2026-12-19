import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { deployments, errorEvents, projects, projectReleases } from "@/db/schema";
import { eq, and, inArray, sql } from "drizzle-orm";
import { recordAuditEvent } from "@/lib/security/audit";
import { verifyGitHubSignature } from "@/lib/security/github-webhook";
import { classifyGitHubWebhookEvent } from "@/lib/github/webhook-events";
import { correlateDeployWithCrashesAndFlags } from "@/lib/deployments/correlation";
import { handleGitHubOrgRepoWebhook } from "@/lib/fleet/org-auto-sync";
import { decryptSecret } from "@/lib/security/crypto";
import { getUserGitHubAccessToken } from "@/lib/security/github-ownership";
import {
  analyzePrDependencyDiff,
  diffLockfileDependencies,
  parseLockfileMap,
  PR_WATCHED_DEPENDENCY_FILES,
} from "@/lib/security/pr-diff";
import {
  buildPrIntelligenceComment,
  postGitHubCheckRun,
  upsertGitHubPrComment,
} from "@/lib/integrations/pr-bot";
import { encodeSafePathSegments } from "@/lib/security/outbound-url";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const ghEvent = req.headers.get("x-github-event") || "ping";
    const ghSig = req.headers.get("x-hub-signature-256");

    // The secret is required. Without it, payloads cannot be authenticated, so refuse them.
    const secret = process.env.GITHUB_WEBHOOK_SECRET?.trim();
    if (!secret) {
      return NextResponse.json({ error: "GitHub webhook is not configured" }, { status: 503 });
    }

    if (!(await verifyGitHubSignature(rawBody, ghSig, secret))) {
      return NextResponse.json({ error: "Invalid GitHub webhook signature" }, { status: 401 });
    }

    if (ghEvent === "ping") {
      return NextResponse.json({ received: true, event: "ping" });
    }

    let payload: any = {};
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const repoFullName: string | undefined = payload?.repository?.full_name;
    if (!repoFullName) {
      return NextResponse.json({ received: true, ignored: "Missing repository" });
    }

    const matchedProjects = await db
      .select()
      .from(projects)
      .where(sql`lower(${projects.githubRepo}) = ${repoFullName.toLowerCase()}`);

    if (matchedProjects.length === 0) {
      if (ghEvent === "repository") {
        const autoRes = await handleGitHubOrgRepoWebhook(payload).catch(() => null);
        if (autoRes?.imported) {
          return NextResponse.json({
            received: true,
            autoImported: true,
            projectId: autoRes.projectId,
            slug: autoRes.slug,
            githubRepo: autoRes.githubRepo,
          });
        }
      }
      return NextResponse.json({ received: true, ignored: "No DevPulse project linked to repo" });
    }

    const classified = classifyGitHubWebhookEvent(ghEvent, payload);

    for (const proj of matchedProjects) {
      if (classified.kind === "formal_release" || classified.kind === "tag_release") {
        const version = classified.version;
        const releaseSource = classified.kind === "formal_release" ? "github_release" : "github_tag";

        const [existing] = await db
          .select()
          .from(projectReleases)
          .where(and(eq(projectReleases.projectId, proj.id), eq(projectReleases.version, version)))
          .limit(1);

        if (!existing) {
          await db.insert(projectReleases).values({
            id: `rel_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            projectId: proj.id,
            version,
            commitSha: classified.commitSha,
            commitAuthor: classified.author,
            commitMessage: classified.message,
            source: releaseSource,
            totalSessions: 0,
            crashCount: 0,
            releasedAt: classified.releasedAt,
          });
        } else {
          await db
            .update(projectReleases)
            .set({
              commitSha: classified.commitSha || existing.commitSha,
              commitAuthor: classified.author || existing.commitAuthor,
              commitMessage: classified.message || existing.commitMessage,
              source: existing.source === "github_release" ? "github_release" : releaseSource,
            })
            .where(eq(projectReleases.id, existing.id));
        }

        await recordAuditEvent({
          userId: proj.userId,
          actorUsername: classified.author || "github-webhook",
          projectId: proj.id,
          action: classified.kind === "formal_release" ? "release.published" : "release.tag_pushed",
          resourceType: "project_release",
          resourceId: version,
          headers: req.headers,
          metadata: { commitSha: classified.commitSha, repo: repoFullName },
        });
        await correlateDeployWithCrashesAndFlags({
          projectId: proj.id,
          version,
          commitSha: classified.commitSha,
          provider: releaseSource,
          deployer: classified.author,
        }).catch(() => null);
      } else if (classified.kind === "branch_commit") {
        // Branch pushes are recorded as commit events, keeping formal project_releases clean
        await recordAuditEvent({
          userId: proj.userId,
          actorUsername: classified.author || "github-webhook",
          projectId: proj.id,
          action: "git.commit_pushed",
          resourceType: "git_commit",
          resourceId: classified.commitSha,
          headers: req.headers,
          metadata: {
            branch: classified.branch,
            commitSha: classified.commitSha,
            message: classified.message,
            repo: repoFullName,
          },
        });
      } else if (classified.kind === "deployment_status") {
        const depId = `dep_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
        await db.insert(deployments).values({
          id: depId,
          projectId: proj.id,
          provider: "github_actions",
          version: classified.version,
          commitSha: classified.commitSha,
          deployer: classified.deployer,
          environment: classified.environment,
          status: classified.status,
          deploymentUrl: classified.deploymentUrl,
        });
        await correlateDeployWithCrashesAndFlags({
          projectId: proj.id,
          deploymentId: depId,
          version: classified.version,
          commitSha: classified.commitSha,
          provider: "github_actions",
          deployer: classified.deployer,
        }).catch(() => null);
      } else if (
        ghEvent === "pull_request" &&
        payload.action === "closed" &&
        payload.pull_request?.merged === true
      ) {
        // Two-way GitHub Auto-Close: resolve linked crashes when PR merges
        const prNumber = Number(payload.pull_request.number);
        const prText = `${payload.pull_request.title || ""} ${payload.pull_request.body || ""}`;
        const referencedIssues = Array.from(prText.matchAll(/#(\d+)/g)).map((m) =>
          Number(m[1])
        );

        const openCrashes = await db
          .select({
            id: errorEvents.id,
            githubPrNumber: errorEvents.githubPrNumber,
            githubIssueNumber: errorEvents.githubIssueNumber,
          })
          .from(errorEvents)
          .where(
            and(eq(errorEvents.projectId, proj.id), eq(errorEvents.status, "unresolved"))
          )
          .limit(300);

        const toResolveIds = openCrashes
          .filter(
            (c) =>
              c.githubPrNumber === prNumber ||
              (c.githubIssueNumber !== null && referencedIssues.includes(c.githubIssueNumber))
          )
          .map((c) => c.id);

        if (toResolveIds.length > 0) {
          await db
            .update(errorEvents)
            .set({ status: "resolved" })
            .where(inArray(errorEvents.id, toResolveIds));

          await recordAuditEvent({
            userId: proj.userId,
            actorUsername: payload.pull_request.merged_by?.login || "github-pr-merge",
            organizationId: proj.organizationId,
            workspaceId: proj.workspaceId,
            projectId: proj.id,
            action: "crash.auto_resolved_by_pr",
            resourceType: "error_event",
            resourceId: `PR#${prNumber}`,
            headers: req.headers,
            metadata: {
              prNumber,
              resolvedCrashCount: toResolveIds.length,
              referencedIssues,
            },
          });
        }
      } else if (
        ghEvent === "pull_request" &&
        (payload.action === "opened" ||
          payload.action === "synchronize" ||
          payload.action === "reopened") &&
        payload.pull_request
      ) {
        // Phase 2: PR Lockfile Diff Bot & Supply-Chain Capability Gate
        const prNumber = Number(payload.pull_request.number || 0);
        const baseSha = String(payload.pull_request.base?.sha || "");
        const headSha = String(payload.pull_request.head?.sha || "");
        const branch = String(payload.pull_request.head?.ref || "");
        const ghToken =
          (proj.githubTokenEncrypted
            ? await decryptSecret(proj.githubTokenEncrypted).catch(() => null)
            : null) ||
          (await getUserGitHubAccessToken(proj.userId).catch(() => null)) ||
          process.env.GITHUB_TOKEN?.trim() ||
          null;

        if (prNumber > 0 && baseSha && headSha && ghToken) {
          const ghHeaders = {
            Authorization: `Bearer ${ghToken}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "DevPulse-PR-Bot",
          };
          const filesRes = await fetch(
            `https://api.github.com/repos/${repoFullName}/pulls/${prNumber}/files?per_page=100`,
            { headers: ghHeaders }
          ).catch(() => null);
          const changedFiles = filesRes?.ok
            ? ((await filesRes.json().catch(() => [])) as Array<{ filename?: string }>)
            : [];
          const watchedPaths = changedFiles
            .map((f) => String(f.filename || ""))
            .filter((p) =>
              PR_WATCHED_DEPENDENCY_FILES.has(p.split("/").pop()?.toLowerCase() || "")
            )
            .slice(0, 6);

          if (watchedPaths.length > 0) {
            const fetchRepoRefFile = async (filePath: string, ref: string): Promise<string | null> => {
              const safePath = encodeSafePathSegments(filePath);
              if (!safePath) return null;
              const r = await fetch(
                `https://api.github.com/repos/${repoFullName}/contents/${safePath}?ref=${encodeURIComponent(ref)}`,
                { headers: ghHeaders }
              ).catch(() => null);
              if (!r || !r.ok) return null;
              const j = (await r.json().catch(() => ({}))) as {
                content?: string;
                encoding?: string;
                download_url?: string;
              };
              if (j.content && j.encoding === "base64") {
                return Buffer.from(j.content, "base64").toString("utf-8");
              }
              if (j.download_url && j.download_url.startsWith("https://")) {
                const rawR = await fetch(j.download_url).catch(() => null);
                if (rawR && rawR.ok) return (await rawR.text()).slice(0, 4_000_000);
              }
              return null;
            };

            const baseMap: Record<string, string | null> = {};
            const headMap: Record<string, string | null> = {};
            await Promise.all(
              watchedPaths.flatMap((p) => [
                fetchRepoRefFile(p, baseSha).then((txt) => {
                  baseMap[p] = txt;
                }),
                fetchRepoRefFile(p, headSha).then((txt) => {
                  headMap[p] = txt;
                }),
              ])
            );

            const beforeDeps = parseLockfileMap(baseMap);
            const afterDeps = parseLockfileMap(headMap);
            const diffChanges = diffLockfileDependencies(beforeDeps, afterDeps);
            const supplyChainDiff = await analyzePrDependencyDiff({ changes: diffChanges });

            const commentMarkdown = buildPrIntelligenceComment({
              projectName: proj.name,
              projectSlug: proj.slug,
              prNumber,
              branch,
              supplyChainDiff,
            });

            await Promise.all([
              upsertGitHubPrComment({
                repo: repoFullName,
                prNumber,
                token: ghToken,
                body: commentMarkdown,
              }).catch(() => null),
              postGitHubCheckRun({
                repo: repoFullName,
                headSha,
                token: ghToken,
                name: "devpulse/supply-chain-gate",
                conclusion: supplyChainDiff.conclusion,
                title: supplyChainDiff.checkRunTitle,
                summary: supplyChainDiff.summaryText,
                text: commentMarkdown,
              }).catch(() => null),
            ]);

            await recordAuditEvent({
              userId: proj.userId,
              actorUsername: payload.sender?.login || "github-pr-webhook",
              organizationId: proj.organizationId,
              workspaceId: proj.workspaceId,
              projectId: proj.id,
              action: "pr_bot.supply_chain_gate",
              resourceType: "pull_request",
              resourceId: `#${prNumber}`,
              headers: req.headers,
              metadata: {
                prNumber,
                headSha,
                watchedPaths,
                added: supplyChainDiff.addedCount,
                upgraded: supplyChainDiff.upgradedCount,
                blocked: supplyChainDiff.blocked,
              },
            });
          }
        }
      }
    }

    return NextResponse.json({
      received: true,
      event: ghEvent,
      repo: repoFullName,
      projectsUpdated: matchedProjects.length,
    });
  } catch (err: any) {
    console.error("POST /api/v1/webhooks/github error:", err);
    return NextResponse.json({ error: "GitHub webhook failed" }, { status: 500 });
  }
}
