/**
 * ExamVision AI — Phase 3C Comprehensive Grading Validator
 *
 * Single source of truth for rubric, policy, arithmetic (integer milli-mark scaled),
 * criterion status, deduction accounting, mistake-to-criterion, and evidence-grounding validation.
 * Reused by BOTH deterministic objective grading and NVIDIA NIM LLM grading.
 */

import type {
  CriterionStatus,
  EvidenceType,
  GradingEngineInput,
  MistakeType,
  RubricCriterion,
  StudentAnswerSegment,
  StructuredCriterionResult,
  StructuredDeduction,
  StructuredGradingOutput,
  StructuredMistake,
} from "../types/exam";
import {
  VALID_EVIDENCE_TYPES,
  validateCriterionEvidence,
} from "./evidenceGrounding";

export const MARK_SCALE = 1000;
export const DEFAULT_MARKING_INCREMENT = 0.5;

const VALID_CRITERION_STATUSES = new Set<CriterionStatus>([
  "satisfied",
  "partially_satisfied",
  "missing",
  "incorrect",
  "uncertain",
]);

const VALID_MISTAKE_TYPES = new Set<MistakeType>([
  "conceptual_error",
  "calculation_error",
  "incorrect_formula",
  "missing_step",
  "missing_concept",
  "missing_unit",
  "incorrect_answer",
  "logical_error",
  "ambiguous_answer",
  "unreadable_content",
]);

/** Decimal-safe integer scaling (`1.25 -> 1250`) to eliminate IEEE-754 floating-point drift. */
export function toMilliMarks(value: number): number {
  return Math.round(value * MARK_SCALE);
}

export function fromMilliMarks(milli: number): number {
  return milli / MARK_SCALE;
}

export function isMultipleOfIncrementMilli(valueMilli: number, incrementMilli: number): boolean {
  if (!Number.isFinite(valueMilli) || !Number.isFinite(incrementMilli) || incrementMilli <= 0) {
    return false;
  }
  return Math.abs(valueMilli % incrementMilli) === 0;
}

function normalizeReasonKey(reason: string): string {
  return (reason || "").trim().toLowerCase().replace(/\s+/g, " ");
}

export interface RawLlmCriterionPayload {
  criterionId?: unknown;
  awardedMarks?: unknown;
  status?: unknown;
  studentEvidence?: unknown;
  segmentId?: unknown;
  pageReference?: unknown;
  evidenceType?: unknown;
  explanation?: unknown;
}

export interface RawLlmDeductionPayload {
  criterionId?: unknown;
  marksDeducted?: unknown;
  reason?: unknown;
  studentEvidence?: unknown;
  expectedAnswerOrStep?: unknown;
  correction?: unknown;
}

export interface RawLlmMistakePayload {
  mistakeType?: unknown;
  description?: unknown;
  evidence?: unknown;
  correction?: unknown;
  relatedCriterionIds?: unknown;
}

export interface RawLlmGradingResponsePayload {
  criteriaResults?: unknown;
  strengths?: unknown;
  mistakes?: unknown;
  deductions?: unknown;
  feedback?: unknown;
  needsHumanReview?: unknown;
  reviewReasons?: unknown;
  totalAwardedMarks?: unknown;
}

export interface InputRubricValidationResult {
  valid: boolean;
  failureCode?: "RUBRIC_INVALID" | "UNSUPPORTED_POLICY";
  errorMessage?: string;
  warningReviewReasons: string[];
  ambiguousPartialCreditCriterionIds: string[];
}

/**
 * Validates the teacher's rubric and grading policies BEFORE any grading call.
 * - Rejects empty/duplicate/non-positive criteria or mismatched total weights (`RUBRIC_INVALID`).
 * - Rejects unsupported negative-marking configurations (`UNSUPPORTED_POLICY`) because
 *   current data contracts enforce non-negative `awardedMarks` (no silent inconsistency).
 * - Flags multi-mark criteria that lack explicit partial-credit guidance.
 */
export function validateInputRubricAndPolicy(
  input: GradingEngineInput
): InputRubricValidationResult {
  const warnings: string[] = [];
  const ambiguousPartialIds: string[] = [];

  if (!Number.isFinite(input.maxMarks) || input.maxMarks <= 0) {
    return {
      valid: false,
      failureCode: "RUBRIC_INVALID",
      errorMessage: `Invalid maxMarks (${input.maxMarks}). Question maximum marks must be a positive finite number.`,
      warningReviewReasons: [],
      ambiguousPartialCreditCriterionIds: [],
    };
  }

  // Consistently resolve negative-marking policy: reject unsupported negative marking instead of silently clamping
  const negPenalty = input.gradingRules?.negativeMarkingDeduction;
  if (typeof negPenalty === "number" && negPenalty !== 0) {
    return {
      valid: false,
      failureCode: "UNSUPPORTED_POLICY",
      errorMessage:
        `Negative marking (negativeMarkingDeduction=${negPenalty}) is not yet supported by non-negative score contracts. ` +
        "Set negativeMarkingDeduction to 0 or omit it until negative total scores are enabled.",
      warningReviewReasons: [],
      ambiguousPartialCreditCriterionIds: [],
    };
  }

  const increment = input.gradingRules?.markingIncrement ?? DEFAULT_MARKING_INCREMENT;
  if (!Number.isFinite(increment) || increment <= 0 || increment > input.maxMarks) {
    return {
      valid: false,
      failureCode: "RUBRIC_INVALID",
      errorMessage: `Invalid markingIncrement (${increment}). Must be > 0 and <= maxMarks.`,
      warningReviewReasons: [],
      ambiguousPartialCreditCriterionIds: [],
    };
  }

  if (!Array.isArray(input.rubricCriteria) || input.rubricCriteria.length === 0) {
    return {
      valid: false,
      failureCode: "RUBRIC_INVALID",
      errorMessage:
        "Approved marking rubric is missing (rubricCriteria is empty). Grading cannot proceed without teacher-approved criteria.",
      warningReviewReasons: [],
      ambiguousPartialCreditCriterionIds: [],
    };
  }

  const seenIds = new Set<string>();
  let weightSumMilli = 0;

  for (const crit of input.rubricCriteria) {
    const cid = (crit.id || "").trim();
    if (!cid) {
      return {
        valid: false,
        failureCode: "RUBRIC_INVALID",
        errorMessage: "A rubric criterion is missing its criterion ID.",
        warningReviewReasons: [],
        ambiguousPartialCreditCriterionIds: [],
      };
    }
    if (seenIds.has(cid)) {
      return {
        valid: false,
        failureCode: "RUBRIC_INVALID",
        errorMessage: `Contradictory rubric: duplicate criterion ID '${cid}'.`,
        warningReviewReasons: [],
        ambiguousPartialCreditCriterionIds: [],
      };
    }
    seenIds.add(cid);

    if (!Number.isFinite(crit.weight) || crit.weight <= 0) {
      return {
        valid: false,
        failureCode: "RUBRIC_INVALID",
        errorMessage: `Contradictory rubric: criterion '${cid}' has non-positive weight (${crit.weight}).`,
        warningReviewReasons: [],
        ambiguousPartialCreditCriterionIds: [],
      };
    }

    const wMilli = toMilliMarks(crit.weight);
    weightSumMilli += wMilli;

    if (Array.isArray(crit.allowedScoreLevels) && crit.allowedScoreLevels.length > 0) {
      for (const lvl of crit.allowedScoreLevels) {
        if (!Number.isFinite(lvl) || lvl < 0 || toMilliMarks(lvl) > wMilli) {
          return {
            valid: false,
            failureCode: "RUBRIC_INVALID",
            errorMessage: `Criterion '${cid}' has out-of-range allowedScoreLevel (${lvl}) for max weight ${crit.weight}.`,
            warningReviewReasons: [],
            ambiguousPartialCreditCriterionIds: [],
          };
        }
      }
    }

    // Track subjective multi-mark criteria without explicit partial-credit allocation rules
    const hasExplicitPartialRules =
      (Array.isArray(crit.partialCreditConditions) && crit.partialCreditConditions.length > 0) ||
      (Array.isArray(crit.allowedScoreLevels) && crit.allowedScoreLevels.length > 0) ||
      (Array.isArray(crit.permittedDeductions) && crit.permittedDeductions.length > 0);

    if (
      input.questionType !== "MCQ" &&
      crit.weight >= 2 &&
      !hasExplicitPartialRules
    ) {
      ambiguousPartialIds.push(cid);
    }
  }

  const maxMarksMilli = toMilliMarks(input.maxMarks);
  if (Math.abs(weightSumMilli - maxMarksMilli) > 10) {
    return {
      valid: false,
      failureCode: "RUBRIC_INVALID",
      errorMessage: `Contradictory rubric: sum of criterion weights (${fromMilliMarks(
        weightSumMilli
      )}) does not equal question maxMarks (${input.maxMarks}).`,
      warningReviewReasons: [],
      ambiguousPartialCreditCriterionIds: [],
    };
  }

  const hasOfficialRef =
    Boolean((input.referenceAnswer || "").trim()) ||
    (input.questionType === "MCQ" &&
      Array.isArray(input.correctOptions) &&
      input.correctOptions.length > 0);

  if (!hasOfficialRef) {
    warnings.push("incomplete_official_solution");
  }

  return {
    valid: true,
    warningReviewReasons: warnings,
    ambiguousPartialCreditCriterionIds: ambiguousPartialIds,
  };
}

export interface ComprehensiveValidationResult {
  ok: boolean;
  result?: StructuredGradingOutput;
  structuralViolations: string[];
  evidenceIssues: {
    criterionId: string;
    status: string;
    note: string;
  }[];
  ambiguityFlags: string[];
}

/**
 * Comprehensive backend validation for BOTH LLM grading outputs and deterministic objective outputs.
 * - Uses integer milli-mark arithmetic (`* 1000`) to avoid floating-point errors.
 * - Rejects invalid status-to-mark combinations, unknown/duplicate/omitted criteria, invalid increments,
 *   unaccounted deductions, duplicate penalty reasons, and fabricated/reference-copied evidence.
 */
export function validateGradingOutputComprehensive(params: {
  rawPayload: RawLlmGradingResponsePayload;
  input: GradingEngineInput;
  segments: StudentAnswerSegment[];
  modelId: string;
  promptVersion: string;
  extraReviewReasons: string[];
  ambiguousPartialCreditCriterionIds?: string[];
  isDeterministicObjective?: boolean;
}): ComprehensiveValidationResult {
  const {
    rawPayload,
    input,
    segments,
    modelId,
    promptVersion,
    extraReviewReasons,
    ambiguousPartialCreditCriterionIds = [],
    isDeterministicObjective = false,
  } = params;

  const structuralViolations: string[] = [];
  const evidenceIssues: { criterionId: string; status: string; note: string }[] = [];
  const ambiguityFlags: string[] = [];

  const increment = input.gradingRules?.markingIncrement ?? DEFAULT_MARKING_INCREMENT;
  const incrementMilli = toMilliMarks(increment);
  const rubricById = new Map<string, RubricCriterion>(
    input.rubricCriteria.map((c) => [c.id, c])
  );

  if (!Array.isArray(rawPayload.criteriaResults)) {
    return {
      ok: false,
      structuralViolations: ["Missing or non-array `criteriaResults` in grading output."],
      evidenceIssues: [],
      ambiguityFlags: [],
    };
  }

  const seenCriterionIds = new Set<string>();
  const assembledCriteria: StructuredCriterionResult[] = [];

  for (const rawCrit of rawPayload.criteriaResults as RawLlmCriterionPayload[]) {
    const cid = String(rawCrit?.criterionId || "").trim();
    const rubricItem = rubricById.get(cid);
    if (!rubricItem) {
      structuralViolations.push(`Unknown criterionId: '${cid}'.`);
      continue;
    }
    if (seenCriterionIds.has(cid)) {
      structuralViolations.push(`Duplicate criterionId: '${cid}'.`);
      continue;
    }
    seenCriterionIds.add(cid);

    const awardedNum = Number(rawCrit?.awardedMarks);
    if (!Number.isFinite(awardedNum)) {
      structuralViolations.push(`Criterion '${cid}' has non-finite awardedMarks.`);
      continue;
    }
    const maxMilli = toMilliMarks(rubricItem.weight);
    const awardedMilli = toMilliMarks(awardedNum);

    if (awardedMilli < 0) {
      structuralViolations.push(`Criterion '${cid}' has negative awardedMarks (${awardedNum}).`);
      continue;
    }
    if (awardedMilli > maxMilli) {
      structuralViolations.push(
        `Criterion '${cid}' awardedMarks (${awardedNum}) exceeds maxMarks (${rubricItem.weight}).`
      );
      continue;
    }
    if (!isMultipleOfIncrementMilli(awardedMilli, incrementMilli)) {
      structuralViolations.push(
        `Criterion '${cid}' awardedMarks (${awardedNum}) violates markingIncrement (${increment}).`
      );
      continue;
    }

    // Check explicit allowedScoreLevels if configured on this criterion
    if (Array.isArray(rubricItem.allowedScoreLevels) && rubricItem.allowedScoreLevels.length > 0) {
      const allowedMillis = new Set(rubricItem.allowedScoreLevels.map(toMilliMarks));
      if (!allowedMillis.has(awardedMilli)) {
        structuralViolations.push(
          `Criterion '${cid}' awardedMarks (${awardedNum}) is not in allowedScoreLevels [${rubricItem.allowedScoreLevels.join(", ")}].`
        );
        continue;
      }
    }

    // Strict criterion status validation (reject invalid statuses or contradictory status-vs-marks!)
    const rawStatusStr = String(rawCrit?.status || "").trim();
    if (!VALID_CRITERION_STATUSES.has(rawStatusStr as CriterionStatus)) {
      structuralViolations.push(
        `Criterion '${cid}' has invalid status '${rawStatusStr}'.`
      );
      continue;
    }
    const status = rawStatusStr as CriterionStatus;

    if (status === "satisfied" && awardedMilli < maxMilli) {
      structuralViolations.push(
        `Criterion '${cid}' has status 'satisfied' but awardedMarks (${awardedNum}) < maxMarks (${rubricItem.weight}).`
      );
      continue;
    }
    if (status === "missing" && awardedMilli > 0) {
      structuralViolations.push(
        `Criterion '${cid}' has status 'missing' but awardedMarks (${awardedNum}) > 0.`
      );
      continue;
    }
    if (status === "incorrect" && awardedMilli === maxMilli) {
      structuralViolations.push(
        `Criterion '${cid}' has status 'incorrect' but awarded full maxMarks (${rubricItem.weight}).`
      );
      continue;
    }
    if (status === "partially_satisfied" && (awardedMilli <= 0 || awardedMilli >= maxMilli)) {
      structuralViolations.push(
        `Criterion '${cid}' has status 'partially_satisfied' but awardedMarks (${awardedNum}) is not strictly between 0 and ${rubricItem.weight}.`
      );
      continue;
    }

    const deductedMilli = maxMilli - awardedMilli;
    const rawEvidence = String(rawCrit?.studentEvidence ?? "").trim();
    const rawSegId = rawCrit?.segmentId ? String(rawCrit.segmentId).trim() : undefined;
    const rawEvType = String(rawCrit?.evidenceType ?? "").trim() as EvidenceType;
    const evidenceType: EvidenceType | undefined = VALID_EVIDENCE_TYPES.has(rawEvType)
      ? rawEvType
      : undefined;

    // Never allow invented page references when no page numbers were provided
    const knownPages = new Set(input.answerEvidence?.pageNumbers || []);
    const rawPageNum =
      rawCrit?.pageReference !== undefined && rawCrit?.pageReference !== null
        ? Number(rawCrit.pageReference)
        : null;
    const verifiedPageRef =
      rawPageNum !== null && Number.isInteger(rawPageNum) && knownPages.has(rawPageNum)
        ? rawPageNum
        : knownPages.size === 1
        ? Array.from(knownPages)[0]
        : null;

    // Evidence Grounding Check
    const evCheck = validateCriterionEvidence({
      criterionId: cid,
      questionType: input.questionType,
      awardedMarks: fromMilliMarks(awardedMilli),
      status,
      quotedEvidence: rawEvidence,
      segmentId: rawSegId,
      evidenceType,
      studentAnswer: input.studentAnswer,
      segments,
      referenceAnswer: input.referenceAnswer,
      criterionDescription: rubricItem.description,
      isDeterministicObjective,
    });

    if (evCheck.blockingIssue) {
      evidenceIssues.push({
        criterionId: cid,
        status: evCheck.validationStatus,
        note: evCheck.note,
      });
    }

    // Flag ambiguous partial-credit allocation when partial marks are awarded on an under-specified multi-mark criterion
    if (
      awardedMilli > 0 &&
      awardedMilli < maxMilli &&
      ambiguousPartialCreditCriterionIds.includes(cid)
    ) {
      ambiguityFlags.push(`ambiguous_partial_credit_rubric:${cid}`);
    }

    assembledCriteria.push({
      criterionId: cid,
      criterionDescription: rubricItem.description,
      maxMarks: fromMilliMarks(maxMilli),
      awardedMarks: fromMilliMarks(awardedMilli),
      deductedMarks: fromMilliMarks(deductedMilli),
      status,
      studentEvidence: rawEvidence,
      explanation: String(rawCrit?.explanation ?? "").trim(),
      segmentId: evCheck.matchedSegmentId || rawSegId,
      pageReference: verifiedPageRef,
      evidenceType,
      evidenceValidationStatus: evCheck.validationStatus,
      evidenceValidationNote: evCheck.note,
    });
  }

  for (const approved of input.rubricCriteria) {
    if (!seenCriterionIds.has(approved.id)) {
      structuralViolations.push(`Omitted approved criterionId: '${approved.id}'.`);
    }
  }

  if (structuralViolations.length > 0) {
    return { ok: false, structuralViolations, evidenceIssues, ambiguityFlags };
  }

  // Restore original rubric ordering
  const orderMap = new Map(input.rubricCriteria.map((c, idx) => [c.id, idx]));
  assembledCriteria.sort(
    (a, b) => (orderMap.get(a.criterionId) ?? 0) - (orderMap.get(b.criterionId) ?? 0)
  );

  // Integer-scaled authoritative totals
  const maxTotalMilli = toMilliMarks(input.maxMarks);
  const totalAwardedMilli = assembledCriteria.reduce(
    (acc, c) => acc + toMilliMarks(c.awardedMarks),
    0
  );
  const totalDeductedMilli = maxTotalMilli - totalAwardedMilli;

  if (totalAwardedMilli < 0 || totalAwardedMilli > maxTotalMilli) {
    structuralViolations.push(
      `Computed totalAwarded (${fromMilliMarks(totalAwardedMilli)}) is outside [0, ${input.maxMarks}].`
    );
  }

  if (rawPayload.totalAwardedMarks !== undefined && rawPayload.totalAwardedMarks !== null) {
    const llmTotalNum = Number(rawPayload.totalAwardedMarks);
    if (
      Number.isFinite(llmTotalNum) &&
      Math.abs(toMilliMarks(llmTotalNum) - totalAwardedMilli) > 10
    ) {
      structuralViolations.push(
        `LLM totalAwardedMarks (${llmTotalNum}) contradicts sum of criterion marks (${fromMilliMarks(
          totalAwardedMilli
        )}).`
      );
    }
  }

  // Deductions validation (integer milli-marks + no duplicate reason penalties)
  const rawDeductions = Array.isArray(rawPayload.deductions)
    ? (rawPayload.deductions as RawLlmDeductionPayload[])
    : [];
  const assembledDeductions: StructuredDeduction[] = [];
  const dedSumMilliByCrit = new Map<string, number>();
  const seenDedReasonKeys = new Set<string>();

  for (const rawDed of rawDeductions) {
    const cid = String(rawDed?.criterionId || "").trim();
    if (!rubricById.has(cid)) {
      structuralViolations.push(`Deduction references unknown criterionId: '${cid}'.`);
      continue;
    }
    const amtNum = Number(rawDed?.marksDeducted);
    if (!Number.isFinite(amtNum) || toMilliMarks(amtNum) <= 0) {
      structuralViolations.push(
        `Deduction for '${cid}' has non-positive or non-finite marksDeducted (${amtNum}).`
      );
      continue;
    }
    const reason = String(rawDed?.reason || "").trim();
    if (!reason) {
      structuralViolations.push(`Deduction for '${cid}' is missing a reason.`);
      continue;
    }
    const reasonKey = `${cid}::${normalizeReasonKey(reason)}`;
    if (seenDedReasonKeys.has(reasonKey)) {
      structuralViolations.push(
        `Duplicate deduction reason for criterion '${cid}': '${reason}'.`
      );
      continue;
    }
    seenDedReasonKeys.add(reasonKey);

    const amtMilli = toMilliMarks(amtNum);
    dedSumMilliByCrit.set(cid, (dedSumMilliByCrit.get(cid) || 0) + amtMilli);
    assembledDeductions.push({
      criterionId: cid,
      marksDeducted: fromMilliMarks(amtMilli),
      reason,
      studentEvidence: String(rawDed?.studentEvidence ?? "").trim(),
      expectedAnswerOrStep: String(rawDed?.expectedAnswerOrStep ?? "").trim(),
      correction: String(rawDed?.correction ?? "").trim(),
    });
  }

  for (const c of assembledCriteria) {
    const expectedDedMilli = toMilliMarks(c.deductedMarks);
    const actualDedMilli = dedSumMilliByCrit.get(c.criterionId) || 0;
    if (Math.abs(actualDedMilli - expectedDedMilli) > 10) {
      structuralViolations.push(
        `Deductions for criterion '${c.criterionId}' sum to ${fromMilliMarks(
          actualDedMilli
        )}, which does not match deductedMarks (${c.deductedMarks}).`
      );
    }
  }

  // Validate mistake-to-criterion references (reject unknown criterion IDs in mistakes)
  const rawMistakes = Array.isArray(rawPayload.mistakes)
    ? (rawPayload.mistakes as RawLlmMistakePayload[])
    : [];
  const assembledMistakes: StructuredMistake[] = [];
  for (const rm of rawMistakes) {
    const desc = String(rm?.description || "").trim();
    if (!desc) continue;
    const rawType = String(rm?.mistakeType || "").trim() as MistakeType;
    const mistakeType: MistakeType = VALID_MISTAKE_TYPES.has(rawType)
      ? rawType
      : "conceptual_error";
    const relRaw = Array.isArray(rm?.relatedCriterionIds)
      ? (rm.relatedCriterionIds as unknown[]).map((x) => String(x || "").trim()).filter(Boolean)
      : [];
    const unknownRel = relRaw.filter((id) => !rubricById.has(id));
    if (unknownRel.length > 0) {
      structuralViolations.push(
        `Mistake references unknown criterionId(s): ${unknownRel.join(", ")}.`
      );
      continue;
    }
    assembledMistakes.push({
      mistakeType,
      description: desc,
      evidence: String(rm?.evidence ?? "").trim(),
      correction: String(rm?.correction ?? "").trim(),
      relatedCriterionIds: relRaw,
    });
  }

  if (structuralViolations.length > 0) {
    return { ok: false, structuralViolations, evidenceIssues, ambiguityFlags };
  }

  const strengths = Array.isArray(rawPayload.strengths)
    ? (rawPayload.strengths as unknown[]).map((s) => String(s || "").trim()).filter(Boolean)
    : [];

  const reviewReasons = new Set<string>([...extraReviewReasons, ...ambiguityFlags]);
  if (Array.isArray(rawPayload.reviewReasons)) {
    for (const r of rawPayload.reviewReasons as unknown[]) {
      const clean = String(r || "").trim();
      if (clean) reviewReasons.add(clean);
    }
  }
  if (assembledCriteria.some((c) => c.status === "uncertain")) {
    reviewReasons.add("uncertain_criterion_evaluation");
  }
  if (
    assembledMistakes.some(
      (m) => m.mistakeType === "unreadable_content" || m.mistakeType === "ambiguous_answer"
    )
  ) {
    reviewReasons.add("ambiguous_or_unreadable_student_response");
  }
  for (const issue of evidenceIssues) {
    reviewReasons.add(`evidence_grounding:${issue.criterionId}:${issue.status}`);
  }

  const needsHumanReview = Boolean(rawPayload.needsHumanReview) || reviewReasons.size > 0;

  return {
    ok: true,
    structuralViolations: [],
    evidenceIssues,
    ambiguityFlags,
    result: {
      questionId: input.questionId,
      questionNumber: input.questionNumber,
      questionType: input.questionType,
      maxMarks: fromMilliMarks(maxTotalMilli),
      awardedMarks: fromMilliMarks(totalAwardedMilli),
      deductedMarks: fromMilliMarks(totalDeductedMilli),
      studentAnswer: input.studentAnswer,
      referenceAnswer: input.referenceAnswer,
      criteriaResults: assembledCriteria,
      strengths,
      mistakes: assembledMistakes,
      deductions: assembledDeductions,
      feedback:
        String(rawPayload.feedback || "").trim() ||
        `Awarded ${fromMilliMarks(totalAwardedMilli)}/${input.maxMarks} marks based on the approved marking rubric.`,
      needsHumanReview,
      reviewReasons: Array.from(reviewReasons),
      modelId,
      rubricVersion: input.rubricVersion || "v1.0",
      promptVersion,
      gradingTimestamp: new Date().toISOString(),
      gradingState:
        evidenceIssues.length > 0 ? "disputed_provisional" : "validated_provisional",
    },
  };
}
