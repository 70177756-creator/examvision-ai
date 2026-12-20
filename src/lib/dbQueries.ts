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
  ExamApprovalMetadata,
  ExamQuestion,
  GradedQuestionResult,
  QuestionType,
  ReviewAuditEntry,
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

  const approvals = await db
    .select({
      examId: approvedRubrics.examId,
      version: approvedRubrics.version,
      digest: approvedRubrics.digest,
      draftId: approvedRubrics.draftId,
      seriesId: approvedRubrics.seriesId,
      approvedAt: approvedRubrics.approvedAt,
      payload: approvedRubrics.payload,
    })
    .from(approvedRubrics)
    .where(eq(approvedRubrics.ownerId, userId));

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
      markingIncrement: rubricJson.markingIncrement,
      sourceNumber: rubricJson.sourceNumber,
      optionalGroup: rubricJson.optionalGroup ?? null,
      optionalChoose: rubricJson.optionalChoose,
      mcqOptions: rubricJson.mcqOptions,
      correctOption: rubricJson.correctOption,
      acceptedBlanks: rubricJson.acceptedBlanks,
      referenceAnswer: qr.referenceAnswer,
      rubricCriteria: rubricJson.criteria || [],
    });
    qByExam.set(qr.examId, list);
  }

  return examRows.map((er) => {
    const rawApp = approvals.find((a) => a.examId === er.id);
    let approval: ExamApprovalMetadata | undefined;
    if (rawApp) {
      const p = (rawApp.payload ?? {}) as Record<string, unknown>;
      const sources = Array.isArray(p.sources)
        ? (p.sources as ExamApprovalMetadata["sources"])
        : undefined;
      const paperFromSources = sources?.find(
        (s) => s.role === "paper" && s.fileId,
      )?.fileId;
      const solFromSources = sources?.find(
        (s) => s.role === "solution" && s.fileId,
      )?.fileId;
      approval = {
        version: rawApp.version,
        digest: rawApp.digest,
        draftId: rawApp.draftId,
        seriesId: rawApp.seriesId,
        approvedAt:
          rawApp.approvedAt?.toISOString?.() ??
          (typeof p.approvedAt === "string" ? p.approvedAt : undefined),
        approvedBy: typeof p.approvedBy === "string" ? p.approvedBy : userId,
        questionPaperDocumentId:
          (typeof p.questionPaperDocumentId === "string"
            ? p.questionPaperDocumentId
            : paperFromSources) ?? null,
        officialSolutionDocumentId:
          (typeof p.officialSolutionDocumentId === "string"
            ? p.officialSolutionDocumentId
            : solFromSources) ?? null,
        sources,
      };
    }
    return {
      id: er.id,
      approval,
      title: er.title,
      subject: er.subject,
      gradeLevel: er.gradeLevel,
      term: er.term,
      createdAt: er.createdAt.toISOString(),
      totalMarks: er.totalMarks,
      questions: qByExam.get(er.id) || [],
    };
  });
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
  const metaBySub = new Map<
    string,
    { rubricVersion?: number; rubricDigest?: string; auditTrail: ReviewAuditEntry[] }
  >();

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

    const prevMeta = metaBySub.get(ga.submissionId) || { auditTrail: [] };
    if (ev.rubricVersion !== undefined) prevMeta.rubricVersion = ev.rubricVersion;
    if (ev.rubricDigest !== undefined) prevMeta.rubricDigest = ev.rubricDigest;
    if (Array.isArray(ev.auditTrail)) {
      for (const entry of ev.auditTrail) {
        if (
          !prevMeta.auditTrail.some(
            (x) =>
              x.at === entry.at &&
              x.action === entry.action &&
              x.questionId === entry.questionId,
          )
        ) {
          prevMeta.auditTrail.push(entry);
        }
      }
    }
    metaBySub.set(ga.submissionId, prevMeta);
  }

  return subRows.map((sr) => {
    const qResults = (gaBySub.get(sr.id) || []).sort(
      (a, b) => a.questionNumber - b.questionNumber
    );
    const subMeta = metaBySub.get(sr.id);
    const maxTotal =
      sr.maxTotalMarks > 0
        ? sr.maxTotalMarks
        : qResults.reduce((acc, q) => acc + q.maxMarks, 0);
    const pct = Number(((sr.totalMarks / Math.max(1, maxTotal)) * 100).toFixed(1));
    const mappedStatus: StudentSubmission["reviewStatus"] =
      sr.status === "teacher_approved"
        ? "teacher_approved"
        : sr.status === "rejected"
        ? "rejected"
        : sr.status === "regrade_requested"
        ? "regrade_requested"
        : sr.status === "auto_verified"
        ? "auto_verified"
        : "needs_review";
    const anyFlagged =
      mappedStatus !== "teacher_approved" ||
      qResults.some((q) => q.needsHumanReview);

    return {
      id: sr.id,
      reviewRevision: sr.reviewRevision,
      examId: sr.examId,
      studentName: sr.studentName,
      rollNumber: sr.studentRollNo,
      submittedAt: sr.createdAt.toISOString(),
      totalAwarded: sr.totalMarks,
      totalMax: maxTotal,
      percentage: pct,
      overallConfidence: sr.overallConfidence,
      needsHumanReview: mappedStatus === "teacher_approved" ? false : anyFlagged,
      reviewStatus: mappedStatus,
      rubricVersion: subMeta?.rubricVersion,
      rubricDigest: subMeta?.rubricDigest,
      auditTrail: subMeta?.auditTrail?.sort((a, b) => b.at.localeCompare(a.at)) ?? [],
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
          rubricVersion: sub.rubricVersion ?? exam.approval?.version,
          rubricDigest: sub.rubricDigest ?? exam.approval?.digest,
          auditTrail: sub.auditTrail,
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
  if (!sub?.id) throw new RequestError();
  const owned = await fetchSubmissionByIdFromDb(sub.id, userId);
  if (!owned || owned.examId !== sub.examId) return null;
  if (sub.reviewRevision !== owned.reviewRevision) throw new RequestError(409);
  const exam = await fetchExamByIdFromDb(owned.examId, userId);
  if (
    !exam ||
    !Array.isArray(sub.questionResults) ||
    sub.questionResults.length !== owned.questionResults.length
  )
    throw new RequestError();

  const wasApproved = owned.reviewStatus === "teacher_approved";
  const nextStatus: StudentSubmission["reviewStatus"] =
    sub.reviewStatus === "teacher_approved"
      ? "teacher_approved"
      : sub.reviewStatus === "rejected"
      ? "rejected"
      : sub.reviewStatus === "regrade_requested"
      ? "regrade_requested"
      : "needs_review";
  const final = nextStatus === "teacher_approved";

  // Approved results are locked unless an explicit audited revision reason is supplied.
  if (wasApproved && !sub.auditReason?.trim()) {
    throw new RequestError(409);
  }

  const nowIso = new Date().toISOString();
  const baseTrail: ReviewAuditEntry[] = [...(owned.auditTrail ?? [])];
  const reasonText = (sub.auditReason ?? "").trim();

  if (wasApproved && nextStatus !== "teacher_approved") {
    baseTrail.push({
      at: nowIso,
      by: userId,
      action: "reopen",
      reason: reasonText,
    });
  }

  const changes = owned.questionResults.map((old, qIdx) => {
    const result = sub.questionResults.find((r) => r.questionId === old.questionId);
    const increment =
      exam.questions.find((q) => q.id === old.questionId)?.markingIncrement ?? 0.001;
    if (
      !result ||
      !Number.isFinite(result.awardedMarks) ||
      result.awardedMarks < 0 ||
      result.awardedMarks > old.maxMarks ||
      (result.awardedMarks !== old.awardedMarks &&
        Math.abs(
          result.awardedMarks / increment - Math.round(result.awardedMarks / increment),
        ) > 1e-6) ||
      typeof result.extractedText !== "string" ||
      result.extractedText.length > 30000 ||
      !Array.isArray(result.criteriaResults) ||
      result.criteriaResults.length !== old.criteriaResults.length
    )
      throw new RequestError();
    const criteria = old.criteriaResults.map((c) => {
      const item = result.criteriaResults.find((i) => i.criterionId === c.criterionId);
      if (!item || !Number.isFinite(item.awarded) || item.awarded < 0 || item.awarded > c.weight)
        throw new RequestError();
      return {
        ...c,
        awarded: item.awarded,
        satisfied:
          item.awarded === c.awarded ? c.satisfied : item.awarded === c.weight,
      };
    });
    const marksChanged = result.awardedMarks !== old.awardedMarks;
    const changed =
      marksChanged ||
      old.extractedText !== result.extractedText ||
      criteria.some((c, i) => c.awarded !== old.criteriaResults[i].awarded);
    if (marksChanged) {
      baseTrail.push({
        at: nowIso,
        by: userId,
        action: "override",
        questionId: old.questionId,
        previousMarks: old.awardedMarks,
        newMarks: result.awardedMarks,
        reason: reasonText || "Teacher mark adjustment",
      });
    } else if (!final && result.needsHumanReview && !old.needsHumanReview && reasonText) {
      baseTrail.push({
        at: nowIso,
        by: userId,
        action: "flag_manual",
        questionId: old.questionId,
        reason: reasonText,
      });
    }
    return {
      qid: old.questionId,
      marks: result.awardedMarks,
      answer: result.extractedText,
      criteria,
      overridden: !!old.teacherOverridden || changed || !!result.teacherOverridden,
      review: !final && !changed && (old.needsHumanReview || result.needsHumanReview),
      isFirst: qIdx === 0,
    };
  });

  if (final && !wasApproved) {
    baseTrail.push({
      at: nowIso,
      by: userId,
      action: "approve",
      reason: reasonText || "Teacher approved final grade",
    });
  } else if (nextStatus === "rejected") {
    baseTrail.push({
      at: nowIso,
      by: userId,
      action: "reject",
      reason: reasonText || "Rejected by teacher",
    });
  } else if (nextStatus === "regrade_requested") {
    baseTrail.push({
      at: nowIso,
      by: userId,
      action: "return_regrade",
      reason: reasonText || "Returned for regrading",
    });
  }

  const changesWithAudit = changes.map((c) => ({
    ...c,
    audit: c.isFirst ? baseTrail : [],
  }));
  const total = Number(changes.reduce((n, r) => n + r.marks, 0).toFixed(3));
  const { db } = await getDbConnection();
  if (!db) {
    const mem = getInMemoryStore();
    const idx = mem.submissions.findIndex((s) => s.id === owned.id);
    if (idx >= 0) {
      mem.submissions[idx] = {
        ...owned,
        ...sub,
        reviewRevision: (owned.reviewRevision ?? 0) + 1,
        reviewStatus: nextStatus,
        needsHumanReview: !final,
        totalAwarded: total,
        auditTrail: baseTrail,
      };
      return mem.submissions[idx];
    }
    return null;
  }

  // Claim the revision and write all teacher decisions + audit trail in one statement on both drivers.
  const saved = await db.execute(sql`
    WITH paper AS (
      UPDATE submissions SET review_revision=review_revision+1, status=${nextStatus},
        total_marks=${total}
      WHERE id=${owned.id} AND review_revision=${owned.reviewRevision}
        AND exam_id IN (SELECT id FROM exams WHERE created_by=${userId}) RETURNING id
    )
    UPDATE graded_answers g SET ocr_text=c.answer, awarded_marks=c.marks, teacher_overridden=c.overridden,
      needs_review=c.review,
      rubric_evidence=CASE
        WHEN jsonb_array_length(c.audit) > 0
          THEN jsonb_set(jsonb_set(g.rubric_evidence,'{criteriaResults}',c.criteria),'{auditTrail}',c.audit)
        ELSE jsonb_set(g.rubric_evidence,'{criteriaResults}',c.criteria)
      END
    FROM paper,jsonb_to_recordset(${JSON.stringify(changesWithAudit)}::jsonb)
      AS c(qid text,marks float8,answer text,criteria jsonb,overridden boolean,review boolean,audit jsonb)
    WHERE g.submission_id=paper.id AND g.question_id=c.qid RETURNING g.id`);
  if (!saved.rows.length) throw new RequestError(409);
  return fetchSubmissionByIdFromDb(owned.id, userId);
}
