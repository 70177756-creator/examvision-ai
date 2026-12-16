import { and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";
import { getDbConnection } from "@/db";
import {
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
      id: sr.id,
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
      .where(eq(exams.id, exam.id));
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
        .where(eq(questions.id, q.id));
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
  // Ownership check: the paper must belong to one of this teacher's exams
  const owned = await fetchSubmissionByIdFromDb(sub.id, userId);
  if (!owned) return null;

  const { db } = await getDbConnection();
  if (!db) {
    const mem = getInMemoryStore();
    const idx = mem.submissions.findIndex((s) => s.id === sub.id);
    if (idx >= 0) mem.submissions[idx] = sub;
    return sub;
  }

  await db
    .update(submissions)
    .set({
      studentName: sub.studentName,
      studentRollNo: sub.rollNumber,
      status: sub.reviewStatus,
      totalMarks: sub.totalAwarded,
      maxTotalMarks: sub.totalMax,
      overallConfidence: sub.overallConfidence,
    })
    .where(eq(submissions.id, sub.id));

  for (const qr of sub.questionResults) {
    await db
      .update(gradedAnswers)
      .set({
        ocrText: qr.extractedText,
        rubricEvidence: {
          criteriaResults: qr.criteriaResults,
          feedback: qr.feedback,
          gradingEngine: qr.gradingEngine,
          selectedOption: qr.selectedOption,
        },
        awardedMarks: qr.awardedMarks,
        confidenceScore: qr.confidence,
        needsReview: qr.needsHumanReview,
        teacherOverridden: Boolean(qr.teacherOverridden),
      })
      .where(eq(gradedAnswers.id, `ga-${sub.id}-${qr.questionId}`));
  }

  return (await fetchSubmissionByIdFromDb(sub.id, userId)) ?? sub;
}
