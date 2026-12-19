import type { GradingEngineInput, GradingItem, GradingRun } from "@/types/exam";
import { NvidiaClient, DEFAULT_NVIDIA_API_BASE } from "./nvidiaClient";
import { resolvePhase3CConfig } from "./gradingVerifier";
import { validateInputRubricAndPolicy, toMilliMarks } from "./gradingValidator";
import { gradeSubmissionWithNvidiaLlm } from "./submissionGrader";
import { scrubStudentPiiForExternalAi } from "./piiMasker";

export async function evaluateItem(
  run: GradingRun,
  item: GradingItem,
  deadlineAt: number,
): Promise<GradingItem> {
  const { question: q, answer } = item;
  const review = (reason: string): GradingItem => ({
    question: q,
    answer,
    state: "review",
    reason,
  });
  const confidence = Math.min(
    answer.ocrConfidence ?? 1,
    ...run.scannedPages.map((p) => p.confidence),
  );
  const text = answer.text.trim();
  if (!text && !answer.selectedOption && run.scannedPages.length)
    return review("confirm_blank_scan");
  if (
    q.type === "MCQ" &&
    (!q.correctOption ||
      !/^[A-D]$/.test(q.correctOption) ||
      (q.referenceAnswer && q.referenceAnswer.trim() !== q.correctOption))
  )
    return review("invalid_answer_key");
  if (
    q.type === "MCQ" &&
    (answer.selectedOption || text) &&
    !/^[A-D]$/.test(answer.selectedOption || text)
  )
    return review("ambiguous_selection");

  if (
    !Array.isArray(q.rubricCriteria) ||
    q.rubricCriteria.some((c) => !c?.id || typeof c.description !== "string")
  )
    return review("missing_or_invalid_rubric");
  const input: GradingEngineInput = {
    examId: "assessment",
    questionId: q.id,
    questionNumber: q.number,
    questionType: q.type,
    questionText: q.prompt,
    referenceAnswer: q.referenceAnswer,
    rubricVersion: run.rubricVersion,
    maxMarks: q.maxMarks,
    rubricCriteria: q.rubricCriteria,
    studentAnswer: text,
    approvedAlternatives: q.acceptedBlanks,
    correctOptions: q.correctOption ? [q.correctOption] : undefined,
    gradingRules: {
      markingIncrement: q.markingIncrement ?? (q.rubricCriteria.some(
        (c) => toMilliMarks(c.weight) % 500,
      )
        ? 0.25
        : 0.5),
    },
  };
  const check = validateInputRubricAndPolicy(input);
  if (
    !check.valid ||
    check.warningReviewReasons.length ||
    !q.prompt.trim() ||
    q.rubricCriteria.some(
      (c) =>
        !c.description?.trim() || /^Marking point #\d+$/i.test(c.description),
    ) ||
    q.rubricCriteria.reduce((n, c) => n + toMilliMarks(c.weight), 0) !==
      toMilliMarks(q.maxMarks)
  )
    return review("missing_or_invalid_rubric");

  const budget = Math.min(
    resolvePhase3CConfig().totalDeadlineMs,
    deadlineAt - Date.now(),
  );
  if (budget < 1000)
    return { question: q, answer, state: "failed", reason: "not_dispatched" };
  // Disable transport retries. The engine retains its bounded structural repair
  // and independent verifier. Apply masking to all outbound prompt text as well.
  const client = new NvidiaClient({
    config: { apiBase: DEFAULT_NVIDIA_API_BASE, maxRetries: 0 },
    fetchImpl: (url, init) => {
      const body = JSON.parse(String(init?.body));
      for (const message of body.messages) {
        message.content = scrubStudentPiiForExternalAi(
          message.content,
          run.rollNumber,
          run.studentName,
        ).maskedText;
      }
      return fetch(url, {
        ...init,
        body: JSON.stringify(body),
        cache: "no-store",
      });
    },
  });
  const batch = await gradeSubmissionWithNvidiaLlm(
    {
      examId: input.examId,
      rubricVersion: run.rubricVersion,
      studentName: run.studentName,
      studentRollNo: run.rollNumber,
      questions: [input],
      answers: [
        {
          questionId: q.id,
          studentAnswer: text,
          selectedOptions: answer.selectedOption
            ? [answer.selectedOption]
            : undefined,
          answerEvidence: { ocrConfidence: confidence },
        },
      ],
    },
    {
      client,
      verifierClient: client,
      maxConcurrency: 1,
      deadlineMs: budget,
      submissionDeadlineMs: budget,
    },
  );

  const outcome = batch.questionRecords[0].outcome;
  if (!outcome.ok)
    return { question: q, answer, state: "failed", reason: outcome.errorCode };
  if (!batch.isComplete || outcome.result.gradingState === "unresolved")
    return review("unresolved_evidence");
  const assessment = outcome.result;
  assessment.reviewReasons = assessment.reviewReasons.map((reason) =>
    reason.startsWith("independent_verification_unavailable:")
      ? "independent_verification_unavailable"
      : reason,
  );
  if (
    check.ambiguousPartialCreditCriterionIds.length &&
    q.type !== "FILL_BLANK"
  ) {
    assessment.needsHumanReview = true;
    assessment.reviewReasons.push("ambiguous_partial_credit_policy");
  }
  if (run.scannedPages.some((p) => p.needsHumanReview))
    assessment.reviewReasons.push("scan_quality");
  if (run.regrade) assessment.reviewReasons.push("teacher_regrade");
  const flagged =
    assessment.needsHumanReview ||
    confidence < 0.8 ||
    assessment.reviewReasons.length > 0;
  assessment.needsHumanReview = flagged;
  return {
    question: q,
    answer,
    state: "scored",
    result: {
      questionId: q.id,
      questionNumber: q.number,
      questionType: q.type,
      prompt: q.prompt,
      extractedText: answer.text,
      selectedOption: answer.selectedOption,
      maxMarks: q.maxMarks,
      awardedMarks: assessment.awardedMarks,
      confidence,
      needsHumanReview: flagged,
      feedback: assessment.feedback,
      gradingEngine: assessment.modelId,
      assessment,
      criteriaResults: assessment.criteriaResults.map((c) => ({
        criterionId: c.criterionId,
        description: c.criterionDescription,
        weight: c.maxMarks,
        awarded: c.awardedMarks,
        satisfied: c.status === "satisfied",
      })),
    },
  };
}
