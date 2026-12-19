import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { guarded, limit, RequestError } from "@/lib/security";
import { getCurrentSessionUser } from "@/lib/auth";
import { getDbConnection } from "@/db";
import { readFile } from "@/lib/blobStorage";
import { fetchExamByIdFromDb } from "@/lib/dbQueries";
import { runNvidiaVisionHandwritingOcr } from "@/lib/nvidiaVisionOcr";
import { validateUpload } from "@/lib/uploads";
import { mapAnswerSegments } from "@/lib/answerMapping";

export const maxDuration = 60;
async function post(req: NextRequest, ctx: { params: Promise<{ pageId: string }> }) {
  const user = await getCurrentSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  await limit("SCAN", user.id);
  const { pageId } = await ctx.params;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(pageId)) throw new RequestError(404);
  const { examId, pageNumber } = (await req.json()) as { examId?: string; pageNumber?: number };
  if (!examId) throw new RequestError();
  const exam = await fetchExamByIdFromDb(examId, user.id);
  if (!exam) throw new RequestError(404);
  const { db } = await getDbConnection();
  const claim = await db!.execute(
    sql`UPDATE scan_pages SET ocr_status='processing',updated_at=now() WHERE owner_id=${user.id} AND page_id=${pageId}::uuid AND (ocr_status IN ('not_run','stale','failed') OR (ocr_status='processing' AND updated_at<now()-interval '2 minutes')) AND process_status<>'processing' RETURNING corrected_document_id,ocr_version,ocr_history`,
  );
  const row = claim.rows[0] as
    | {
        corrected_document_id: string | null;
        ocr_version: number;
        ocr_history: Record<string, unknown>[];
      }
    | undefined;
  if (!row) {
    const exists = (
      await db!.execute(
        sql`SELECT 1 FROM scan_pages WHERE owner_id=${user.id} AND page_id=${pageId}::uuid`,
      )
    ).rows.length;
    if (!exists) throw new RequestError(404);
    return NextResponse.json({ error: "ocr_already_processing_or_current" }, { status: 409 });
  }
  try {
    const documentId = row.corrected_document_id;
    if (!documentId) throw new RequestError(409);
    const response = await readFile(documentId, { ...user, role: user.role } as Parameters<
      typeof readFile
    >[1]);
    const bytes = Buffer.from(await response.arrayBuffer());
    const mime = response.headers.get("content-type") || "image/jpeg";
    await validateUpload(bytes, mime);
    const image = `data:${mime};base64,${bytes.toString("base64")}`;
    const rawResult = await runNvidiaVisionHandwritingOcr(image, exam.questions);
    if (!rawResult.usedVisionApi)
      throw new RequestError(
        rawResult.errorCode === "provider_rate_limited"
          ? 429
          : rawResult.errorCode === "invalid_response"
            ? 502
            : 503,
      );
    const result = {
      ...rawResult,
      segments: mapAnswerSegments(
        rawResult.segments ?? Object.values(rawResult.answersByQuestionId),
        exam.questions,
        pageId,
        Number.isSafeInteger(pageNumber) && pageNumber! > 0 ? pageNumber! : 1,
      ),
    };
    const nextVersion = Number(row.ocr_version) + 1;
    const history = [
      ...(row.ocr_history ?? []),
      { version: nextVersion, result, createdAt: new Date().toISOString() },
    ];
    await db!.execute(
      sql`UPDATE scan_pages SET ocr_status='complete',ocr_version=${nextVersion},ocr_history=${JSON.stringify(history)}::jsonb,updated_at=now() WHERE owner_id=${user.id} AND page_id=${pageId}::uuid AND ocr_status='processing'`,
    );
    return NextResponse.json({ pageId, ocrStatus: "complete", ocrVersion: nextVersion, ocr: result });
  } catch (error) {
    await db!.execute(
      sql`UPDATE scan_pages SET ocr_status='failed',updated_at=now() WHERE owner_id=${user.id} AND page_id=${pageId}::uuid AND ocr_status='processing'`,
    );
    throw error;
  }
}
export const POST = guarded(post);
