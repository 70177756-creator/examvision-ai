/**
 * ExamVision AI — Phase 3C Independent AI Verification, Disagreement Resolution & Bounded Repair
 *
 * Guarantees:
 * - Independent blind evaluation: the verifier NEVER sees the primary model's score or rationale.
 * - Cross-family default verifier (`qwen/qwen4-35b-a3b`, configurable via `NVIDIA_GRADING_ESCALATION_MODEL`).
 * - Supports `off`, `balanced` (risk-triggered + deterministic audit sample), and `strict` modes.
 * - Never blindly averages, never picks max/min, never automatically trusts the larger model.
 * - Disagreements not resolved by objective rubric/evidence rules route to human review with BOTH
 *   evaluations preserved (`disputed_provisional`).
 * - Bounded structural repair (max 1 attempt by default, zero recursion) re-validated end-to-end.
 */

import type {
  DisputedCriterionRecord,
  GradingEngineInput,
  StudentAnswerSegment,
  StructuredCriterionResult,
  StructuredDeduction,
  StructuredGradingOutput,
  StructuredMistake,
  VerificationMode,
  VerificationSummary,
} from "../types/exam";
import type { NvidiaClient, NvidiaTokenUsage } from "./nvidiaClient";
import {
  fromMilliMarks,
  type RawLlmGradingResponsePayload,
  toMilliMarks,
  validateGradingOutputComprehensive,
} from "./gradingValidator";

export const DEFAULT_ESCALATION_GRADING_MODEL = "qwen/qwen4-35b-a3b";
export const DEFAULT_VERIFICATION_MODE: VerificationMode = "balanced";
export const DEFAULT_MAX_REPAIR_ATTEMPTS = 1;
export const DEFAULT_MAX_VERIFICATION_ATTEMPTS = 1;
export const DEFAULT_AUDIT_SAMPLE_RATE = 0.15;

export interface Phase3CEnvConfig {
  escalationModel: string;
  verificationMode: VerificationMode;
  maxRepairAttempts: number;
  maxVerificationAttempts: number;
  totalDeadlineMs: number;
  maxConcurrency: number;
}

function cleanEnv(val: string | undefined): string {
  return (val || "").trim().replace(/^["']|["']$/g, "");
}

function parseIntClamped(raw: string | undefined, fallback: number, min: number, max: number): number {
  const clean = cleanEnv(raw);
  if (!clean) return fallback;
  const n = Number(clean);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function resolvePhase3CConfig(): Phase3CEnvConfig {
  const rawMode = cleanEnv(process.env.GRADING_VERIFICATION_MODE).toLowerCase();
  const verificationMode: VerificationMode =
    rawMode === "strict" || rawMode === "balanced" || rawMode === "off"
      ? rawMode
      : DEFAULT_VERIFICATION_MODE;

  return {
    escalationModel:
      cleanEnv(process.env.NVIDIA_GRADING_ESCALATION_MODEL) ||
      DEFAULT_ESCALATION_GRADING_MODEL,
    verificationMode,
    maxRepairAttempts: parseIntClamped(
      process.env.GRADING_MAX_REPAIR_ATTEMPTS,
      DEFAULT_MAX_REPAIR_ATTEMPTS,
      0,
      2
    ),
    maxVerificationAttempts: parseIntClamped(
      process.env.GRADING_MAX_VERIFICATION_ATTEMPTS,
      DEFAULT_MAX_VERIFICATION_ATTEMPTS,
      0,
      2
    ),
    totalDeadlineMs: parseIntClamped(
      process.env.GRADING_TOTAL_DEADLINE_MS,
      40_000,
      1_000,
      180_000
    ),
    maxConcurrency: parseIntClamped(process.env.GRADING_MAX_CONCURRENCY, 3, 1, 6),
  };
}

function deterministicHashFraction(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

export function decideVerificationTrigger(params: {
  mode: VerificationMode;
  isDeterministicObjective: boolean;
  primaryResult: StructuredGradingOutput;
  evidenceIssuesCount: number;
  ambiguityFlags: string[];
  mathArithmeticErrors: string[];
  missingRequiredUnits: string[];
  auditSampleRate?: number;
}): { shouldVerify: boolean; triggerReasons: string[]; auditSampleTriggered: boolean } {
  const {
    mode,
    isDeterministicObjective,
    primaryResult,
    evidenceIssuesCount,
    ambiguityFlags,
    mathArithmeticErrors,
    missingRequiredUnits,
    auditSampleRate = DEFAULT_AUDIT_SAMPLE_RATE,
  } = params;

  if (mode === "off" || isDeterministicObjective) {
    return { shouldVerify: false, triggerReasons: [], auditSampleTriggered: false };
  }

  if (mode === "strict") {
    return {
      shouldVerify: true,
      triggerReasons: ["strict_verification_mode"],
      auditSampleTriggered: false,
    };
  }

  // Balanced mode: verify on objective risk signals + deterministic audit sample
  const reasons: string[] = [];
  if (evidenceIssuesCount > 0) reasons.push("evidence_grounding_issue");
  if (ambiguityFlags.length > 0) reasons.push("ambiguous_partial_credit_rubric");
  if (primaryResult.needsHumanReview) reasons.push("flagged_for_human_review");

  const hasComplexPartial = primaryResult.criteriaResults.some(
    (c) => c.status === "partially_satisfied" && c.maxMarks >= 2
  );
  if (hasComplexPartial) reasons.push("complex_partial_credit_allocation");

  if (mathArithmeticErrors.length > 0 && primaryResult.awardedMarks >= primaryResult.maxMarks) {
    reasons.push("deterministic_math_error_detected_with_full_marks");
  }
  if (missingRequiredUnits.length > 0 && primaryResult.awardedMarks >= primaryResult.maxMarks) {
    reasons.push("missing_required_unit_with_full_marks");
  }

  if (reasons.length > 0) {
    return { shouldVerify: true, triggerReasons: reasons, auditSampleTriggered: false };
  }

  // Configurable deterministic audit sample for apparently clean subjective grades
  const frac = deterministicHashFraction(
    `${primaryResult.questionId}::${primaryResult.studentAnswer.slice(0, 120)}`
  );
  if (auditSampleRate > 0 && frac < auditSampleRate) {
    return {
      shouldVerify: true,
      triggerReasons: ["balanced_audit_sample"],
      auditSampleTriggered: true,
    };
  }

  return { shouldVerify: false, triggerReasons: [], auditSampleTriggered: false };
}

/**
 * Builds a bounded, single-pass structural repair prompt containing ONLY the authorized rubric,
 * student segments, and exact structural validation violations. Never used to force academic agreement.
 */
export function buildStructuralRepairPrompt(params: {
  originalUserPrompt: string;
  previousRawResponse: string;
  violations: string[];
}): string {
  return [
    params.originalUserPrompt,
    "",
    "<STRUCTURAL_REPAIR_NOTICE>",
    "Your previous JSON output failed automated structural validation for these exact reasons:",
    ...params.violations.map((v, i) => `${i + 1}. ${v}`),
    "",
    "Fix ONLY the structural/accounting issues listed above while strictly obeying the approved rubric.",
    "Ensure every criterion where awardedMarks < maxMarks has matching entries in `deductions` whose sum equals maxMarks - awardedMarks exactly.",
    "Return ONLY complete, strictly valid JSON.",
    "</STRUCTURAL_REPAIR_NOTICE>",
    "",
    "<PREVIOUS_INVALID_OUTPUT>",
    params.previousRawResponse.slice(0, 2400),
    "</PREVIOUS_INVALID_OUTPUT>",
  ].join("\n");
}

export interface VerifierCallResult {
  ok: boolean;
  result?: StructuredGradingOutput;
  evidenceIssues?: { criterionId: string; status: string; note: string }[];
  latencyMs: number;
  usage?: NvidiaTokenUsage;
  errorMessage?: string;
}

/**
 * Runs an independent blind verification call using the configured escalation model.
 * The verifier receives the exact same rubric & segmented student answer — NEVER the primary score.
 */
export async function runIndependentVerification(params: {
  client: NvidiaClient;
  verifierModel: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  deadlineAtMs: number;
  input: GradingEngineInput;
  segments: StudentAnswerSegment[];
  promptVersion: string;
  extraReviewReasons: string[];
  ambiguousPartialCreditCriterionIds: string[];
  extractJson: (raw: string) => { parsed?: RawLlmGradingResponsePayload; errorMessage?: string };
}): Promise<VerifierCallResult> {
  const t0 = Date.now();
  const remaining = params.deadlineAtMs - Date.now();
  if (remaining <= 250) {
    return {
      ok: false,
      latencyMs: Date.now() - t0,
      errorMessage: "Insufficient deadline budget remaining for independent verification.",
    };
  }

  try {
    const res = await params.client.inferText({
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      model: params.verifierModel,
      temperature: 0.0,
      maxTokens: params.maxTokens,
      disableThinking: true,
      timeoutMs: Math.min(remaining, 35_000),
      maxRetries: 0,
      deadlineAtMs: params.deadlineAtMs,
    });

    const extracted = params.extractJson(res.text);
    if (!extracted.parsed) {
      return {
        ok: false,
        latencyMs: Date.now() - t0,
        usage: res.usage,
        errorMessage: extracted.errorMessage || "Verifier returned invalid JSON.",
      };
    }

    const validated = validateGradingOutputComprehensive({
      rawPayload: extracted.parsed,
      input: params.input,
      segments: params.segments,
      modelId: res.model,
      promptVersion: params.promptVersion,
      extraReviewReasons: params.extraReviewReasons,
      ambiguousPartialCreditCriterionIds: params.ambiguousPartialCreditCriterionIds,
      isDeterministicObjective: false,
    });

    if (!validated.ok || !validated.result) {
      return {
        ok: false,
        latencyMs: Date.now() - t0,
        usage: res.usage,
        errorMessage: `Verifier structural violation: ${validated.structuralViolations.join(" | ")}`,
      };
    }

    return {
      ok: true,
      result: validated.result,
      evidenceIssues: validated.evidenceIssues,
      latencyMs: Date.now() - t0,
      usage: res.usage,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - t0,
      errorMessage: err instanceof Error ? err.message : "Verifier call failed.",
    };
  }
}

function isEvidenceBlocked(crit: StructuredCriterionResult): boolean {
  return (
    crit.evidenceValidationStatus === "copied_from_reference" ||
    crit.evidenceValidationStatus === "unverified_fabricated" ||
    (crit.awardedMarks > 0 && crit.evidenceValidationStatus === "missing_required")
  );
}

/**
 * Resolves criterion-level disagreements between Primary and Independent Verifier.
 * - Never blindly averages, never blindly picks max/min, never automatically trusts the larger model.
 * - Resolves deterministically ONLY when one evaluation has fabricated/reference-copied/missing
 *   evidence while the other has grounded evidence (or 0-mark missing status).
 * - Otherwise preserves both evaluations and marks `disputed_provisional` + `needsHumanReview: true`.
 */
export function resolvePrimaryAndVerifier(params: {
  primary: StructuredGradingOutput;
  verifier: StructuredGradingOutput;
  mode: VerificationMode;
  triggerReasons: string[];
  auditSampleTriggered: boolean;
}): StructuredGradingOutput {
  const { primary, verifier, mode, triggerReasons, auditSampleTriggered } = params;

  const verifierById = new Map(verifier.criteriaResults.map((c) => [c.criterionId, c]));
  const disputedCriteria: DisputedCriterionRecord[] = [];
  const mergedCriteria: StructuredCriterionResult[] = [];
  const mergedDeductions: StructuredDeduction[] = [];
  const mergedMistakes: StructuredMistake[] = [...primary.mistakes];

  let anyUnresolvedDisagreement = false;

  for (const pCrit of primary.criteriaResults) {
    const vCrit = verifierById.get(pCrit.criterionId);
    if (!vCrit) {
      mergedCriteria.push(pCrit);
      continue;
    }

    const pMilli = toMilliMarks(pCrit.awardedMarks);
    const vMilli = toMilliMarks(vCrit.awardedMarks);
    const pBlocked = isEvidenceBlocked(pCrit);
    const vBlocked = isEvidenceBlocked(vCrit);

    if (pMilli === vMilli && !pBlocked && !vBlocked) {
      mergedCriteria.push(pCrit);
      mergedDeductions.push(
        ...primary.deductions.filter((d) => d.criterionId === pCrit.criterionId)
      );
      continue;
    }

    // Disagreement or evidence grounding defect detected
    if (pBlocked && !vBlocked) {
      // Deterministic rubric rule: reject unsupported/fabricated primary evidence in favor of grounded verifier
      mergedCriteria.push(vCrit);
      mergedDeductions.push(
        ...verifier.deductions.filter((d) => d.criterionId === vCrit.criterionId)
      );
      for (const vm of verifier.mistakes) {
        if (vm.relatedCriterionIds.includes(vCrit.criterionId)) {
          mergedMistakes.push(vm);
        }
      }
      disputedCriteria.push({
        criterionId: pCrit.criterionId,
        primaryMarks: pCrit.awardedMarks,
        verifierMarks: vCrit.awardedMarks,
        primaryStatus: pCrit.status,
        verifierStatus: vCrit.status,
        primaryEvidence: pCrit.studentEvidence,
        verifierEvidence: vCrit.studentEvidence,
        resolution: "resolved_by_rubric_rule",
        resolutionReason: `Primary evidence failed grounding (${pCrit.evidenceValidationStatus}); adopted grounded independent verification.`,
      });
    } else if (vBlocked && !pBlocked) {
      // Deterministic rubric rule: reject unsupported verifier evidence in favor of grounded primary
      mergedCriteria.push(pCrit);
      mergedDeductions.push(
        ...primary.deductions.filter((d) => d.criterionId === pCrit.criterionId)
      );
      disputedCriteria.push({
        criterionId: pCrit.criterionId,
        primaryMarks: pCrit.awardedMarks,
        verifierMarks: vCrit.awardedMarks,
        primaryStatus: pCrit.status,
        verifierStatus: vCrit.status,
        primaryEvidence: pCrit.studentEvidence,
        verifierEvidence: vCrit.studentEvidence,
        resolution: "resolved_by_rubric_rule",
        resolutionReason: `Verifier evidence failed grounding (${vCrit.evidenceValidationStatus}); retained grounded primary evaluation.`,
      });
    } else {
      // Genuine unresolved disagreement (do NOT blindly average or pick higher/lower!)
      anyUnresolvedDisagreement = true;
      mergedCriteria.push(pCrit);
      mergedDeductions.push(
        ...primary.deductions.filter((d) => d.criterionId === pCrit.criterionId)
      );
      disputedCriteria.push({
        criterionId: pCrit.criterionId,
        primaryMarks: pCrit.awardedMarks,
        verifierMarks: vCrit.awardedMarks,
        primaryStatus: pCrit.status,
        verifierStatus: vCrit.status,
        primaryEvidence: pCrit.studentEvidence,
        verifierEvidence: vCrit.studentEvidence,
        resolution: "unresolved_human_review",
        resolutionReason: `Primary (${pCrit.awardedMarks}/${pCrit.maxMarks}) and independent verifier (${vCrit.awardedMarks}/${vCrit.maxMarks}) disagreed with no deterministic rubric override; teacher review required.`,
      });
    }
  }

  // Recompute authoritative totals from merged criteria using integer milli-marks
  const maxMilli = toMilliMarks(primary.maxMarks);
  const awardedMilli = mergedCriteria.reduce((acc, c) => acc + toMilliMarks(c.awardedMarks), 0);
  const deductedMilli = maxMilli - awardedMilli;

  // Rebuild review reasons cleanly: remove primary evidence_grounding flags that were deterministically resolved
  const resolvedIds = new Set(
    disputedCriteria
      .filter((d) => d.resolution === "resolved_by_rubric_rule")
      .map((d) => d.criterionId)
  );
  const reviewReasons = new Set<string>(
    primary.reviewReasons.filter((r) => {
      if (!r.startsWith("evidence_grounding:")) return true;
      const cid = r.split(":")[1];
      return !resolvedIds.has(cid);
    })
  );

  if (anyUnresolvedDisagreement) {
    const unresolvedIds = disputedCriteria
      .filter((d) => d.resolution === "unresolved_human_review")
      .map((d) => d.criterionId);
    reviewReasons.add(`unresolved_model_disagreement:${unresolvedIds.join(",")}`);
  }

  const verificationSummary: VerificationSummary = {
    mode,
    performed: true,
    verifierModelId: verifier.modelId,
    agreed: disputedCriteria.length === 0,
    disputedCriteria,
    primaryAwardedMarks: primary.awardedMarks,
    verifierAwardedMarks: verifier.awardedMarks,
    verifierResult: verifier,
    auditSampleTriggered,
    triggerReasons,
  };

  return {
    ...primary,
    awardedMarks: fromMilliMarks(awardedMilli),
    deductedMarks: fromMilliMarks(deductedMilli),
    criteriaResults: mergedCriteria,
    deductions: mergedDeductions,
    mistakes: mergedMistakes,
    needsHumanReview: anyUnresolvedDisagreement || reviewReasons.size > 0,
    reviewReasons: Array.from(reviewReasons),
    gradingState: anyUnresolvedDisagreement
      ? "disputed_provisional"
      : "validated_provisional",
    verificationSummary,
  };
}
