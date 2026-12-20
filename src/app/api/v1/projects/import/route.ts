import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { alertRules, dailyMetrics, featureFlags, projectReleases } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { verifyScopedTelemetryApiKey } from "@/lib/security/api-keys";
import { recordAuditEvent } from "@/lib/security/audit";
import { rejectDemoMutation } from "@/lib/security/demo-project";
import { resolveProjectAccess } from "@/lib/security/rbac";

export const dynamic = "force-dynamic";

const ImportPayloadSchema = z.object({
  projectId: z.string().min(1).max(120).optional(),
  provider: z.enum(["sentry", "posthog"]),
  sourceProject: z.string().max(200).optional(),
  releases: z
    .array(
      z.object({
        version: z.string().min(1).max(100),
        commitSha: z.string().max(100).nullable().optional(),
        releasedAt: z.string().max(64).optional(),
        source: z.string().max(40).optional(),
      }),
    )
    .max(100)
    .optional()
    .default([]),
  alertRules: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        ruleType: z
          .enum(["crash_rate", "session_impact", "affected_users", "error_spike_anomaly", "uptime_down", "latency_p95"])
          .optional()
          .default("session_impact"),
        thresholdPercent: z.number().min(0.05).max(100000).optional().default(1.5),
        windowMinutes: z.number().int().min(1).max(1440).optional().default(10),
        channels: z.array(z.string().max(32)).max(10).optional().default(["slack"]),
      }),
    )
    .max(50)
    .optional()
    .default([]),
  featureFlags: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        description: z.string().max(240).optional(),
        isEnabled: z.boolean().optional().default(true),
        rolloutPercent: z.number().int().min(0).max(100).optional().default(100),
        variants: z
          .array(z.object({ name: z.string().min(1).max(60), weight: z.number().min(0).max(100) }))
          .max(10)
          .optional(),
      }),
    )
    .max(100)
    .optional()
    .default([]),
  dailyBaselines: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        source: z.enum(["web", "github", "npm", "pypi"]).optional().default("web"),
        metricType: z.enum(["views", "pageviews", "downloads", "stars", "installs"]).optional().default("views"),
        value: z.number().int().min(0).max(1_000_000_000),
      }),
    )
    .max(180)
    .optional()
    .default([]),
});

export async function POST(req: NextRequest) {
  try {
    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = ImportPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid migration payload" },
        { status: 400 },
      );
    }

    const data = parsed.data;
    const apiKey = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();

    let projectId = data.projectId?.trim() || "";
    let actorUserId = "cli-importer";
    let actorUsername = "devpulse-cli";
    let organizationId: string | null = null;
    let workspaceId: string | null = null;

    if (apiKey) {
      const scoped = await verifyScopedTelemetryApiKey(apiKey, "ingest");
      if (!scoped.ok) {
        return NextResponse.json({ error: scoped.reason, code: scoped.code }, { status: scoped.status });
      }
      projectId = scoped.project.id;
      actorUserId = scoped.project.userId;
      organizationId = scoped.project.organizationId;
      workspaceId = scoped.project.workspaceId;
    } else {
      if (!projectId) {
        return NextResponse.json({ error: "Missing projectId or Bearer telemetry key" }, { status: 400 });
      }
      const demoResp = rejectDemoMutation(projectId);
      if (demoResp) return demoResp;
      const user = await getCurrentUser();
      if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      const access = await resolveProjectAccess(projectId, user);
      if (!access?.canWrite) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      actorUserId = user.id;
      actorUsername = user.githubUsername;
      organizationId = access.project.organizationId;
      workspaceId = access.project.workspaceId;
    }

    const demoBlocked = rejectDemoMutation(projectId);
    if (demoBlocked) return demoBlocked;

    let importedReleases = 0;
    for (const rel of data.releases) {
      const [existing] = await db
        .select({ id: projectReleases.id })
        .from(projectReleases)
        .where(and(eq(projectReleases.projectId, projectId), eq(projectReleases.version, rel.version)))
        .limit(1);
      if (existing) continue;

      await db.insert(projectReleases).values({
        id: `rel_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        projectId,
        version: rel.version,
        commitSha: rel.commitSha ?? null,
        source: rel.source || `${data.provider}_import`,
        releasedAt: rel.releasedAt || new Date().toISOString(),
      });
      importedReleases++;
    }

    let importedRules = 0;
    for (const rule of data.alertRules) {
      const [existing] = await db
        .select({ id: alertRules.id })
        .from(alertRules)
        .where(and(eq(alertRules.projectId, projectId), eq(alertRules.name, rule.name)))
        .limit(1);
      if (existing) continue;

      await db.insert(alertRules).values({
        id: `rule_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        projectId,
        name: rule.name,
        ruleType: rule.ruleType,
        thresholdPercent:
          rule.ruleType === "session_impact"
            ? Math.max(1, Math.min(100, Math.ceil(rule.thresholdPercent)))
            : Math.round(rule.thresholdPercent),
        windowMinutes: rule.windowMinutes,
        anomalyZScoreBp:
          rule.ruleType === "session_impact"
            ? Math.max(5, Math.min(10000, Math.round(rule.thresholdPercent * 100)))
            : 250,
        channelsJson: JSON.stringify(rule.channels),
        isEnabled: true,
      });
      importedRules++;
    }

    let importedFlags = 0;
    for (const fl of data.featureFlags) {
      const [existing] = await db
        .select({ id: featureFlags.id })
        .from(featureFlags)
        .where(and(eq(featureFlags.projectId, projectId), eq(featureFlags.key, fl.key)))
        .limit(1);
      if (existing) continue;

      await db.insert(featureFlags).values({
        id: `flg_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        projectId,
        key: fl.key,
        description: fl.description || `Imported from ${data.provider}`,
        isEnabled: fl.isEnabled,
        rolloutPercent: fl.rolloutPercent,
        variantsJson: JSON.stringify(
          fl.variants && fl.variants.length > 0
            ? fl.variants
            : [
                { name: "control", weight: 50 },
                { name: "treatment", weight: 50 },
              ],
        ),
      });
      importedFlags++;
    }

    let importedBaselines = 0;
    for (const dm of data.dailyBaselines) {
      const [existing] = await db
        .select({ id: dailyMetrics.id })
        .from(dailyMetrics)
        .where(
          and(
            eq(dailyMetrics.projectId, projectId),
            eq(dailyMetrics.source, dm.source),
            eq(dailyMetrics.metricType, dm.metricType),
            eq(dailyMetrics.date, dm.date),
          ),
        )
        .limit(1);
      if (existing) continue;

      await db.insert(dailyMetrics).values({
        id: `dm_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        projectId,
        source: dm.source,
        metricType: dm.metricType,
        date: dm.date,
        value: dm.value,
      });
      importedBaselines++;
    }

    await recordAuditEvent({
      userId: actorUserId,
      actorUsername,
      organizationId,
      workspaceId,
      projectId,
      action: `project.import_${data.provider}`,
      resourceType: "project_migration",
      resourceId: data.sourceProject || data.provider,
      headers: req.headers,
      metadata: {
        provider: data.provider,
        importedReleases,
        importedRules,
        importedFlags,
        importedBaselines,
      },
    });

    return NextResponse.json({
      success: true,
      provider: data.provider,
      imported: {
        releases: importedReleases,
        alertRules: importedRules,
        featureFlags: importedFlags,
        dailyBaselines: importedBaselines,
      },
    });
  } catch (err) {
    console.error("POST /api/v1/projects/import error:", err);
    return NextResponse.json({ error: "Failed to import migration data" }, { status: 500 });
  }
}
