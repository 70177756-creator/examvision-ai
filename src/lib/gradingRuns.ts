import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { gradingRuns } from "@/db/schema";
import type {
  ExamQuestion,
  Exam,
  GradingItem,
  GradingRun,
  GradingProgress,
  ScannedPageRecord,
} from "@/types/exam";
import { fetchExamByIdFromDb, fetchSubmissionByIdFromDb } from "./dbQueries";
import { fromMilliMarks, toMilliMarks } from "./gradingValidator";
import { RequestError } from "./security";
import {combineConfirmedSegments,type OcrAnswerSegment} from "./answerMapping";
import { validatePages } from "./blobStorage";
import { evaluateItem } from "./gradeItem";

type Row = typeof gradingRuns.$inferSelect;
type Body = {
  examId?: string;
  mode?: string;
  runId?: string;
  revision?: number;
  questionId?: string;
  submissionId?: string;
  editedOcrText?: string;
  marks?: number;
  studentName?: string;
  rollNumber?: string;
  scannedPages?: ScannedPageRecord[];
  answers?: Record<string, GradingItem["answer"]>;
  optionalSelections?: Record<string, string[]>;
};

function hash(value: unknown) {
  // PostgreSQL JSONB may reorder keys.
  const stable = JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  return createHash("sha256").update(stable).digest("hex");
}
function required(value: unknown, max = 160) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new RequestError();
  return value.trim();
}
function answerFor(q: ExamQuestion, a?: GradingItem["answer"], validPageIds=new Set<string>()) {
  if (
    (a !== undefined && (!a || typeof a !== "object" || typeof a.text !== "string")) ||
    (a?.text?.length ?? 0) > 30000 ||
    (a?.ocrConfidence !== undefined &&
      !(
        Number.isFinite(a.ocrConfidence) &&
        a.ocrConfidence >= 0 &&
        a.ocrConfidence <= 1
      ))
  )
    throw new RequestError();
  if (a?.selectedOption !== undefined && typeof a.selectedOption !== "string")
    throw new RequestError();
  if(a?.sourcePageIds!==undefined&&(!Array.isArray(a.sourcePageIds)||a.sourcePageIds.length>12||a.sourcePageIds.some(id=>!validPageIds.has(id))))throw new RequestError();
  if(a?.sourceSegmentIds!==undefined&&(!Array.isArray(a.sourceSegmentIds)||a.sourceSegmentIds.length>100||a.sourceSegmentIds.some(id=>typeof id!=="string"||id.length>100)))throw new RequestError();
  const selectedOption =
    q.type === "MCQ"
      ? (a?.selectedOption || a?.text?.trim() || "").toUpperCase()
      : undefined;
  return { text: a?.text ?? "", selectedOption, ocrConfidence: a?.ocrConfidence,sourcePageIds:a?.sourcePageIds,sourceSegmentIds:a?.sourceSegmentIds };
}

function selectApprovedQuestions(exam: Exam, body: Body) {
  const groups = new Map<string, ExamQuestion[]>();
  for (const q of exam.questions) {
    const name = q.optionalGroup?.trim();
    if (name) groups.set(name, [...(groups.get(name) ?? []), q]);
  }
  let expected = 0;
  for (const [name, items] of groups) {
    const choose = items[0]?.optionalChoose;
    const marks = toMilliMarks(items[0]?.maxMarks ?? 0);
    if (!choose || choose >= items.length || items.some(q => q.optionalChoose !== choose || toMilliMarks(q.maxMarks) !== marks)) throw new RequestError(409);
    expected += choose * marks;
  }
  const compulsory = exam.questions.filter(q => !q.optionalGroup?.trim());
  expected += compulsory.reduce((sum,q) => sum + toMilliMarks(q.maxMarks),0);
  if (expected !== toMilliMarks(exam.totalMarks)) throw new RequestError(409);
  if (!groups.size) return exam.questions;
  const selections=body.optionalSelections;
  if (!selections || Object.keys(selections).length !== groups.size) throw new RequestError(409);
  if (body.answers && (typeof body.answers !== "object" || Array.isArray(body.answers) || Object.keys(body.answers).some(id => !exam.questions.some(q => q.id === id)))) throw new RequestError(400);
  const selected=new Set<string>();
  for (const [name,items] of groups) {
    const ids=selections[name];
    const choose=items[0].optionalChoose!;
    if (!Array.isArray(ids) || ids.length!==choose || new Set(ids).size!==choose || ids.some(id=>!items.some(q=>q.id===id))) throw new RequestError(400);
    ids.forEach(id=>selected.add(id));
  }
  const answeredUnselected=exam.questions.some(q=>q.optionalGroup && !selected.has(q.id) && !!body.answers?.[q.id]?.text?.trim());
  if(answeredUnselected) throw new RequestError(409);
  return exam.questions.filter(q=>!q.optionalGroup?.trim() || selected.has(q.id));
}

// A manual answer has no OCR references. When a teacher cites segments, verify
// the exact saved page order, question and text before trusting those references.
async function checkSources(owner:string,run:GradingRun){
  const cited=run.items.filter(i=>i.answer.sourceSegmentIds?.length||i.answer.sourcePageIds?.length);
  if(!cited.length)return;
  const {db}=await getDbConnection();
  const segments:OcrAnswerSegment[]=[];
  for(const page of run.scannedPages){
    const row=(await db!.execute(sql`SELECT teacher_answers,corrected_document_id FROM scan_pages
      WHERE owner_id=${owner} AND page_id::text=${page.id}`)).rows[0] as {teacher_answers:OcrAnswerSegment[];corrected_document_id:string}|undefined;
    if(!row||page.previewDataUrl!=="/api/files/"+row.corrected_document_id)throw new RequestError(409);
    segments.push(...row.teacher_answers);
  }
  const {answers,unresolved}=combineConfirmedSegments(segments);
  if(unresolved.length)throw new RequestError(409);
  for(const {answer,question} of cited){
    const evidence=segments.filter(s=>!s.crossedOut&&s.questionId===question.id);
    if(answer.text!==answers[question.id]||
       hash(answer.sourceSegmentIds??[])!==hash(evidence.map(s=>s.segmentId))||
       hash(answer.sourcePageIds??[])!==hash([...new Set(evidence.map(s=>s.pageId))]))throw new RequestError(409);
  }
}

async function begin(ownerId: string, body: Body) {
  const prior =
    body.mode === "regrade_question"
      ? await fetchSubmissionByIdFromDb(String(body.submissionId), ownerId)
      : null;
  if (body.mode === "regrade_question" && !prior) throw new RequestError(404);
  const exam = await fetchExamByIdFromDb(
    prior?.examId ?? String(body.examId),
    ownerId,
  );
  if (!exam) throw new RequestError(404);
  let questions = prior
    ? exam.questions.filter((q) => q.id === body.questionId)
    : exam.questions;
  if(exam.approval&&!prior) questions=selectApprovedQuestions(exam,body);
  if (
    prior &&
    (!questions.length ||
      !prior.questionResults.some((q) => q.questionId === body.questionId))
  )
    throw new RequestError(404);
  if (!questions.length || questions.length > 200) throw new RequestError();
  const pages = prior?.scannedPages ?? body.scannedPages ?? [];
  if (!prior) await validatePages(pages, ownerId);
  if (
    pages.some(
      (p) =>
        !Number.isFinite(p.confidence) || p.confidence < 0 || p.confidence > 1,
    )
  )
    throw new RequestError();
  const payload: GradingRun = {
    studentName: prior?.studentName ?? required(body.studentName),
    rollNumber: prior?.rollNumber ?? required(body.rollNumber),
    scannedPages: pages,
    regrade: prior?.id,
    ...(exam.approval ? {approval:exam.approval,questionDigest:hash(questions)} : {}),
    rubricVersion: exam.approval?.digest ?? hash(questions),
    items: questions.map((question) => ({
      question,
      state: "pending",
      answer: answerFor(
        question,
        prior ? { text: body.editedOcrText! } : body.answers?.[question.id],
        new Set(pages.map(p=>p.id)),
      ),
    })),
  };
  if(!prior)await checkSources(ownerId,payload);
  if (Buffer.byteLength(JSON.stringify(payload)) > 1_000_000)
    throw new RequestError(413);
  const id = hash([ownerId, exam.id, payload]);
  if (prior)
    payload.previousAnswerVersion = hash(
      prior.questionResults.find((q) => q.questionId === body.questionId),
    );
  const { db } = await getDbConnection();
  await db!
    .insert(gradingRuns)
    .values({ id, ownerId, examId: exam.id, submissionId: prior?.id, payload })
    .onConflictDoNothing();
  return id;
}

async function load(owner: string, id: string) {
  const { db } = await getDbConnection();
  const [row] = await db!
    .select()
    .from(gradingRuns)
    .where(and(eq(gradingRuns.id, id), eq(gradingRuns.ownerId, owner)));
  if (!row) throw new RequestError(404);
  return row;
}

async function save(row: Row) {
  const { db } = await getDbConnection();
  const [updated] = await db!
    .update(gradingRuns)
    .set({
      payload: row.payload,
      revision: row.revision + 1,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gradingRuns.id, row.id),
        eq(gradingRuns.ownerId, row.ownerId),
        eq(gradingRuns.revision, row.revision),
        eq(gradingRuns.finished, false),
      ),
    )
    .returning();
  return updated;
}

async function progress(row: Row): Promise<GradingProgress> {
  const submission =
    row.finished && row.submissionId
      ? await fetchSubmissionByIdFromDb(row.submissionId, row.ownerId)
      : undefined;
  if (row.finished && !submission) throw new RequestError(404);
  return {
    ...row.payload,
    runId: row.id,
    revision: row.revision,
    examId: row.examId,
    isComplete: row.finished,
    submission: submission ?? undefined,
    needsHumanReview:
      submission?.needsHumanReview ??
      row.payload.items.some(
        (i) =>
          i.state === "review" ||
          i.state === "failed" ||
          i.result?.needsHumanReview,
      ),
  };
}

async function assertCurrent(row: Row) {
  const run = row.payload;
  const exam = await fetchExamByIdFromDb(row.examId, row.ownerId);
  if (!exam) throw new RequestError(404);
  const questionId = run.items[0].question.id;
  const runQuestionIds = new Set(run.items.map(item => item.question.id));
  const current = run.regrade
    ? exam.questions.filter((q) => q.id === questionId)
    : exam.questions.filter(q => runQuestionIds.has(q.id));
  if (current.length !== run.items.length || hash(current) !== (run.questionDigest??run.rubricVersion) || (run.approval && run.rubricVersion!==exam.approval?.digest)) throw new RequestError(409);
  if (run.regrade) {
    const prior = await fetchSubmissionByIdFromDb(run.regrade, row.ownerId);
    const original = prior?.questionResults.find(
      (r) => r.questionId === questionId,
    );
    if (!original || hash(original) !== run.previousAnswerVersion)
      throw new RequestError(409);
  }
}

// Publish only complete papers. The compare-and-set, totals and evidence writes
// share a single SQL statement, including on Neon HTTP without interactive transactions.
async function publish(row: Row) {
  const run = row.payload;
  const { db } = await getDbConnection();
  const id = run.regrade ?? randomUUID();
  const results = run.items.map((i) => i.result!);
  const records = results.map((r) => ({
    qid: r.questionId,
    marks: r.awardedMarks,
    answer: r.extractedText,
    confidence: r.confidence,
    review: r.needsHumanReview,
    overridden: !!r.teacherOverridden,
    evidence: {
      criteriaResults: r.criteriaResults,
      feedback: r.feedback,
      gradingEngine: r.gradingEngine,
      selectedOption: r.selectedOption,
      assessment: r.assessment,
      rubricVersion: run.approval?.version,
      rubricDigest: run.rubricVersion,
    },
  }));
  const awarded = fromMilliMarks(
    results.reduce((n, r) => n + toMilliMarks(r.awardedMarks), 0),
  );
  const maximum = fromMilliMarks(
    results.reduce((n, r) => n + toMilliMarks(r.maxMarks), 0),
  );
  // Every newly graded submission enters the Review Queue before final grade publication.
  const status = "needs_review";
  const claim = sql`UPDATE grading_runs SET finished=true, revision=revision+1, updated_at=now()
    WHERE id=${row.id} AND owner_id=${row.ownerId} AND revision=${row.revision} AND NOT finished
      AND EXISTS (SELECT 1 FROM exams WHERE id=${row.examId} AND created_by=${row.ownerId})
    RETURNING id`;
  if (run.regrade) {
    const r = records[0];
    await db!.execute(sql`
      WITH done AS (${claim}), changed AS (
        UPDATE graded_answers SET ocr_text=${r.answer}, awarded_marks=${r.marks},
          rubric_evidence=${JSON.stringify(r.evidence)}::jsonb, confidence_score=${r.confidence},
          needs_review=true, teacher_overridden=${r.overridden}
        WHERE submission_id=${id} AND question_id=${r.qid} AND EXISTS (SELECT 1 FROM done)
        RETURNING submission_id
      )
      UPDATE submissions SET status='needs_review', review_revision=review_revision+1,
        total_marks=round((SELECT sum(CASE WHEN question_id=${r.qid} THEN ${r.marks} ELSE awarded_marks END)
          FROM graded_answers WHERE submission_id=${id})::numeric,3),
        overall_confidence=(SELECT min(CASE WHEN question_id=${r.qid} THEN ${r.confidence} ELSE confidence_score END)
          FROM graded_answers WHERE submission_id=${id})
      WHERE id=${id} AND exam_id=${row.examId} AND EXISTS (SELECT 1 FROM changed)`);
  } else {
    const image = run.scannedPages[0]?.previewDataUrl ?? null;
    await db!.execute(sql`
      WITH done AS (
        UPDATE grading_runs SET finished=true, submission_id=${id}, revision=revision+1, updated_at=now()
        WHERE id=${row.id} AND owner_id=${row.ownerId} AND revision=${row.revision} AND NOT finished
          AND EXISTS (SELECT 1 FROM exams WHERE id=${row.examId} AND created_by=${row.ownerId})
        RETURNING id
      ), paper AS (
        INSERT INTO submissions(id,exam_id,student_name,student_roll_no,status,total_marks,max_total_marks,overall_confidence,scanned_pages)
        SELECT ${id},${row.examId},${run.studentName},${run.rollNumber},${status},${awarded},${maximum},
          ${Math.min(...results.map((r) => r.confidence))},${JSON.stringify(run.scannedPages)}::jsonb FROM done RETURNING id
      )
      INSERT INTO graded_answers(id,submission_id,question_id,image_url,ocr_text,rubric_evidence,awarded_marks,confidence_score,needs_review,teacher_overridden)
      SELECT 'ga-' || paper.id || '-' || a.qid, paper.id, a.qid, ${image}, a.answer, a.evidence, a.marks,
        a.confidence, a.review, a.overridden FROM paper CROSS JOIN jsonb_to_recordset(${JSON.stringify(records)}::jsonb)
        AS a(qid text, answer text, evidence jsonb, marks float8, confidence float8, review boolean, overridden boolean)`);
  }
}

export async function listRuns(owner: string) {
  const { db } = await getDbConnection();
  const rows = await db!
    .execute(sql`SELECT id, exam_id, payload->>'studentName' AS name
    FROM grading_runs WHERE owner_id=${owner} AND NOT finished ORDER BY updated_at DESC`);
  return rows.rows;
}

export async function gradeRequest(
  owner: string,
  body: Body,
  deadline: number,
) {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new RequestError();
  if (
    body.runId &&
    !["status", "step", "manual", "retry", "finish"].includes(body.mode ?? "")
  )
    throw new RequestError();
  const id = body.runId ? required(body.runId) : await begin(owner, body);
  const row = await load(owner, id);
  const run = row.payload;
  if (row.finished) return progress(row);
  const running = run.items.find((i) => i.state === "running");
  if (running) {
    if (Date.now() - row.updatedAt.getTime() > 75000) {
      running.state = "review";
      running.reason = "dispatch_uncertain";
      await save(row);
    }
    return progress(await load(owner, id));
  }
  if (body.mode === "status" || !body.runId || body.revision !== row.revision)
    return progress(row);
  await assertCurrent(row);
  if (run.items.every((i) => i.result)) {
    await publish(row);
    return progress(await load(owner, id));
  }
  const index = run.items.findIndex((i) => i.question.id === body.questionId);
  const item = run.items[index];
  if (!item) throw new RequestError(404);
  if (item.result) return progress(row);
  if (body.mode === "manual") {
    const q = item.question;
    const marks = body.marks;
    if (
      !["failed", "review"].includes(item.state) ||
      typeof marks !== "number" ||
      !Number.isFinite(marks) ||
      marks < 0 ||
      marks > q.maxMarks ||
      (q.markingIncrement && toMilliMarks(marks)%toMilliMarks(q.markingIncrement)!==0)||
      fromMilliMarks(toMilliMarks(marks)) !== marks
    )
      throw new RequestError();
    item.state = "scored";
    item.result = {
      questionId: q.id,
      questionNumber: q.number,
      questionType: q.type,
      prompt: q.prompt,
      extractedText: item.answer.text,
      selectedOption: item.answer.selectedOption,
      maxMarks: q.maxMarks,
      awardedMarks: marks,
      confidence: 1,
      teacherOverridden: true,
      needsHumanReview: true,
      criteriaResults: [],
      feedback: "Scored manually by teacher.",
      gradingEngine: "teacher",
    };
    await save(row);
  } else {
    const canRetry =
      body.mode === "retry" &&
      [
        "PROVIDER_RATE_LIMITED",
        "not_dispatched",
        "PROVIDER_CONFIG_ERROR",
        "PROVIDER_AUTH_ERROR",
        "PROVIDER_MODEL_NOT_FOUND",
      ].includes(item.reason ?? "");
    if (item.state !== "pending" && !canRetry) return progress(row);
    item.state = "running";
    delete item.reason;
    const claimed = await save(row);
    if (!claimed) return progress(await load(owner, id));
    try {
      claimed.payload.items[index] = await evaluateItem(run, item, deadline);
    } catch {
      claimed.payload.items[index] = {
        ...item,
        state: "failed",
        reason: "dispatch_uncertain",
      };
    }
    await save(claimed);
  }
  const latest = await load(owner, id);
  if (!latest.finished && latest.payload.items.every((i) => i.result)) {
    await assertCurrent(latest);
    await publish(latest);
  }
  return progress(await load(owner, id));
}
