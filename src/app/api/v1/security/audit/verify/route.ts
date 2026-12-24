import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/db";
import { auditLogs, organizationMembers, organizations } from "@/db/schema";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { verifyAuditChainWithCheckpoint, type AuditChainCheckpoint } from "@/lib/security/audit-chain";
import {
  canSessionAccessOrgScope,
  canSessionMutateUserLevelResource,
} from "@/lib/security/session-scope";

export const dynamic = "force-dynamic";

const DEFAULT_BATCH_SIZE = 1000;
const MAX_BATCH_SIZE = 2500;
const MAX_CHUNKS_PER_REQUEST = 10;

/**
 * Verifies the audit hash chain per organization (?organizationId=...) when specified,
 * or for the caller's own unscoped actions.
 * Uses paginated sequence checkpoints (?cursorSeq=&expectedPrev=&batchSize=) so chains larger than
 * 5,000 rows are verified cleanly across bounded chunks without dropping or timing out.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const organizationId = req.nextUrl.searchParams.get("organizationId")?.trim() || null;
  const rawCursorSeq = Number(req.nextUrl.searchParams.get("cursorSeq") || "0");
  const initialCursorSeq = Number.isFinite(rawCursorSeq) && rawCursorSeq > 0 ? Math.floor(rawCursorSeq) : 0;
  const rawExpectedPrev = req.nextUrl.searchParams.get("expectedPrev")?.trim() || "GENESIS";
  const rawBatchSize = Number(req.nextUrl.searchParams.get("batchSize") || DEFAULT_BATCH_SIZE);
  const batchSize = Math.max(
    10,
    Math.min(MAX_BATCH_SIZE, Number.isFinite(rawBatchSize) ? Math.floor(rawBatchSize) : DEFAULT_BATCH_SIZE)
  );

  if (organizationId) {
    if (!canSessionAccessOrgScope(user, organizationId)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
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
              eq(organizationMembers.userId, user.id),
              eq(organizationMembers.status, "active")
            )
          )
          .limit(1);

    if (!membership) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  } else if (!canSessionMutateUserLevelResource(user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const baseFilter = organizationId
    ? eq(auditLogs.organizationId, organizationId)
    : and(eq(auditLogs.userId, user.id), isNull(auditLogs.organizationId));

  let cursorSeq = initialCursorSeq;
  let checkpoint: AuditChainCheckpoint = {
    expectedPrev: initialCursorSeq > 0 ? rawExpectedPrev : "GENESIS",
    expectedSeq: initialCursorSeq,
    chainStarted: initialCursorSeq > 0,
  };
  let totalChecked = 0;
  let lastRow: typeof auditLogs.$inferSelect | null = null;
  let hasMore = false;

  for (let chunkIdx = 0; chunkIdx < MAX_CHUNKS_PER_REQUEST; chunkIdx++) {
    const rows = await db
      .select()
      .from(auditLogs)
      .where(cursorSeq > 0 ? and(baseFilter, gt(auditLogs.seq, cursorSeq)) : baseFilter)
      .orderBy(asc(auditLogs.seq), asc(auditLogs.createdAt))
      .limit(batchSize + 1);

    hasMore = rows.length > batchSize;
    const chunk = hasMore ? rows.slice(0, batchSize) : rows;
    if (chunk.length === 0) {
      hasMore = false;
      break;
    }

    const res = await verifyAuditChainWithCheckpoint(chunk, checkpoint);
    totalChecked += res.checked;

    if (!res.valid) {
      return NextResponse.json({
        valid: false,
        checked: totalChecked,
        brokenAtId: res.brokenAtId,
        reason: res.reason,
        checkpoint,
        complete: false,
        scope: organizationId ? "organization" : "own-actions",
        ...(organizationId ? { organizationId } : {}),
      });
    }

    lastRow = chunk[chunk.length - 1];
    cursorSeq = lastRow.seq;
    if (res.nextCheckpoint) {
      checkpoint = res.nextCheckpoint;
    }

    if (!hasMore) break;
  }

  const head = lastRow
    ? { seq: lastRow.seq, entryHash: lastRow.entryHash, createdAt: lastRow.createdAt }
    : null;

  return NextResponse.json({
    valid: true,
    checked: totalChecked,
    head,
    complete: !hasMore,
    nextCursorSeq: hasMore ? cursorSeq : null,
    nextExpectedPrev: hasMore ? checkpoint.expectedPrev : null,
    checkpoint,
    scope: organizationId ? "organization" : "own-actions",
    ...(organizationId ? { organizationId } : {}),
  });
}
