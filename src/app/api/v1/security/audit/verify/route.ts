import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/db";
import { auditLogs, organizationMembers, organizations } from "@/db/schema";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { verifyAuditChain } from "@/lib/security/audit-chain";

export const dynamic = "force-dynamic";

const MAX_CHAIN_ENTRIES = 5000;

/**
 * Verifies the audit hash chain per organization (?organizationId=...) when specified,
 * or for the caller's own unscoped actions.
 * Chains longer than MAX_CHAIN_ENTRIES are not verified in-request.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const organizationId = req.nextUrl.searchParams.get("organizationId")?.trim() || null;

  if (organizationId) {
    const [ownedOrg] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(and(eq(organizations.id, organizationId), eq(organizations.ownerUserId, user.id)))
      .limit(1);

    const [membership] = ownedOrg
      ? [ownedOrg]
      : await db
          .select({ id: organizationMembers.id })
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, organizationId),
              or(
                eq(organizationMembers.userId, user.id),
                eq(organizationMembers.githubUsername, user.githubUsername.toLowerCase())
              )
            )
          )
          .limit(1);

    if (!membership) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  const rows = await db
    .select()
    .from(auditLogs)
    .where(
      organizationId
        ? eq(auditLogs.organizationId, organizationId)
        : and(eq(auditLogs.userId, user.id), isNull(auditLogs.organizationId))
    )
    .orderBy(asc(auditLogs.seq), asc(auditLogs.createdAt))
    .limit(MAX_CHAIN_ENTRIES + 1);

  if (rows.length > MAX_CHAIN_ENTRIES) {
    return NextResponse.json({
      valid: null,
      complete: false,
      scope: organizationId ? "organization" : "own-actions",
      ...(organizationId ? { organizationId } : {}),
      reason: `Chain has more than ${MAX_CHAIN_ENTRIES} entries; verification is not run in-request.`,
    });
  }

  const result = await verifyAuditChain(rows);
  const last = rows[rows.length - 1];
  const head = last ? { seq: last.seq, entryHash: last.entryHash, createdAt: last.createdAt } : null;
  return NextResponse.json({
    ...result,
    head,
    complete: true,
    scope: organizationId ? "organization" : "own-actions",
    ...(organizationId ? { organizationId } : {}),
  });
}
