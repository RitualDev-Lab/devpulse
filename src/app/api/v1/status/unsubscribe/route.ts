import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { projects, statusSubscribers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { resolveUnsubscribeToken, type UnsubscribeResolution } from "@/lib/status/unsubscribe-token";

export const dynamic = "force-dynamic";

const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const PAGE_STYLE =
  "font-family:system-ui;background:#09090b;color:#f4f4f5;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;";
const CARD_STYLE =
  "max-width:420px;padding:24px;border:1px solid #27272a;border-radius:16px;background:#18181b;";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function htmlPage(status: number, title: string, bodyHtml: string): NextResponse {
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head><body style="${PAGE_STYLE}"><div style="${CARD_STYLE}">${bodyHtml}</div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": PAGE_CSP,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
}

function invalidLinkPage(resolution: UnsubscribeResolution): NextResponse {
  const expired = resolution.status === "expired";
  return htmlPage(
    expired ? 410 : 404,
    "Link no longer valid",
    `<h2 style="margin:0 0 8px;">Link no longer valid</h2><p style="color:#a1a1aa;font-size:14px;">${
      expired
        ? "This unsubscribe link has expired. Open a recent status notification and use the link in it."
        : "This unsubscribe link is invalid. It may have been copied incorrectly."
    }</p>`
  );
}

/**
 * GET /api/v1/status/unsubscribe?token=...
 * Read-only: shows a confirmation page. Email link scanners that pre-fetch GET URLs cannot unsubscribe anyone.
 */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token")?.trim() || "";
  const resolution = await resolveUnsubscribeToken(token);
  if (resolution.status !== "ok") return invalidLinkPage(resolution);

  const [project] = await db
    .select({ name: projects.name })
    .from(projects)
    .where(eq(projects.id, resolution.subscriber.projectId))
    .limit(1);
  const projectName = escapeHtml(project?.name || "this status page");
  const email = escapeHtml(resolution.subscriber.email);

  if (!resolution.subscriber.isActive) {
    return htmlPage(
      200,
      "Already unsubscribed",
      `<h2 style="margin:0 0 8px;">Already unsubscribed</h2><p style="color:#a1a1aa;font-size:14px;">${email} is no longer subscribed to ${projectName} status notifications.</p>`
    );
  }

  return htmlPage(
    200,
    "Confirm unsubscribe",
    `<h2 style="margin:0 0 8px;">Unsubscribe?</h2><p style="color:#a1a1aa;font-size:14px;">Stop uptime incident notifications for ${projectName} sent to <strong style="color:#f4f4f5;">${email}</strong>.</p><form method="POST" action="/api/v1/status/unsubscribe" style="margin:16px 0 0;"><input type="hidden" name="token" value="${escapeHtml(token)}"><button type="submit" style="width:100%;padding:10px;border:0;border-radius:10px;background:#f4f4f5;color:#09090b;font-weight:600;cursor:pointer;">Confirm unsubscribe</button></form>`
  );
}

/** POST /api/v1/status/unsubscribe with form field `token` (or JSON `{ token }`) performs the unsubscribe. */
export async function POST(req: NextRequest) {
  let token = req.nextUrl.searchParams.get("token")?.trim() || "";
  const contentType = req.headers.get("content-type") || "";
  try {
    if (contentType.includes("application/json")) {
      const body = await req.json();
      token = String(body?.token || token).trim();
    } else {
      const form = await req.formData();
      token = String(form.get("token") || token).trim();
    }
  } catch {
    return htmlPage(400, "Invalid request", `<h2 style="margin:0 0 8px;">Invalid request</h2>`);
  }

  const resolution = await resolveUnsubscribeToken(token);
  if (resolution.status !== "ok") return invalidLinkPage(resolution);

  await db
    .update(statusSubscribers)
    .set({ isActive: false })
    .where(eq(statusSubscribers.id, resolution.subscriber.id));

  if (contentType.includes("application/json")) {
    return NextResponse.json({ success: true });
  }
  return htmlPage(
    200,
    "Unsubscribed",
    `<h2 style="margin:0 0 8px;">Unsubscribed</h2><p style="color:#a1a1aa;font-size:14px;">You will no longer receive uptime incident notifications from this DevPulse status page.</p>`
  );
}
