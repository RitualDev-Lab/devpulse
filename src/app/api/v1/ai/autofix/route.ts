import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import { aiAutofixDrafts, errorEvents, projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { recordAuditEvent } from "@/lib/security/audit";
import { decryptSecret } from "@/lib/security/crypto";
import { getUserGitHubAccessToken } from "@/lib/security/github-ownership";
import { generateSandboxedAutofixDraft } from "@/lib/ai/sandbox-pr";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await ensurePhase4Schema();
    const projectId = req.nextUrl.searchParams.get("projectId");
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const access = await resolveProjectAccess(projectId, user);
    if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const drafts = await db
      .select()
      .from(aiAutofixDrafts)
      .where(eq(aiAutofixDrafts.projectId, projectId))
      .orderBy(desc(aiAutofixDrafts.createdAt))
      .limit(20);

    return NextResponse.json({ drafts });
  } catch (err) {
    console.error("GET /api/v1/ai/autofix error:", err);
    return NextResponse.json({ error: "Failed to list AgentShield autofix drafts" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensurePhase4Schema();
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = (await req.json()) as {
      action?: string;
      projectId?: string;
      errorId?: string;
      draftId?: string;
      approvedByHuman?: boolean;
    };

    const projectId = String(body.projectId || "");
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

    const access = await resolveProjectAccess(projectId, user);
    if (!access || !access.canWrite) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (body.action === "approve_and_push") {
      if (body.approvedByHuman !== true) {
        return NextResponse.json(
          { error: "Human approval (approvedByHuman=true) is mandatory before pushing AgentShield PRs." },
          { status: 400 }
        );
      }

      const draftId = String(body.draftId || "");
      const [draft] = await db
        .select()
        .from(aiAutofixDrafts)
        .where(and(eq(aiAutofixDrafts.id, draftId), eq(aiAutofixDrafts.projectId, projectId)))
        .limit(1);
      if (!draft) {
        return NextResponse.json({ error: "Autofix draft not found" }, { status: 404 });
      }
      if (draft.sandboxStatus === "blocked") {
        return NextResponse.json(
          { error: "AgentShield blocked this patch due to secret/egress policy violations." },
          { status: 403 }
        );
      }

      const [proj] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      const repoSlug = proj?.githubRepo?.replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "");
      if (!repoSlug || !repoSlug.includes("/")) {
        return NextResponse.json({ error: "Project does not have a valid GitHub repo linked" }, { status: 400 });
      }

      const ghToken =
        (await decryptSecret(proj?.githubTokenEncrypted).catch(() => null)) ||
        (await getUserGitHubAccessToken(user.id).catch(() => null));
      if (!ghToken) {
        return NextResponse.json(
          { error: "Connect a repo-scoped GitHub token or sign in via GitHub OAuth to push PRs" },
          { status: 400 }
        );
      }

      const ghHeaders = {
        Authorization: `Bearer ${ghToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "DevPulse-AgentShield/1.0",
        "Content-Type": "application/json",
      };

      const repoRes = await fetch(`https://api.github.com/repos/${repoSlug}`, { headers: ghHeaders });
      if (!repoRes.ok) {
        return NextResponse.json({ error: "Failed to query GitHub repository metadata" }, { status: 502 });
      }
      const repoMeta = (await repoRes.json()) as { default_branch?: string };
      const baseBranch = repoMeta.default_branch || "main";

      const refRes = await fetch(
        `https://api.github.com/repos/${repoSlug}/git/ref/heads/${encodeURIComponent(baseBranch)}`,
        { headers: ghHeaders }
      );
      if (!refRes.ok) {
        return NextResponse.json({ error: "Failed to resolve base branch ref" }, { status: 502 });
      }
      const refJson = (await refRes.json()) as { object?: { sha?: string } };
      const baseSha = refJson.object?.sha;
      if (!baseSha) {
        return NextResponse.json({ error: "Base branch SHA unavailable" }, { status: 502 });
      }

      // Create branch in repo cleanly
      await fetch(`https://api.github.com/repos/${repoSlug}/git/refs`, {
        method: "POST",
        headers: ghHeaders,
        body: JSON.stringify({ ref: `refs/heads/${draft.branchName}`, sha: baseSha }),
      });

      // Commit AgentShield fix advisory patch file on the branch
      const patchFilePath = `.devpulse/patches/${draft.id}.diff`;
      await fetch(`https://api.github.com/repos/${repoSlug}/contents/${encodeURIComponent(patchFilePath)}`, {
        method: "PUT",
        headers: ghHeaders,
        body: JSON.stringify({
          message: `${draft.title}\n\nVerified inside AgentShield zero-egress sandbox`,
          branch: draft.branchName,
          content: btoa(unescape(encodeURIComponent(draft.unifiedDiff))),
        }),
      });

      const prRes = await fetch(`https://api.github.com/repos/${repoSlug}/pulls`, {
        method: "POST",
        headers: ghHeaders,
        body: JSON.stringify({
          title: draft.title,
          head: draft.branchName,
          base: baseBranch,
          body: [
            `## AgentShield Sandboxed Auto-PR`,
            `- **Crash Error ID**: \`${draft.errorId}\``,
            `- **Sandbox Scan**: \`${draft.sandboxStatus}\` (${draft.redactionsCount} redactions)`,
            draft.traceId ? `- **Correlated W3C Trace**: \`${draft.traceId}\`` : "",
            `\n\`\`\`diff\n${draft.unifiedDiff}\n\`\`\``,
          ]
            .filter(Boolean)
            .join("\n"),
        }),
      });

      if (!prRes.ok) {
        return NextResponse.json({ error: `GitHub PR creation failed (${prRes.status})` }, { status: 502 });
      }
      const prData = (await prRes.json()) as { number: number; html_url: string };

      const nowIso = new Date().toISOString();
      await db
        .update(aiAutofixDrafts)
        .set({
          approvalStatus: "pushed",
          approvedByUserId: user.id,
          githubPrNumber: prData.number,
          githubPrUrl: prData.html_url,
          updatedAt: nowIso,
        })
        .where(eq(aiAutofixDrafts.id, draft.id));

      await db
        .update(errorEvents)
        .set({
          githubPrNumber: prData.number,
          githubPrUrl: prData.html_url,
        })
        .where(eq(errorEvents.id, draft.errorId));

      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        organizationId: access.project.organizationId,
        projectId,
        action: "ai.autofix_pr_pushed",
        resourceType: "ai_autofix_draft",
        resourceId: draft.id,
        headers: req.headers,
        metadata: { prNumber: prData.number, prUrl: prData.html_url },
      });

      return NextResponse.json({
        success: true,
        approvalStatus: "pushed",
        githubPrNumber: prData.number,
        githubPrUrl: prData.html_url,
      });
    }

    // Default: generate_draft (ZERO automated pushes — awaits human approval)
    const errorId = String(body.errorId || "");
    if (!errorId) return NextResponse.json({ error: "Missing errorId" }, { status: 400 });

    const [errRow] = await db
      .select()
      .from(errorEvents)
      .where(and(eq(errorEvents.id, errorId), eq(errorEvents.projectId, projectId)))
      .limit(1);
    if (!errRow) return NextResponse.json({ error: "Crash event not found" }, { status: 404 });

    const generated = await generateSandboxedAutofixDraft({
      errorId: errRow.id,
      errorName: errRow.errorName,
      message: errRow.message,
      stackTrace: errRow.stackTrace,
      runtime: errRow.runtime,
      traceId: errRow.traceId,
    });

    const draftId = `fix_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const nowIso = new Date().toISOString();
    const record = {
      id: draftId,
      projectId,
      errorId: errRow.id,
      branchName: generated.branchName,
      title: generated.title,
      targetFile: generated.targetFile,
      unifiedDiff: generated.unifiedDiff,
      sandboxStatus: generated.sandboxStatus,
      redactionsCount: generated.redactionsCount,
      approvalStatus: "pending_human_approval" as const,
      traceId: errRow.traceId || null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await db.insert(aiAutofixDrafts).values(record);
    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: access.project.organizationId,
      projectId,
      action: "ai.autofix_draft_generated",
      resourceType: "ai_autofix_draft",
      resourceId: draftId,
      headers: req.headers,
      metadata: { sandboxStatus: generated.sandboxStatus, redactionsCount: generated.redactionsCount },
    });

    return NextResponse.json({ draft: record });
  } catch (err) {
    console.error("POST /api/v1/ai/autofix error:", err);
    return NextResponse.json({ error: "Failed to process AgentShield autofix" }, { status: 500 });
  }
}
