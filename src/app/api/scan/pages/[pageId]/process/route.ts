import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { guarded, limit, RequestError } from "@/lib/security";
import { getCurrentSessionUser } from "@/lib/auth";
import { getDbConnection } from "@/db";
import { readFile, storeImage } from "@/lib/blobStorage";
import { analyzeImageQuality, imageData, validateUpload } from "@/lib/uploads";
import { transformImage, type ImageAdjustments, type NormalizedPoint } from "@/lib/imageProcessing";

export const maxDuration = 45;

async function post(req: NextRequest, ctx: { params: Promise<{ pageId: string }> }) {
  const user = await getCurrentSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  await limit("SCAN", user.id);
  await limit("UPLOAD", user.id);
  const { pageId } = await ctx.params;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(pageId)) throw new RequestError(404);
  const requestId = req.headers.get("idempotency-key");
  if (!requestId || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId))
    throw new RequestError();
  const body = (await req.json()) as {
    rotation?: 0 | 90 | 180 | 270;
    corners?: NormalizedPoint[];
    adjustments?: ImageAdjustments;
  };
  if (body.rotation !== undefined && ![0, 90, 180, 270].includes(body.rotation))
    throw new RequestError();
  const { db } = await getDbConnection();
  const row = (
    await db!.execute(
      sql`SELECT original_document_id,corrected_document_id,transformations,process_status,process_request_id FROM scan_pages WHERE owner_id=${user.id} AND page_id=${pageId}::uuid`,
    )
  ).rows[0] as
    | {
        original_document_id: string;
        corrected_document_id: string | null;
        transformations: Record<string, unknown>;
        process_status: string;
        process_request_id: string | null;
      }
    | undefined;
  if (!row) throw new RequestError(404);
  if (row.process_status === "complete" && row.process_request_id === requestId)
    return NextResponse.json({
      pageId,
      correctedDataUrl: `/api/files/${row.corrected_document_id}`,
      transformations: row.transformations,
      idempotentReplay: true,
    });
  const claim = await db!.execute(
    sql`UPDATE scan_pages SET process_status='processing',updated_at=now(),process_request_id=${requestId}::uuid WHERE owner_id=${user.id} AND page_id=${pageId}::uuid AND (process_status<>'processing' OR updated_at<now()-interval '2 minutes') AND ocr_status<>'processing' RETURNING page_id`,
  );
  if (!claim.rows.length)
    return NextResponse.json({ error: "image_processing_in_progress" }, { status: 409 });
  try {
    const sourceResponse = await readFile(row.corrected_document_id ?? row.original_document_id, {
      ...user,
      role: user.role,
    } as Parameters<typeof readFile>[1]);
    const source = Buffer.from(await sourceResponse.arrayBuffer());
    const sourceMime = sourceResponse.headers.get("content-type") || "image/jpeg";
    await validateUpload(source, sourceMime);
    const result = await transformImage(source, {
      rotation: body.rotation,
      corners: body.corners,
      adjustments: body.adjustments,
    });
    const dataUrl = `data:${result.mime};base64,${result.bytes.toString("base64")}`;
    const correctedRef = await storeImage(dataUrl, user.id, "scan");
    const quality = await analyzeImageQuality(result.bytes);
    const transformations = {
      rotation: result.rotation,
      corners: body.corners ?? null,
      adjustments: result.adjustments,
      correctedAt: new Date().toISOString(),
      source: "teacher_confirmed",
    };
    const correctedId = correctedRef.slice("/api/files/".length);
    await db!.execute(
      sql`UPDATE scan_pages SET corrected_document_id=${correctedId}::uuid,transformations=${JSON.stringify(transformations)}::jsonb,quality=${JSON.stringify(quality)}::jsonb,ocr_status=CASE WHEN ocr_status='processing' THEN 'processing' ELSE 'stale' END,process_status='complete',updated_at=now() WHERE owner_id=${user.id} AND page_id=${pageId}::uuid AND process_request_id=${requestId}::uuid`,
    );
    return NextResponse.json({
      pageId,
      originalDataUrl: `/api/files/${row.original_document_id}`,
      correctedDataUrl: correctedRef,
      transformations,
      quality,
      width: result.width,
      height: result.height,
      ocrStatus: "stale",
    });
  } catch (error) {
    await db!.execute(
      sql`UPDATE scan_pages SET process_status='failed',updated_at=now() WHERE owner_id=${user.id} AND page_id=${pageId}::uuid AND process_request_id=${requestId}::uuid`,
    );
    throw error;
  }
}

export const POST = guarded(post);
