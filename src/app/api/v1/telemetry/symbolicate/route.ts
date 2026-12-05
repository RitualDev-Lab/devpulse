import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { errorEvents, sourceMaps } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { resolveUserStorageContext } from "@/lib/storage/quota";
import { getR2ObjectText } from "@/lib/storage/r2";
import {
  extractStackTraceFromR2Payload,
  MAX_EDGE_TOTAL_SOURCEMAP_BYTES,
  partitionSourceMapsByEdgeBudget,
  symbolicateStackTrace,
} from "@/lib/telemetry/symbolicator";
import { assertSafePublicHttpsUrl } from "@/lib/security/ssrf";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId");
    const version = req.nextUrl.searchParams.get("version");
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await resolveProjectAccess(projectId, user);
    if (!access) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const whereClause = version
      ? and(eq(sourceMaps.projectId, projectId), eq(sourceMaps.version, version))
      : eq(sourceMaps.projectId, projectId);

    const rows = await db
      .select()
      .from(sourceMaps)
      .where(whereClause)
      .orderBy(desc(sourceMaps.createdAt))
      .limit(100);

    return NextResponse.json({ sourceMaps: rows });
  } catch (err: any) {
    console.error("GET /api/v1/telemetry/symbolicate error:", err);
    return NextResponse.json({ error: "Failed to load source maps" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const projectId = String(body.projectId || "");
    const eventId = body.eventId ? String(body.eventId) : null;
    let stackTrace = typeof body.stackTrace === "string" ? body.stackTrace : "";
    let version = body.version ? String(body.version) : "";

    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    const access = await resolveProjectAccess(projectId, user);
    if (!access) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const storageCtx = await resolveUserStorageContext(access.project.userId);

    if (eventId) {
      const [ev] = await db
        .select()
        .from(errorEvents)
        .where(and(eq(errorEvents.id, eventId), eq(errorEvents.projectId, projectId)))
        .limit(1);

      if (!ev) {
        return NextResponse.json({ error: "Crash event not found" }, { status: 404 });
      }

      if (!version && ev.version) {
        version = ev.version;
      }

      if (!stackTrace) {
        stackTrace = ev.stackTrace || "";
      }

      // Check R2 offloaded stack trace if event had a full payload object (JSON or plain text)
      if (ev.r2ObjectKey && storageCtx.credentials) {
        const rawPayload = await getR2ObjectText(storageCtx.credentials, ev.r2ObjectKey);
        if (rawPayload) {
          stackTrace = extractStackTraceFromR2Payload(rawPayload, stackTrace);
        }
      }
    }

    if (!stackTrace) {
      return NextResponse.json({ error: "No stack trace available to symbolicate" }, { status: 400 });
    }

    // Load source maps for this version (or latest project maps if version omitted)
    const mapRows = version
      ? await db
          .select()
          .from(sourceMaps)
          .where(and(eq(sourceMaps.projectId, projectId), eq(sourceMaps.version, version)))
          .orderBy(desc(sourceMaps.createdAt))
          .limit(30)
      : await db
          .select()
          .from(sourceMaps)
          .where(eq(sourceMaps.projectId, projectId))
          .orderBy(desc(sourceMaps.createdAt))
          .limit(30);

    if (mapRows.length === 0) {
      return NextResponse.json({
        frames: [],
        decodedTrace: stackTrace,
        totalFrames: 0,
        symbolicatedCount: 0,
        matchedMaps: [],
        message: version
          ? `No source maps uploaded for version ${version}. Run: devpulse upload-sourcemaps --release ${version}`
          : "No source maps uploaded for this project yet.",
      });
    }

    if (!storageCtx.credentials) {
      return NextResponse.json(
        { error: "Storage credentials unavailable to fetch source maps from R2" },
        { status: 500 }
      );
    }

    const { inlineMaps, offloadMaps } = partitionSourceMapsByEdgeBudget(mapRows);

    const artifacts = (
      await Promise.all(
        inlineMaps.map(async (m) => {
          const content = await getR2ObjectText(storageCtx.credentials!, m.r2ObjectKey);
          return content ? { filePath: m.filePath, content } : null;
        })
      )
    ).filter((x): x is { filePath: string; content: string } => x !== null);

    let result = symbolicateStackTrace(stackTrace, artifacts);

    // Optional remote container offload when >5 MB maps or raw DWARF artifacts are present
    const offloadEndpointRaw = process.env.DEVPULSE_OFFLOAD_SYMBOLICATION_URL?.trim();
    let offloadAttempted = false;
    if (offloadMaps.length > 0 && offloadEndpointRaw) {
      try {
        const safeUrl = assertSafePublicHttpsUrl(offloadEndpointRaw);
        offloadAttempted = true;
        const offRes = await fetch(safeUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(process.env.DEVPULSE_OFFLOAD_TOKEN
              ? { Authorization: `Bearer ${process.env.DEVPULSE_OFFLOAD_TOKEN}` }
              : {}),
          },
          body: JSON.stringify({
            projectId,
            version,
            stackTrace: result.decodedTrace || stackTrace,
            r2Keys: offloadMaps.map((m) => m.r2ObjectKey),
          }),
          signal: AbortSignal.timeout(4000),
        });
        if (offRes.ok) {
          const remoteJson = (await offRes.json()) as Partial<typeof result>;
          if (remoteJson.decodedTrace && typeof remoteJson.symbolicatedCount === "number") {
            result = { ...result, ...remoteJson } as typeof result;
          }
        }
      } catch {
        // Offload best-effort; isolate stays protected from OOM either way
      }
    }

    return NextResponse.json({
      ...result,
      version: version || mapRows[0]?.version || null,
      availableMapsCount: mapRows.length,
      offloadRequired: offloadMaps.length > 0,
      offloadAttempted,
      edgeBudgetBytes: MAX_EDGE_TOTAL_SOURCEMAP_BYTES,
      skippedOversizedMaps: offloadMaps.map((m) => ({
        filePath: m.filePath,
        sizeBytes: m.sizeBytes,
        reason: "Exceeds 5 MiB V8 isolate inline budget or raw native binary (compile via CLI SymCache)",
      })),
    });
  } catch (err: any) {
    console.error("POST /api/v1/telemetry/symbolicate error:", err);
    return NextResponse.json({ error: "Symbolication failed" }, { status: 500 });
  }
}
