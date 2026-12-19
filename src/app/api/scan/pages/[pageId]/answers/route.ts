import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { guarded, limit, RequestError } from "@/lib/security";
import { getCurrentSessionUser } from "@/lib/auth";
import { getDbConnection } from "@/db";
import { fetchExamByIdFromDb } from "@/lib/dbQueries";

async function owner(req: NextRequest, pageId: string) {
  const user = await getCurrentSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  await limit("SCAN", user.id);
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(pageId)) throw new RequestError(404);
  const { db } = await getDbConnection();
  return { user, db };
}
async function get(_req: NextRequest, ctx: { params: Promise<{ pageId: string }> }) {
  const { pageId } = await ctx.params;
  const access = await owner(_req, pageId);
  if (access instanceof NextResponse) return access;
  const row = (
    await access.db!.execute(
      sql`SELECT corrected_document_id,transformations,ocr_status,teacher_answers,teacher_answers_revision,ocr_version,ocr_history FROM scan_pages WHERE owner_id=${access.user!.id} AND page_id=${pageId}::uuid`,
    )
  ).rows[0];
  if (!row) throw new RequestError(404);
  return NextResponse.json(row);
}
async function put(req: NextRequest, ctx: { params: Promise<{ pageId: string }> }) {
  const { pageId } = await ctx.params;
  const access = await owner(req, pageId);
  if (access instanceof NextResponse) return access;
  const body = (await req.json()) as { revision?: number; segments?: unknown; examId?: string };
  if (
    !Number.isSafeInteger(body.revision) ||
    Number(body.revision) < 0 ||
    !Array.isArray(body.segments) ||
    body.segments.length > 200 ||
    !body.examId
  )
    throw new RequestError();
  const exam = await fetchExamByIdFromDb(body.examId, access.user!.id);
  if (!exam) throw new RequestError(404);
  const valid = body.segments.every(
    (s: Record<string, unknown>) =>
      s &&
      typeof s.segmentId === "string" &&
      s.segmentId.length <= 100 &&
      s.pageId === pageId &&
      typeof s.text === "string" &&
      s.text.length <= 30000 &&
      typeof s.rawText === "string" &&
      s.rawText.length <= 30000 &&
      ["mapped", "ambiguous", "unmapped"].includes(String(s.mappingStatus)) &&
      Array.isArray(s.candidateQuestionIds) &&
      s.candidateQuestionIds.length <= 30 &&
      (!s.questionId || typeof s.questionId === "string") &&
      Number.isFinite(s.confidence) &&
      Number(s.confidence) >= 0 &&
      Number(s.confidence) <= 1 &&
      ["crossedOut", "uncertain", "unreadable", "continuation"].every(
        (k) => s[k] === undefined || typeof s[k] === "boolean",
      ) &&
      ["sectionId", "questionNumber", "subQuestionNumber", "selectedOption"].every(
        (k) => s[k] == null || typeof s[k] === "string",
      ),
  );
  if (!valid || new Set(body.segments.map((s) => s.segmentId)).size !== body.segments.length)
    throw new RequestError();
  const questionIds = new Set(exam.questions.map((q) => q.id));
  if (
    body.segments.some(
      (s: Record<string, unknown>) =>
        (s.questionId && !questionIds.has(String(s.questionId))) ||
        !(s.candidateQuestionIds as unknown[]).every(
          (id) => typeof id === "string" && questionIds.has(id),
        ),
    )
  )
    throw new RequestError();
  const result = await access.db!.execute(
    sql`UPDATE scan_pages SET teacher_answers=${JSON.stringify(body.segments)}::jsonb,teacher_answers_revision=teacher_answers_revision+1,updated_at=now() WHERE owner_id=${access.user!.id} AND page_id=${pageId}::uuid AND ocr_status<>'processing' AND process_status<>'processing' AND teacher_answers_revision=${body.revision} RETURNING teacher_answers_revision`,
  );
  if (!result.rows.length) {
    const exists = (
      await access.db!.execute(
        sql`SELECT 1 FROM scan_pages WHERE owner_id=${access.user!.id} AND page_id=${pageId}::uuid`,
      )
    ).rows.length;
    if (!exists) throw new RequestError(404);
    throw new RequestError(409);
  }
  return NextResponse.json({
    saved: true,
    revision: (result.rows[0] as { teacher_answers_revision: number }).teacher_answers_revision,
  });
}
export const GET = guarded(get);
export const PUT = guarded(put);
