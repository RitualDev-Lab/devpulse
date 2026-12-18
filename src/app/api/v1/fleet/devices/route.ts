import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, like, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { fleetDevices, telemetryKeys } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { requireOrgFleetAdmin } from "@/lib/fleet/access";
import { apiError } from "@/lib/security/api-error";
import { recordAuditEvent } from "@/lib/security/audit";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const organizationId = req.nextUrl.searchParams.get("organizationId")?.trim() || "";
    const statusFilter = (req.nextUrl.searchParams.get("status") || "all").toLowerCase();
    const query = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
    const limit = Math.min(1000, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 100)));
    const offset = Math.max(0, Number(req.nextUrl.searchParams.get("offset") || 0));

    const gate = await requireOrgFleetAdmin(user, organizationId);
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }

    const orgCondition = eq(fleetDevices.organizationId, gate.org.id);
    const conditions: SQL[] = [orgCondition];

    if (statusFilter === "active" || statusFilter === "revoked") {
      conditions.push(eq(fleetDevices.status, statusFilter));
    }
    if (query) {
      const pattern = `%${query.replace(/[%_]/g, "\\$&")}%`;
      const searchCond = or(
        like(sql`lower(${fleetDevices.hostname})`, pattern),
        like(sql`lower(${fleetDevices.osPlatform})`, pattern),
        like(sql`lower(coalesce(${fleetDevices.username}, ''))`, pattern),
        like(sql`lower(${fleetDevices.cliVersion})`, pattern)
      );
      if (searchCond) conditions.push(searchCond);
    }

    const whereClause = conditions.length === 1 ? orgCondition : and(...conditions);

    const [rows, filteredCountRows, summaryRows] = await Promise.all([
      db
        .select()
        .from(fleetDevices)
        .where(whereClause)
        .orderBy(desc(fleetDevices.lastSeenAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)` })
        .from(fleetDevices)
        .where(whereClause),
      db
        .select({
          total: sql<number>`count(*)`,
          activeCount: sql<number>`sum(case when ${fleetDevices.status} = 'active' then 1 else 0 end)`,
          revokedCount: sql<number>`sum(case when ${fleetDevices.status} = 'revoked' then 1 else 0 end)`,
        })
        .from(fleetDevices)
        .where(orgCondition),
    ]);

    const summary = summaryRows[0];
    const total = Number(summary?.total || 0);
    const activeCount = Number(summary?.activeCount || 0);
    const revokedCount = Number(summary?.revokedCount || 0);
    const filteredTotal = Number(filteredCountRows[0]?.count || 0);

    return NextResponse.json({
      organizationId: gate.org.id,
      total,
      filteredTotal,
      activeCount,
      revokedCount,
      limit,
      offset,
      devices: rows,
    });
  } catch (err: unknown) {
    return apiError(err, "Failed to load fleet devices", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const organizationId =
      typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const deviceId = typeof body?.deviceId === "string" ? body.deviceId.trim() : "";
    const action = body?.action === "restore" ? "restore" : "revoke";

    if (!organizationId || !deviceId) {
      return NextResponse.json(
        { error: "Missing organizationId or deviceId" },
        { status: 400 }
      );
    }

    const gate = await requireOrgFleetAdmin(user, organizationId);
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }

    const [device] = await db
      .select()
      .from(fleetDevices)
      .where(
        and(
          eq(fleetDevices.id, deviceId),
          eq(fleetDevices.organizationId, gate.org.id)
        )
      )
      .limit(1);

    if (!device) {
      return NextResponse.json({ error: "Device not found" }, { status: 404 });
    }

    const nowIso = new Date().toISOString();

    if (action === "revoke") {
      await db
        .update(fleetDevices)
        .set({ status: "revoked", revokedAt: nowIso, revokedByUserId: user.id })
        .where(eq(fleetDevices.id, device.id));

      if (device.telemetryKeyId) {
        await db
          .update(telemetryKeys)
          .set({ status: "revoked", revokedAt: nowIso })
          .where(eq(telemetryKeys.id, device.telemetryKeyId))
          .catch(() => {});
      }

      await recordAuditEvent({
        userId: user.id,
        actorUsername: user.githubUsername,
        organizationId: gate.org.id,
        projectId: device.projectId,
        action: "fleet.device_revoked",
        resourceType: "fleet_device",
        resourceId: device.id,
        headers: req.headers,
        metadata: {
          hostname: device.hostname,
          osPlatform: device.osPlatform,
          username: device.username,
        },
      });

      return NextResponse.json({ success: true, deviceId: device.id, status: "revoked" });
    }

    await db
      .update(fleetDevices)
      .set({ status: "active", revokedAt: null, revokedByUserId: null })
      .where(eq(fleetDevices.id, device.id));

    await recordAuditEvent({
      userId: user.id,
      actorUsername: user.githubUsername,
      organizationId: gate.org.id,
      projectId: device.projectId,
      action: "fleet.device_restored",
      resourceType: "fleet_device",
      resourceId: device.id,
      headers: req.headers,
      metadata: { hostname: device.hostname },
    });

    return NextResponse.json({ success: true, deviceId: device.id, status: "active" });
  } catch (err: unknown) {
    return apiError(err, "Failed to update fleet device status", 500);
  }
}
