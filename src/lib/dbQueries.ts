import { RequestError } from "./security";
import { sql, and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";
import { getDbConnection } from "@/db";
import {
  approvedRubrics,
  exams,
  gradedAnswers,
  questions,
  submissions,
} from "@/db/schema";
import { getInMemoryStore } from "@/lib/inMemoryStore";
import {
  Exam,
  ExamQuestion,
  GradedQuestionResult,
  QuestionType,
  StudentSubmission,
} from "@/types/exam";

// All queries are scoped to the signed-in teacher: a teacher only ever sees
// the exams they created and the papers graded for those exams.

export async function fetchAllExamsFromDb(userId: string): Promise<Exam[]> {
  const { db } = await getDbConnection();
  if (!db) {
    const mem = getInMemoryStore();
    return mem.exams.filter((e) => mem.examOwners[e.id] === userId);
  }

  const examRows = await db
    .select()
    .from(exams)
    .where(eq(exams.createdBy, userId))
    .orderBy(desc(exams.createdAt));
  if (examRows.length === 0) return [];

  const approvals = await db.select({examId:approvedRubrics.examId, version:approvedRubrics.version, digest:approvedRubrics.digest, draftId:approvedRubrics.draftId}).from(approvedRubrics).where(eq(approvedRubrics.ownerId,userId));
  const questionRows = await db
    .select()
    .from(questions)
    .where(inArray(questions.examId, examRows.map((e) => e.id)))
    .orderBy(asc(questions.questionNumber));

  const qByExam = new Map<string, ExamQuestion[]>();
  for (const qr of questionRows) {
    const list = qByExam.get(qr.examId) || [];
    const rubricJson = qr.rubricCriteria || { criteria: [] };
    list.push({
      id: qr.id,
      number: qr.questionNumber,
      type: qr.type as QuestionType,
      prompt: qr.prompt,
      maxMarks: qr.maxMarks,
      markingIncrement:rubricJson.markingIncrement,
      sourceNumber:rubricJson.sourceNumber,
      optionalGroup:rubricJson.optionalGroup ?? null,
      optionalChoose:rubricJson.optionalChoose,
      mcqOptions: rubricJson.mcqOptions,
      correctOption: rubricJson.correctOption,
      acceptedBlanks: rubricJson.acceptedBlanks,
      referenceAnswer: qr.referenceAnswer,
      rubricCriteria: rubricJson.criteria || [],
    });
    qByExam.set(qr.examId, list);
  }

  return examRows.map((er) => ({
    id: er.id,
    approval:approvals.find(a=>a.examId===er.id),
    title: er.title,
    subject: er.subject,
    gradeLevel: er.gradeLevel,
    term: er.term,
    createdAt: er.createdAt.toISOString(),
    totalMarks: er.totalMarks,
    questions: qByExam.get(er.id) || [],
  }));
}

export async function fetchExamByIdFromDb(
  examId: string,
  userId: string
): Promise<Exam | null> {
  const all = await fetchAllExamsFromDb(userId);
  return all.find((e) => e.id === examId) ?? null;
}

export async function fetchAllSubmissionsFromDb(userId: string): Promise<StudentSubmission[]> {
  const { db } = await getDbConnection();
  if (!db) {
    const mem = getInMemoryStore();
    return mem.submissions.filter((s) => mem.examOwners[s.examId] === userId);
  }

  const ownedExamIds = (
    await db.select({ id: exams.id }).from(exams).where(eq(exams.createdBy, userId))
  ).map((r) => r.id);
  if (ownedExamIds.length === 0) return [];

  const subRows = await db
    .select()
    .from(submissions)
    .where(inArray(submissions.examId, ownedExamIds))
    .orderBy(desc(submissions.createdAt));
  if (subRows.length === 0) return [];

  const gaRows = await db
    .select()
    .from(gradedAnswers)
    .where(inArray(gradedAnswers.submissionId, subRows.map((s) => s.id)));
  const qRows = await db
    .select()
    .from(questions)
    .where(inArray(questions.examId, ownedExamIds));

  const qMetaMap = new Map(qRows.map((q) => [q.id, q]));
  const gaBySub = new Map<string, GradedQuestionResult[]>();

  for (const ga of gaRows) {
    const qMeta = qMetaMap.get(ga.questionId);
    const ev = ga.rubricEvidence || { criteriaResults: [], feedback: "", gradingEngine: "" };
    const list = gaBySub.get(ga.submissionId) || [];
    list.push({
      questionId: ga.questionId,
      questionNumber: qMeta?.questionNumber ?? list.length + 1,
      questionType: (qMeta?.type as QuestionType) ?? "SHORT_ANSWER",
      prompt: qMeta?.prompt ?? "",
      extractedText: ga.ocrText,
      selectedOption: ev.selectedOption,
      awardedMarks: ga.awardedMarks,
      maxMarks: qMeta?.maxMarks ?? 5,
      confidence: ga.confidenceScore,
      needsHumanReview: ga.needsReview,
      teacherOverridden: ga.teacherOverridden,
      criteriaResults: ev.criteriaResults || [],
      feedback: ev.feedback || "",
      gradingEngine: ev.gradingEngine || "",
      assessment: ev.assessment,
    });
    gaBySub.set(ga.submissionId, list);
  }

  return subRows.map((sr) => {
    const qResults = (gaBySub.get(sr.id) || []).sort(
      (a, b) => a.questionNumber - b.questionNumber
    );
    const maxTotal =
      sr.maxTotalMarks > 0
        ? sr.maxTotalMarks
        : qResults.reduce((acc, q) => acc + q.maxMarks, 0);
    const pct = Number(((sr.totalMarks / Math.max(1, maxTotal)) * 100).toFixed(1));
    const anyFlagged =
      sr.status === "needs_review" ||
      (sr.status !== "teacher_approved" && qResults.some((q) => q.needsHumanReview));

    return {
      id: sr.id, reviewRevision:sr.reviewRevision,
      examId: sr.examId,
      studentName: sr.studentName,
      rollNumber: sr.studentRollNo,
      submittedAt: sr.createdAt.toISOString(),
      totalAwarded: sr.totalMarks,
      totalMax: maxTotal,
      percentage: pct,
      overallConfidence: sr.overallConfidence,
      needsHumanReview: anyFlagged,
      reviewStatus:
        sr.status === "teacher_approved"
          ? "teacher_approved"
          : sr.status === "auto_verified"
          ? "auto_verified"
          : "needs_review",
      scannedPages: sr.scannedPages || [],
      questionResults: qResults,
    };
  });
}

export async function fetchSubmissionByIdFromDb(
  submissionId: string,
  userId: string
): Promise<StudentSubmission | null> {
  const all = await fetchAllSubmissionsFromDb(userId);
  return all.find((s) => s.id === submissionId) ?? null;
}

export async function upsertExamInDb(exam: Exam, userId: string): Promise<Exam> {
  const { db } = await getDbConnection();
  if (!db) {
    const mem = getInMemoryStore();
    const owner = mem.examOwners[exam.id];
    if (owner && owner !== userId) throw new Error("FORBIDDEN");
    const idx = mem.exams.findIndex((e) => e.id === exam.id);
    if (idx >= 0) mem.exams[idx] = exam;
    else mem.exams.unshift(exam);
    mem.examOwners[exam.id] = userId;
    return exam;
  }

  if ((await db.select({id:approvedRubrics.examId}).from(approvedRubrics).where(eq(approvedRubrics.examId,exam.id))).length) throw new Error("FORBIDDEN");
  const ids = exam.questions.map(q => q.id);
  if (ids.length && (await db.select({ examId: questions.examId }).from(questions)
    .where(inArray(questions.id, ids))).some(row => row.examId !== exam.id)) throw new Error("FORBIDDEN");
  const existing = await db.select().from(exams).where(eq(exams.id, exam.id)).limit(1);

  if (existing.length > 0) {
    if (existing[0].createdBy !== userId) throw new Error("FORBIDDEN");
    await db
      .update(exams)
      .set({
        title: exam.title,
        subject: exam.subject,
        gradeLevel: exam.gradeLevel,
        term: exam.term,
        totalMarks: exam.totalMarks,
      })
      .where(and(eq(exams.id, exam.id), eq(exams.createdBy, userId)));
  } else {
    await db.insert(exams).values({
      id: exam.id,
      title: exam.title,
      subject: exam.subject,
      gradeLevel: exam.gradeLevel,
      term: exam.term,
      totalMarks: exam.totalMarks,
      createdBy: userId,
      createdAt: new Date(),
    });
  }

  const incomingIds = exam.questions.map((q) => q.id);
  if (incomingIds.length > 0) {
    await db
      .delete(questions)
      .where(and(eq(questions.examId, exam.id), notInArray(questions.id, incomingIds)));
  } else {
    await db.delete(questions).where(eq(questions.examId, exam.id));
  }

  const currentQs =
    incomingIds.length > 0
      ? await db
          .select({ id: questions.id })
          .from(questions)
          .where(and(eq(questions.examId, exam.id), inArray(questions.id, incomingIds)))
      : [];
  const existingQSet = new Set(currentQs.map((q) => q.id));

  for (const q of exam.questions) {
    const rubricPayload = {
      criteria: q.rubricCriteria,
      markingIncrement: q.markingIncrement,
      sourceNumber: q.sourceNumber,
      optionalGroup: q.optionalGroup ?? null,
      optionalChoose: q.optionalChoose,
      mcqOptions: q.mcqOptions,
      correctOption: q.correctOption,
      acceptedBlanks: q.acceptedBlanks,
    };
    if (existingQSet.has(q.id)) {
      await db
        .update(questions)
        .set({
          questionNumber: q.number,
          type: q.type,
          prompt: q.prompt,
          maxMarks: q.maxMarks,
          rubricCriteria: rubricPayload,
          referenceAnswer: q.referenceAnswer,
        })
        .where(and(eq(questions.id, q.id), eq(questions.examId, exam.id)));
    } else {
      await db.insert(questions).values({
        id: q.id,
        examId: exam.id,
        questionNumber: q.number,
        type: q.type,
        prompt: q.prompt,
        maxMarks: q.maxMarks,
        rubricCriteria: rubricPayload,
        referenceAnswer: q.referenceAnswer,
      });
    }
  }

  return (await fetchExamByIdFromDb(exam.id, userId)) ?? exam;
}

export async function deleteExamFromDb(examId: string, userId: string): Promise<void> {
  const { db } = await getDbConnection();
  if (!db) {
    const mem = getInMemoryStore();
    if (mem.examOwners[examId] !== userId) return;
    mem.exams = mem.exams.filter((e) => e.id !== examId);
    mem.submissions = mem.submissions.filter((s) => s.examId !== examId);
    delete mem.examOwners[examId];
    return;
  }
  await db.delete(exams).where(and(eq(exams.id, examId), eq(exams.createdBy, userId)));
}

export async function insertSubmissionInDb(
  sub: StudentSubmission,
  userId: string
): Promise<StudentSubmission> {
  const { db } = await getDbConnection();
  if (!db) {
    getInMemoryStore().submissions.unshift(sub);
    return sub;
  }

  const exam = await fetchExamByIdFromDb(sub.examId, userId);
  if (!exam || sub.questionResults.some(r => !exam.questions.some(q => q.id === r.questionId))) throw new Error("FORBIDDEN");
  await db.insert(submissions).values({
    id: sub.id,
    examId: sub.examId,
    studentName: sub.studentName,
    studentRollNo: sub.rollNumber,
    status: sub.reviewStatus,
    totalMarks: sub.totalAwarded,
    maxTotalMarks: sub.totalMax,
    overallConfidence: sub.overallConfidence,
    scannedPages: sub.scannedPages,
    createdAt: new Date(sub.submittedAt),
  });

  const primaryImageUrl =
    sub.scannedPages[0]?.warpedDataUrl || sub.scannedPages[0]?.previewDataUrl || null;

  if (sub.questionResults.length > 0) {
    await db.insert(gradedAnswers).values(
      sub.questionResults.map((qr) => ({
        id: `ga-${sub.id}-${qr.questionId}`,
        submissionId: sub.id,
        questionId: qr.questionId,
        imageUrl: primaryImageUrl,
        ocrText: qr.extractedText,
        rubricEvidence: {
          assessment: qr.assessment,
          criteriaResults: qr.criteriaResults,
          feedback: qr.feedback,
          gradingEngine: qr.gradingEngine,
          selectedOption: qr.selectedOption,
        },
        awardedMarks: qr.awardedMarks,
        confidenceScore: qr.confidence,
        needsReview: qr.needsHumanReview,
        teacherOverridden: Boolean(qr.teacherOverridden),
      }))
    );
  }

  return (await fetchSubmissionByIdFromDb(sub.id, userId)) ?? sub;
}

export async function updateSubmissionInDb(
  sub: StudentSubmission,
  userId: string
): Promise<StudentSubmission | null> {

  if(!sub?.id)throw new RequestError();
  const owned=await fetchSubmissionByIdFromDb(sub.id,userId);
  if(!owned||owned.examId!==sub.examId)return null;
  if(sub.reviewRevision!==owned.reviewRevision)throw new RequestError(409);
  const exam=await fetchExamByIdFromDb(owned.examId,userId);
  if(!exam||!Array.isArray(sub.questionResults)||sub.questionResults.length!==owned.questionResults.length)throw new RequestError();
  const final=sub.reviewStatus==="teacher_approved";
  const changes=owned.questionResults.map(old=>{
    const result=sub.questionResults.find(r=>r.questionId===old.questionId);
    const increment=exam.questions.find(q=>q.id===old.questionId)?.markingIncrement??0.001;
    if(!result||!Number.isFinite(result.awardedMarks)||result.awardedMarks<0||result.awardedMarks>old.maxMarks||
      (result.awardedMarks!==old.awardedMarks&&Math.abs(result.awardedMarks/increment-Math.round(result.awardedMarks/increment))>1e-6)||
      typeof result.extractedText!=="string"||result.extractedText.length>30000||
      !Array.isArray(result.criteriaResults)||result.criteriaResults.length!==old.criteriaResults.length)throw new RequestError();
    const criteria=old.criteriaResults.map(c=>{
      const item=result.criteriaResults.find(i=>i.criterionId===c.criterionId);
      if(!item||!Number.isFinite(item.awarded)||item.awarded<0||item.awarded>c.weight)throw new RequestError();
      return {...c,awarded:item.awarded,satisfied:item.awarded===c.awarded?c.satisfied:item.awarded===c.weight};
    });
    const changed=result.awardedMarks!==old.awardedMarks||old.extractedText!==result.extractedText||
      criteria.some((c,i)=>c.awarded!==old.criteriaResults[i].awarded);
    return {qid:old.questionId,marks:result.awardedMarks,answer:result.extractedText,criteria,
      overridden:!!old.teacherOverridden||changed||!!result.teacherOverridden,
      review:!final&&!changed&&old.needsHumanReview};
  });
  const total=Number(changes.reduce((n,r)=>n+r.marks,0).toFixed(3));
  const {db}=await getDbConnection();
  // Claim the revision and write all teacher decisions in one statement on both drivers.
  const saved=await db!.execute(sql`
    WITH paper AS (
      UPDATE submissions SET review_revision=review_revision+1, status=${final?"teacher_approved":"needs_review"},
        total_marks=${total}
      WHERE id=${owned.id} AND review_revision=${owned.reviewRevision}
        AND exam_id IN (SELECT id FROM exams WHERE created_by=${userId}) RETURNING id
    )
    UPDATE graded_answers g SET ocr_text=c.answer, awarded_marks=c.marks, teacher_overridden=c.overridden,
      needs_review=c.review, rubric_evidence=jsonb_set(g.rubric_evidence,'{criteriaResults}',c.criteria)
    FROM paper,jsonb_to_recordset(${JSON.stringify(changes)}::jsonb)
      AS c(qid text,marks float8,answer text,criteria jsonb,overridden boolean,review boolean)
    WHERE g.submission_id=paper.id AND g.question_id=c.qid RETURNING g.id`);
  if(!saved.rows.length)throw new RequestError(409);
  return fetchSubmissionByIdFromDb(owned.id,userId);
}
