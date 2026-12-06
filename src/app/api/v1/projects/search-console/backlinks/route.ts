import { NextRequest, NextResponse } from "next/server";
import { client } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveProjectAccess } from "@/lib/security/rbac";
import { apiError } from "@/lib/security/api-error";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { loadBacklinkSnapshot, saveBacklinkSnapshot } from "@/lib/seo/gsc/store";
import { MAX_BACKLINK_CSV_BYTES, parseSearchConsoleBacklinksCsv } from "@/lib/seo/gsc/backlinks";

export const dynamic = "force-dynamic";
const MAX_REQUEST_BYTES = MAX_BACKLINK_CSV_BYTES + 16_384;

async function readBoundedFormData(req: NextRequest): Promise<FormData> {
  const reader = req.body?.getReader();
  if (!reader) throw new Error("Upload body is empty");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new RangeError("Upload exceeds the 2 MB limit");
    }
    chunks.push(value);
  }
  if (!size) throw new Error("Upload body is empty");
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const boundedRequest = new Request(req.url, {
    method: "POST",
    headers: req.headers,
    body: bytes as BodyInit,
  });
  return boundedRequest.formData();
}

/** GET returns the last imported GSC Links CSV summary. POST accepts multipart field `file` from that CSV export. */
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() ?? "";
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    const access = await resolveProjectAccess(projectId, user);
    if (!access?.canRead) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const result = await loadBacklinkSnapshot(client, projectId);
    return NextResponse.json({ projectId, imported: result });
  } catch (error) {
    return apiError(error, "Could not load backlinks", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const projectId = req.nextUrl.searchParams.get("projectId")?.trim() ?? "";
    if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    const access = await resolveProjectAccess(projectId, user);
    if (!access?.canWrite) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const limit = await checkRateLimit({ key: `gsc-backlinks:${user.id}:${projectId}`, limit: 10, windowSeconds: 3600 });
    if (!limit.allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    const length = Number(req.headers.get("content-length") || 0);
    if (length > MAX_REQUEST_BYTES) return NextResponse.json({ error: "Upload exceeds the 2 MB limit" }, { status: 413 });
    if (!req.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;")) {
      return NextResponse.json({ error: "Content-Type must be multipart/form-data" }, { status: 400 });
    }
    let form: FormData;
    try {
      form = await readBoundedFormData(req);
    } catch (error) {
      if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 413 });
      return NextResponse.json({ error: "Invalid multipart upload" }, { status: 400 });
    }
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Upload a CSV file in the file field" }, { status: 400 });
    if (file.size > MAX_BACKLINK_CSV_BYTES) return NextResponse.json({ error: "CSV exceeds the 2 MB limit" }, { status: 413 });
    const csv = await file.text();
    let imported;
    try {
      imported = parseSearchConsoleBacklinksCsv(csv);
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid backlinks CSV" }, { status: 400 });
    }
    await saveBacklinkSnapshot(client, projectId, imported);
    return NextResponse.json({ projectId, imported });
  } catch (error) {
    return apiError(error, "Could not import backlinks", 500);
  }
}
