import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { guarded, limit, RequestError } from "@/lib/security";
import { getCurrentSessionUser } from "@/lib/auth";
import { getDbConnection } from "@/db";
import { readFile } from "@/lib/blobStorage";
import { fetchExamByIdFromDb } from "@/lib/dbQueries";
import { runNvidiaVisionHandwritingOcr, type VisionOcrResult } from "@/lib/nvidiaVisionOcr";
import { validateUpload } from "@/lib/uploads";
import { mapAnswerSegments } from "@/lib/answerMapping";
import { nextOcrAttempt, ocrProblems, retrySeconds, type OcrAttempt, type OcrCode } from "@/lib/ocrRecovery";

export const maxDuration = 60;

type OcrResult = VisionOcrResult & { segments: ReturnType<typeof mapAnswerSegments> };
type OcrHistoryEntry = OcrAttempt | { version: number; result: OcrResult; createdAt: string; examId?: string };
type Scan = {
  corrected_document_id: string | null;
  ocr_version: number;
  ocr_history: OcrHistoryEntry[];
  ocr_status: string;
  lease?: string;
};

function ocrError(code: OcrCode, seconds = 0, autoRetry = false) {
  const problem = ocrProblems[code];
  return NextResponse.json(
    { code, error: problem.message, retryable: problem.retryable, autoRetry },
    { status: problem.status, headers: seconds ? { "Retry-After": String(seconds) } : {} },
  );
}

function cachedResult(pageId: string, version: number, result: OcrResult) {
  return NextResponse.json({ pageId, ocrStatus: "complete", ocrVersion: version, ocr: result });
}

async function post(req: NextRequest, ctx: { params: Promise<{ pageId: string }> }) {
  const user = await getCurrentSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  try {
    await limit("SCAN", user.id);
  } catch (error) {
    if (error instanceof RequestError && error.status === 429) return ocrError("service_busy", error.retry);
    throw error;
  }
  const { pageId } = await ctx.params;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(pageId)) throw new RequestError(404);
  const { examId, pageNumber } = (await req.json()) as { examId?: string; pageNumber?: number };
  if (!examId) throw new RequestError();
  const exam = await fetchExamByIdFromDb(examId, user.id);
  if (!exam) throw new RequestError(404);
  const { db } = await getDbConnection();
  const page = sql`owner_id=${user.id} AND page_id=${pageId}::uuid`;
  const claim = await db!.execute(sql`
    UPDATE scan_pages SET ocr_status='processing',updated_at=clock_timestamp()
    WHERE ${page} AND process_status<>'processing'
      AND (ocr_status IN ('not_run','stale','failed')
        OR (ocr_status='processing' AND updated_at<now()-interval '2 minutes'))
      AND (ocr_status<>'failed' OR COALESCE((ocr_history->-1->>'retryAt')::numeric, 0) <= extract(epoch from now()) * 1000)
    RETURNING corrected_document_id,ocr_version,ocr_history,updated_at::text AS lease`);
  const row = claim.rows[0] as Scan | undefined;
  if (!row) {
    const saved = (await db!.execute(sql`
      SELECT ocr_version,ocr_history,ocr_status FROM scan_pages WHERE ${page}
    `)).rows[0] as Scan | undefined;
    if (!saved) throw new RequestError(404);
    const latest = saved.ocr_history.at(-1);
    if (saved.ocr_status === "complete" && latest && "result" in latest) {
      const questionIds = new Set(exam.questions.map((question) => question.id));
      const segments = latest.result.segments ?? [];
      const sameExam = latest.examId ? latest.examId === exam.id
        : segments.some((segment) => segment.questionId) &&
          segments.every((segment) => !segment.questionId || questionIds.has(segment.questionId));
      if (!sameExam) return ocrError("different_exam");
      return cachedResult(pageId, saved.ocr_version, latest.result);
    }
    if (saved.ocr_status === "failed" && latest && "kind" in latest)
      return ocrError(latest.code, retrySeconds(latest.retryAt));
    return ocrError("processing", 8);
  }

  const activeLease = sql`${page} AND ocr_status='processing' AND updated_at=${row.lease}::timestamptz`;
  const latest = row.ocr_history.at(-1);
  const previous = latest && "kind" in latest ? latest : undefined;
  // Store just the current failure metadata after the immutable successful OCR results.
  const history = previous ? row.ocr_history.slice(0, -1) : row.ocr_history;
  const fail = async (code: OcrCode, providerStatus?: number, retryAfterMs?: number) => {
    const attempt = nextOcrAttempt(previous, code, Date.now(), retryAfterMs, providerStatus === 503);
    await db!.execute(sql`
      UPDATE scan_pages SET ocr_status='failed',ocr_history=${JSON.stringify([...history, attempt])}::jsonb,updated_at=now()
      WHERE ${activeLease}`);
    console.warn("Student page OCR failed", { code, providerStatus, attempt: attempt.attempts });
    return ocrError(code, retrySeconds(attempt.retryAt), attempt.automatic);
  };

  let bytes: Buffer, mime: string;
  try {
    if (!row.corrected_document_id) return fail("source_unavailable");
    const response = await readFile(row.corrected_document_id, user);
    bytes = Buffer.from(await response.arrayBuffer());
    mime = response.headers.get("content-type") || "image/jpeg";
  } catch {
    return fail("source_unavailable");
  }
  try {
    await validateUpload(bytes, mime);
  } catch {
    return fail("source_invalid");
  }
  try {
    const image = "data:" + mime + ";base64," + bytes.toString("base64");
    const raw = await runNvidiaVisionHandwritingOcr(image, exam.questions);
    if (!raw.usedVisionApi) return fail(raw.errorCode ?? "provider_unavailable", raw.providerStatus, raw.retryAfterMs);
    const result = {
      ...raw,
      segments: mapAnswerSegments(
        raw.segments ?? Object.values(raw.answersByQuestionId),
        exam.questions, pageId, Number.isSafeInteger(pageNumber) && pageNumber! > 0 ? pageNumber! : 1,
      ),
    };
    const version = Number(row.ocr_version) + 1;
    const saved = await db!.execute(sql`
      UPDATE scan_pages SET ocr_status='complete',ocr_version=${version},
        ocr_history=${JSON.stringify([...history, { version, examId: exam.id, result, createdAt: new Date().toISOString() }])}::jsonb,updated_at=now()
      WHERE ${activeLease} RETURNING page_id`);
    return saved.rows.length ? cachedResult(pageId, version, result) : ocrError("processing", 8);
  } catch {
    return fail("service_unavailable");
  }
}
export const POST = guarded(post);
