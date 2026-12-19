/**
 * ExamVision AI — Phase 3C Exam-Level Grading Orchestration (`gradeSubmissionWithNvidiaLlm`)
 *
 * Responsibilities:
 * - Grades questions independently with bounded concurrency (`GRADING_MAX_CONCURRENCY`, default 3).
 * - Preserves previously succeeded (`validated`) question outcomes during safe retries so
 *   already-graded questions are never redundantly re-billed or overwritten.
 * - Tracks `validated`, `disputed`, `unresolved`, `failed_retryable`, `failed_permanent`, `pending`.
 * - Computes submission totals ONLY from valid grading results using integer milli-mark math,
 *   and explicitly distinguishes incomplete totals (`isComplete: false`) from complete totals.
 * - Aggregates end-to-end latency, API calls, repair/verification counts, and token usage.
 */

import type {
  GradingEngineInput,
  GradingEngineOutcome,
  QuestionOrchestrationStatus,
  SubmissionGradingInput,
  SubmissionGradingResult,
  SubmissionQuestionRecord,
} from "../types/exam";
import {
  DEFAULT_GRADING_DEADLINE_MS,
  gradeQuestionWithNvidiaLlm,
  type GradeQuestionOptions,
  GRADING_PROMPT_VERSION,
} from "./nvidiaLlmGrader";
import { fromMilliMarks, toMilliMarks } from "./gradingValidator";
import { resolvePhase3CConfig } from "./gradingVerifier";

export interface GradeSubmissionOptions extends GradeQuestionOptions {
  /** Maximum concurrent question evaluations (default `GRADING_MAX_CONCURRENCY` or 3). */
  maxConcurrency?: number;
  /** Overall submission deadline in ms (default `max(40000, questions * 18000)` capped at 180s). */
  submissionDeadlineMs?: number;
}

function classifyQuestionOutcome(outcome: GradingEngineOutcome): QuestionOrchestrationStatus {
  if (outcome.ok) {
    if (outcome.result.gradingState === "disputed_provisional") return "disputed";
    if (outcome.result.gradingState === "unresolved") return "unresolved";
    return "validated";
  }
  return outcome.retryable ? "failed_retryable" : "failed_permanent";
}

export async function gradeSubmissionWithNvidiaLlm(
  input: SubmissionGradingInput,
  options: GradeSubmissionOptions = {}
): Promise<SubmissionGradingResult> {
  const t0 = Date.now();
  const phaseCfg = resolvePhase3CConfig();
  const maxConcurrency = Math.max(
    1,
    Math.min(6, options.maxConcurrency ?? phaseCfg.maxConcurrency)
  );
  const perQuestionDeadlineMs = options.deadlineMs ?? DEFAULT_GRADING_DEADLINE_MS;
  const submissionDeadlineMs =
    options.submissionDeadlineMs ??
    Math.min(180_000, Math.max(perQuestionDeadlineMs, input.questions.length * 18_000));
  const submissionDeadlineAt = t0 + submissionDeadlineMs;

  const answersByQId = new Map(input.answers.map((a) => [a.questionId, a]));
  const existing = input.existingOutcomes || {};

  const records: (SubmissionQuestionRecord | null)[] = new Array(input.questions.length).fill(null);

  // Build work queue: skip questions that already succeeded cleanly in `existingOutcomes`
  const queueIndices: number[] = [];
  for (let i = 0; i < input.questions.length; i++) {
    const q = input.questions[i];
    const prev = existing[q.questionId];
    if (prev && prev.ok && prev.result.gradingState !== "unresolved") {
      records[i] = {
        questionId: q.questionId,
        questionNumber: q.questionNumber,
        status: classifyQuestionOutcome(prev),
        outcome: prev,
      };
    } else {
      queueIndices.push(i);
    }
  }

  let cursor = 0;

  async function worker(): Promise<void> {
    while (true) {
      const myPos = cursor;
      cursor += 1;
      if (myPos >= queueIndices.length) break;

      const idx = queueIndices[myPos];
      const q = input.questions[idx];
      const ans = answersByQId.get(q.questionId);
      const remainingSubmissionMs = submissionDeadlineAt - Date.now();

      if (remainingSubmissionMs <= 200) {
        const timeoutOutcome: GradingEngineOutcome = {
          ok: false,
          gradingState: "retryable_provider_failure",
          errorCode: "DEADLINE_EXCEEDED",
          retryable: true,
          message: `Submission deadline (${submissionDeadlineMs}ms) exhausted before grading Q${q.questionNumber}.`,
          preservedStudentAnswer: ans?.studentAnswer || "",
          questionId: q.questionId,
          questionNumber: q.questionNumber,
          reviewReasons: ["submission_deadline_exceeded"],
          latencyMs: 0,
        };
        records[idx] = {
          questionId: q.questionId,
          questionNumber: q.questionNumber,
          status: "pending",
          outcome: timeoutOutcome,
        };
        continue;
      }

      const engineInput: GradingEngineInput = {
        ...q,
        examId: input.examId,
        rubricVersion: q.rubricVersion || input.rubricVersion || "v1.0",
        language: q.language || input.language || "en",
        studentRollNo: input.studentRollNo,
        studentName: input.studentName,
        studentAnswer: ans?.studentAnswer || "",
        selectedOptions: ans?.selectedOptions,
        answerEvidence: ans?.answerEvidence,
      };

      const outcome = await gradeQuestionWithNvidiaLlm(engineInput, {
        ...options,
        deadlineMs: Math.min(perQuestionDeadlineMs, remainingSubmissionMs),
      });

      records[idx] = {
        questionId: q.questionId,
        questionNumber: q.questionNumber,
        status: classifyQuestionOutcome(outcome),
        outcome,
      };
    }
  }

  const workerCount = Math.min(maxConcurrency, queueIndices.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const finalRecords = records.filter((r): r is SubmissionQuestionRecord => r !== null);

  let totalMaxMilli = 0;
  let gradedMaxMilli = 0;
  let awardedMilli = 0;

  const counts = {
    total: finalRecords.length,
    validated: 0,
    disputed: 0,
    unresolved: 0,
    failedRetryable: 0,
    failedPermanent: 0,
    pending: 0,
  };

  const modelsUsed = new Set<string>();
  const reviewReasons = new Set<string>();
  let totalApiCalls = 0;
  let totalRepairAttempts = 0;
  let totalVerificationAttempts = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;

  for (let i = 0; i < finalRecords.length; i++) {
    const rec = finalRecords[i];
    const qDef = input.questions[i];
    totalMaxMilli += toMilliMarks(qDef.maxMarks);

    if (rec.status === "validated") counts.validated += 1;
    else if (rec.status === "disputed") counts.disputed += 1;
    else if (rec.status === "unresolved") counts.unresolved += 1;
    else if (rec.status === "failed_retryable") counts.failedRetryable += 1;
    else if (rec.status === "failed_permanent") counts.failedPermanent += 1;
    else counts.pending += 1;

    const tel = rec.outcome.telemetry;
    if (tel) {
      totalApiCalls += tel.apiCallCount;
      totalRepairAttempts += tel.repairAttempts;
      totalVerificationAttempts += tel.verificationAttempts;
      totalPromptTokens += tel.promptTokens;
      totalCompletionTokens += tel.completionTokens;
      totalTokens += tel.totalTokens;
    }

    if (rec.outcome.ok) {
      modelsUsed.add(rec.outcome.result.modelId);
      if (rec.outcome.result.verificationSummary?.verifierModelId) {
        modelsUsed.add(rec.outcome.result.verificationSummary.verifierModelId);
      }
      // Only include valid provisional/disputed results in computed totals (never unresolved/failed)
      if (rec.status === "validated" || rec.status === "disputed") {
        gradedMaxMilli += toMilliMarks(rec.outcome.result.maxMarks);
        awardedMilli += toMilliMarks(rec.outcome.result.awardedMarks);
      }
      if (rec.outcome.result.needsHumanReview) {
        for (const r of rec.outcome.result.reviewReasons) {
          reviewReasons.add(`Q${rec.questionNumber}:${r}`);
        }
      }
    } else {
      if (rec.outcome.modelId) modelsUsed.add(rec.outcome.modelId);
      reviewReasons.add(`Q${rec.questionNumber}:${rec.outcome.errorCode}`);
    }
  }

  const isComplete =
    counts.failedRetryable === 0 &&
    counts.failedPermanent === 0 &&
    counts.unresolved === 0 &&
    counts.pending === 0;

  if (!isComplete) {
    reviewReasons.add("incomplete_submission_grading");
  }

  const deductedMilli = Math.max(0, gradedMaxMilli - awardedMilli);

  return {
    examId: input.examId,
    rubricVersion: input.rubricVersion || "v1.0",
    promptVersion: GRADING_PROMPT_VERSION,
    isComplete,
    totalMaxMarks: fromMilliMarks(totalMaxMilli),
    gradedMaxMarks: fromMilliMarks(gradedMaxMilli),
    awardedMarks: fromMilliMarks(awardedMilli),
    deductedMarks: fromMilliMarks(deductedMilli),
    needsHumanReview: !isComplete || counts.disputed > 0 || reviewReasons.size > 0,
    reviewReasons: Array.from(reviewReasons),
    counts,
    questionRecords: finalRecords,
    modelsUsed: Array.from(modelsUsed),
    telemetry: {
      totalLatencyMs: Date.now() - t0,
      totalApiCalls,
      totalRepairAttempts,
      totalVerificationAttempts,
      totalPromptTokens,
      totalCompletionTokens,
      totalTokens,
    },
    gradedAt: new Date().toISOString(),
  };
}
