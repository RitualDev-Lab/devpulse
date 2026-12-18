import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { ensurePhase4Schema } from "@/db/ensure-phase4-schema";
import {
  fleetDevices,
  fleetEnrollmentTokens,
  organizations,
  telemetryKeys,
} from "@/db/schema";
import { apiError } from "@/lib/security/api-error";
import { generateRawTelemetryKey, hashApiKey } from "@/lib/security/api-keys";
import { recordAuditEvent } from "@/lib/security/audit";
import { resolveOrgPolicyForOrganization } from "@/lib/security/org-policy";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/fleet/enroll
 * Zero-touch MDM workstation enrollment endpoint.
 * Accepts an Org Enrollment Token (`dp_enroll_*`), validates device quota & revocation,
 * mints or refreshes a machine-scoped revocable telemetry key, returns org-enforced policy,
 * and writes an immutable entry to the organization's Admin Audit Log.
 */
export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req.headers);
    const rl = await checkRateLimit({
      key: `fleet_enroll:${clientIp}`,
      limit: 120,
      windowSeconds: 60,
      shards: 4,
      shardSeed: clientIp,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Fleet enrollment rate limit exceeded" },
        { status: 429 }
      );
    }

    await ensurePhase4Schema();
    const body = await req.json().catch(() => ({}));

    const bearer = (req.headers.get("authorization") || "")
      .replace(/^Bearer\s+/i, "")
      .trim();
    const rawToken =
      bearer ||
      (typeof body?.enrollmentToken === "string" ? body.enrollmentToken.trim() : "") ||
      (typeof body?.orgEnrollmentToken === "string" ? body.orgEnrollmentToken.trim() : "");

    if (!rawToken || !rawToken.startsWith("dp_enroll_")) {
      return NextResponse.json(
        { error: "Missing or invalid Org Enrollment Token (expected dp_enroll_*)." },
        { status: 401 }
      );
    }

    const hostname =
      typeof body?.hostname === "string" && body.hostname.trim()
        ? body.hostname.trim().slice(0, 128)
        : "unknown-host";
    const osPlatform =
      typeof body?.osPlatform === "string" && body.osPlatform.trim()
        ? body.osPlatform.trim().slice(0, 40)
        : "unknown";
    const osVersion =
      typeof body?.osVersion === "string" && body.osVersion.trim()
        ? body.osVersion.trim().slice(0, 64)
        : null;
    const arch =
      typeof body?.arch === "string" && body.arch.trim()
        ? body.arch.trim().slice(0, 24)
        : null;
    const cliVersion =
      typeof body?.cliVersion === "string" && body.cliVersion.trim()
        ? body.cliVersion.trim().slice(0, 32)
        : "1.0.2";
    const sdkVersion =
      typeof body?.sdkVersion === "string" && body.sdkVersion.trim()
        ? body.sdkVersion.trim().slice(0, 32)
        : null;
    const username =
      typeof body?.username === "string" && body.username.trim()
        ? body.username.trim().slice(0, 64)
        : null;
    const machineFingerprint =
      typeof body?.machineFingerprint === "string" && body.machineFingerprint.trim()
        ? body.machineFingerprint.trim().slice(0, 128)
        : null;

    const tokenHash = await hashApiKey(rawToken);
    const [tokenRow] = await db
      .select()
      .from(fleetEnrollmentTokens)
      .where(eq(fleetEnrollmentTokens.tokenHash, tokenHash))
      .limit(1);

    if (!tokenRow || tokenRow.status !== "active") {
      return NextResponse.json(
        { error: "Enrollment token is invalid or revoked." },
        { status: 401 }
      );
    }
    if (tokenRow.expiresAt && new Date(tokenRow.expiresAt).getTime() < Date.now()) {
      return NextResponse.json(
        { error: "Enrollment token has expired." },
        { status: 401 }
      );
    }

    const nowIso = new Date().toISOString();

    // Match existing workstation cleanly to keep re-runs idempotent
    const [existingDevice] = await db
      .select()
      .from(fleetDevices)
      .where(
        and(
          eq(fleetDevices.organizationId, tokenRow.organizationId),
          eq(fleetDevices.hostname, hostname),
          eq(fleetDevices.osPlatform, osPlatform)
        )
      )
      .limit(1);

    if (existingDevice?.status === "revoked") {
      await recordAuditEvent({
        userId: tokenRow.createdByUserId,
        actorUsername: username || hostname,
        organizationId: tokenRow.organizationId,
        projectId: tokenRow.projectId,
        action: "fleet.device_enroll_denied",
        resourceType: "fleet_device",
        resourceId: existingDevice.id,
        status: "denied",
        headers: req.headers,
        metadata: { hostname, osPlatform, reason: "device_revoked" },
      });
      return NextResponse.json(
        { error: "This workstation has been revoked by your organization administrator." },
        { status: 403 }
      );
    }

    if (!existingDevice) {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(fleetDevices)
        .where(
          and(
            eq(fleetDevices.organizationId, tokenRow.organizationId),
            eq(fleetDevices.status, "active")
          )
        );
      if (Number(count) >= tokenRow.maxDevices) {
        return NextResponse.json(
          { error: `Fleet device cap (${tokenRow.maxDevices}) reached for this enrollment token.` },
          { status: 403 }
        );
      }
    }

    const shouldRotateOrMintKey =
      !existingDevice || !existingDevice.telemetryKeyId || body?.rotateKey === true;

    let machineApiKey: string | undefined;
    let keyPrefix: string | undefined;
    let telemetryKeyId = existingDevice?.telemetryKeyId || null;

    if (shouldRotateOrMintKey) {
      const minted = generateRawTelemetryKey("ingest_only");
      const mintedHash = await hashApiKey(minted.rawKey);
      const nextKeyId = `key_flt_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

      if (existingDevice?.telemetryKeyId) {
        await db
          .update(telemetryKeys)
          .set({ status: "revoked", revokedAt: nowIso })
          .where(eq(telemetryKeys.id, existingDevice.telemetryKeyId))
          .catch(() => {});
      }

      await db.insert(telemetryKeys).values({
        id: nextKeyId,
        projectId: tokenRow.projectId,
        createdByUserId: tokenRow.createdByUserId,
        name: `Fleet: ${hostname} (${osPlatform})`.slice(0, 80),
        keyPrefix: minted.keyPrefix,
        keyHash: mintedHash,
        scope: "ingest_only",
        status: "active",
      });

      telemetryKeyId = nextKeyId;
      machineApiKey = minted.rawKey;
      keyPrefix = minted.keyPrefix;
    }

    let deviceId: string;
    if (existingDevice) {
      deviceId = existingDevice.id;
      await db
        .update(fleetDevices)
        .set({
          enrollmentTokenId: tokenRow.id,
          telemetryKeyId,
          osVersion: osVersion || existingDevice.osVersion,
          arch: arch || existingDevice.arch,
          cliVersion,
          sdkVersion: sdkVersion || existingDevice.sdkVersion,
          username: username || existingDevice.username,
          machineFingerprint: machineFingerprint || existingDevice.machineFingerprint,
          lastSeenAt: nowIso,
        })
        .where(eq(fleetDevices.id, existingDevice.id));
    } else {
      deviceId = `dev_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      await db.insert(fleetDevices).values({
        id: deviceId,
        organizationId: tokenRow.organizationId,
        projectId: tokenRow.projectId,
        enrollmentTokenId: tokenRow.id,
        telemetryKeyId,
        hostname,
        osPlatform,
        osVersion,
        arch,
        cliVersion,
        sdkVersion,
        username,
        machineFingerprint,
        status: "active",
        lastSeenAt: nowIso,
        enrolledAt: nowIso,
      });
    }

    await db
      .update(fleetEnrollmentTokens)
      .set({ lastUsedAt: nowIso })
      .where(eq(fleetEnrollmentTokens.id, tokenRow.id));

    const [org] = await db
      .select({ id: organizations.id, name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, tokenRow.organizationId))
      .limit(1);

    const policy = await resolveOrgPolicyForOrganization(tokenRow.organizationId);

    await recordAuditEvent({
      userId: tokenRow.createdByUserId,
      actorUsername: username || hostname,
      organizationId: tokenRow.organizationId,
      projectId: tokenRow.projectId,
      action: existingDevice ? "fleet.device_checkin" : "fleet.device_enrolled",
      resourceType: "fleet_device",
      resourceId: deviceId,
      headers: req.headers,
      metadata: {
        hostname,
        osPlatform,
        cliVersion,
        sdkVersion,
        tokenPrefix: tokenRow.tokenPrefix,
        rotatedKey: Boolean(machineApiKey),
      },
    });

    return NextResponse.json({
      enrolled: true,
      deviceId,
      organizationId: tokenRow.organizationId,
      organizationName: org?.name || tokenRow.organizationId,
      projectId: tokenRow.projectId,
      ...(machineApiKey ? { machineApiKey, keyPrefix } : {}),
      policy,
    });
  } catch (err: unknown) {
    return apiError(err, "Fleet enrollment failed", 500);
  }
}
