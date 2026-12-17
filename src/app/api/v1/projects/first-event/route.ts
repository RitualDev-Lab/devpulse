import { NextRequest, NextResponse } from "next/server";
import { desc, eq, or } from "drizzle-orm";
import { client, db } from "@/db";
import {
  errorEvents,
  featureRequests,
  otelTraces,
  pageviews,
  projects,
  structuredLogs,
} from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/security/api-error";
import { resolveProjectAccess } from "@/lib/security/rbac";

export const dynamic = "force-dynamic";

export interface DetectedFirstEvent {
  id: string;
  source: "crash_or_sentry" | "otel_trace" | "structured_log" | "pageview" | "unified_event" | "feedback";
  summary: string;
  receivedAt: string;
}

/**
 * GET /api/v1/projects/first-event?projectId=<id|slug>
 * Checks whether a project has received its first live telemetry event across any standard
 * DevPulse ingest channel (Sentry/errors, OTLP traces, Loki/structured logs, RUM pageviews,
 * unified events, or feedback) so onboarding stays in one session without leaving the wizard.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const projectParam = req.nextUrl.searchParams.get("projectId")?.trim();
    if (!projectParam) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    const [found] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(or(eq(projects.id, projectParam), eq(projects.slug, projectParam)))
      .limit(1);

    if (!found) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const access = await resolveProjectAccess(found.id, user);
    if (!access) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const candidates: DetectedFirstEvent[] = [];

    const [latestError] = await db
      .select({
        id: errorEvents.id,
        errorName: errorEvents.errorName,
        message: errorEvents.message,
        createdAt: errorEvents.createdAt,
      })
      .from(errorEvents)
      .where(eq(errorEvents.projectId, found.id))
      .orderBy(desc(errorEvents.createdAt))
      .limit(1)
      .catch(() => []);

    if (latestError) {
      candidates.push({
        id: latestError.id,
        source: "crash_or_sentry",
        summary: `${latestError.errorName}: ${latestError.message}`.slice(0, 140),
        receivedAt: latestError.createdAt,
      });
    }

    const [latestTrace] = await db
      .select({
        id: otelTraces.id,
        rootSpanName: otelTraces.rootSpanName,
        serviceName: otelTraces.serviceName,
        startedAt: otelTraces.startedAt,
      })
      .from(otelTraces)
      .where(eq(otelTraces.projectId, found.id))
      .orderBy(desc(otelTraces.startedAt))
      .limit(1)
      .catch(() => []);

    if (latestTrace) {
      candidates.push({
        id: latestTrace.id,
        source: "otel_trace",
        summary: `Trace ${latestTrace.serviceName}: ${latestTrace.rootSpanName}`.slice(0, 140),
        receivedAt: latestTrace.startedAt,
      });
    }

    const [latestLog] = await db
      .select({
        id: structuredLogs.id,
        level: structuredLogs.level,
        message: structuredLogs.message,
        timestampIso: structuredLogs.timestampIso,
      })
      .from(structuredLogs)
      .where(eq(structuredLogs.projectId, found.id))
      .orderBy(desc(structuredLogs.timestampMs))
      .limit(1)
      .catch(() => []);

    if (latestLog) {
      candidates.push({
        id: latestLog.id,
        source: "structured_log",
        summary: `[${latestLog.level.toUpperCase()}] ${latestLog.message}`.slice(0, 140),
        receivedAt: latestLog.timestampIso,
      });
    }

    const [latestPageview] = await db
      .select({
        id: pageviews.id,
        path: pageviews.path,
        createdAt: pageviews.createdAt,
      })
      .from(pageviews)
      .where(eq(pageviews.projectId, found.id))
      .orderBy(desc(pageviews.createdAt))
      .limit(1)
      .catch(() => []);

    if (latestPageview) {
      candidates.push({
        id: latestPageview.id,
        source: "pageview",
        summary: `Pageview ${latestPageview.path}`.slice(0, 140),
        receivedAt: latestPageview.createdAt,
      });
    }

    const [latestFeedback] = await db
      .select({
        id: featureRequests.id,
        title: featureRequests.title,
        createdAt: featureRequests.createdAt,
      })
      .from(featureRequests)
      .where(eq(featureRequests.projectId, found.id))
      .orderBy(desc(featureRequests.createdAt))
      .limit(1)
      .catch(() => []);

    if (latestFeedback) {
      candidates.push({
        id: latestFeedback.id,
        source: "feedback",
        summary: `Feedback: ${latestFeedback.title}`.slice(0, 140),
        receivedAt: latestFeedback.createdAt,
      });
    }

    const unifiedRes = await client
      .execute({
        sql: `SELECT id, kind, name, received_at FROM unified_events WHERE project_id = ? ORDER BY received_at DESC LIMIT 1`,
        args: [found.id],
      })
      .catch(() => null);

    const latestUnified = unifiedRes?.rows?.[0];
    if (latestUnified) {
      candidates.push({
        id: String(latestUnified.id),
        source: "unified_event",
        summary: `${String(latestUnified.kind)}: ${String(latestUnified.name)}`.slice(0, 140),
        receivedAt: String(latestUnified.received_at),
      });
    }

    candidates.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    const event = candidates[0] ?? null;

    return NextResponse.json({
      received: Boolean(event),
      projectId: found.id,
      signalsDetected: candidates.length,
      event,
    });
  } catch (err: unknown) {
    return apiError(err, "Failed to verify first telemetry event", 500);
  }
}
