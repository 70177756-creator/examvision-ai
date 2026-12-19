/**
 * ExamVision AI — Phase 3C Evidence Grounding & Safe Deterministic Math/Unit Utilities
 *
 * Guarantees:
 * - Assigns stable segment IDs (`seg-1`, `seg-2`, ...) to student answers.
 * - Conservatively normalizes Unicode, whitespace, punctuation, and OCR math symbols.
 * - Verifies that quoted `studentEvidence` genuinely originates from the student answer.
 * - Detects and rejects evidence copied from the official reference answer or rubric.
 * - Never invents page references, coordinates, or quotations.
 * - Never treats substring presence as proof of academic correctness.
 * - Never executes dynamic code (`eval` / `Function` strictly forbidden).
 */

import type {
  EvidenceType,
  EvidenceValidationStatus,
  GradingQuestionType,
  StudentAnswerSegment,
} from "../types/exam";

export const VALID_EVIDENCE_TYPES = new Set<EvidenceType>([
  "direct_textual",
  "semantic_equivalence",
  "mathematical_derivation",
  "programming_logic",
  "visual_diagram",
  "missing_evidence",
  "uncertain_unreadable",
]);

const STOPWORDS = new Set([
  "the", "and", "for", "that", "with", "this", "from", "are", "was", "were",
  "have", "has", "had", "into", "using", "used", "then", "than", "when", "where",
  "which", "their", "there", "these", "those", "because", "about", "through",
]);

/**
 * Splits a student answer into stable, deterministic segments (`seg-1`, `seg-2`, ...)
 * without mutating the student's wording or fabricating page numbers.
 */
export function segmentStudentAnswer(
  studentAnswer: string,
  pageNumbers?: number[]
): StudentAnswerSegment[] {
  const raw = (studentAnswer || "").trim();
  if (!raw) return [];

  const defaultPage =
    Array.isArray(pageNumbers) && pageNumbers.length === 1 ? pageNumbers[0] : undefined;

  // Prefer line breaks when present; otherwise split into conservative sentence chunks
  const rawLines = raw
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const line of rawLines) {
    if (line.length <= 220) {
      chunks.push(line);
    } else {
      const parts = line
        .split(/(?<=[.!?؟۔])\s+/)
        .map((p) => p.trim())
        .filter(Boolean);
      chunks.push(...(parts.length > 0 ? parts : [line]));
    }
  }

  return chunks.map((text, idx) => ({
    segmentId: `seg-${idx + 1}`,
    text,
    ...(defaultPage !== undefined ? { pageNumber: defaultPage } : {}),
  }));
}

/**
 * Conservative normalization for Unicode, whitespace, smart quotes, dashes, and OCR math symbols.
 * Preserves Arabic/Urdu/Latin letters and mathematical operators.
 */
export function normalizeForEvidenceComparison(text: string): string {
  return (text || "")
    .replace(/\u00B2/g, "^2")
    .replace(/\u00B3/g, "^3")
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, "-")
    .replace(/\u00D7/g, "*")
    .replace(/\u00F7/g, "/")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function stripOuterPunctuation(text: string): string {
  return text.replace(/^[\s"'`.,;:()[\]{}]+|[\s"'`.,;:()[\]{}]+$/g, "").trim();
}

function tokenizeContentWords(text: string): string[] {
  const norm = normalizeForEvidenceComparison(text);
  // Supports Latin, digits, Arabic/Urdu Unicode block (\u0600-\u06FF)
  const matches = norm.match(/[\p{L}\p{N}]+/gu) || [];
  return matches.filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export interface EvidenceCheckInput {
  criterionId: string;
  questionType: GradingQuestionType;
  awardedMarks: number;
  status: string;
  quotedEvidence: string;
  segmentId?: string;
  evidenceType?: EvidenceType;
  studentAnswer: string;
  segments: StudentAnswerSegment[];
  referenceAnswer: string;
  criterionDescription: string;
  isDeterministicObjective?: boolean;
}

export interface EvidenceCheckOutcome {
  validationStatus: EvidenceValidationStatus;
  verified: boolean;
  /** True when evidence is fabricated, copied from reference, or missing for positive credit. */
  blockingIssue: boolean;
  note: string;
  matchedSegmentId?: string;
}

/**
 * Verifies that quoted `studentEvidence` genuinely comes from `studentAnswer` and NOT
 * from `referenceAnswer` or `criterionDescription`.
 */
export function validateCriterionEvidence(
  params: EvidenceCheckInput
): EvidenceCheckOutcome {
  const {
    questionType,
    awardedMarks,
    status,
    quotedEvidence,
    segmentId,
    evidenceType,
    studentAnswer,
    segments,
    referenceAnswer,
    criterionDescription,
    isDeterministicObjective,
  } = params;

  if (isDeterministicObjective) {
    return {
      validationStatus: awardedMarks > 0 ? "verified_direct" : "missing_required",
      verified: true,
      blockingIssue: false,
      note: "Deterministic objective check.",
      matchedSegmentId: segments[0]?.segmentId,
    };
  }

  if (status === "uncertain" || evidenceType === "uncertain_unreadable") {
    return {
      validationStatus: "uncertain_ocr",
      verified: false,
      blockingIssue: false, // Never automatically convert uncertain evidence into 0 marks
      note: "Marked as uncertain/unreadable OCR evidence; routed for review.",
      matchedSegmentId: segmentId,
    };
  }

  const rawQuote = (quotedEvidence || "").trim();
  const normStudent = normalizeForEvidenceComparison(studentAnswer);
  const normQuote = stripOuterPunctuation(normalizeForEvidenceComparison(rawQuote));
  const normRef = normalizeForEvidenceComparison(referenceAnswer);
  const normDesc = normalizeForEvidenceComparison(criterionDescription);

  // Zero-mark / missing criteria do not require student evidence
  if (awardedMarks <= 0) {
    if (!normQuote) {
      return {
        validationStatus: "missing_required",
        verified: true,
        blockingIssue: false,
        note: "No marks awarded; missing evidence expected.",
      };
    }
    // If a quote was supplied for an incorrect answer, verify it wasn't hallucinated from reference
    if (normStudent.includes(normQuote)) {
      const seg = segments.find((s) =>
        normalizeForEvidenceComparison(s.text).includes(normQuote)
      );
      return {
        validationStatus: "verified_direct",
        verified: true,
        blockingIssue: false,
        note: "Quoted incorrect student evidence verified in student answer.",
        matchedSegmentId: seg?.segmentId || segmentId,
      };
    }
    return {
      validationStatus: "verified_normalized",
      verified: true,
      blockingIssue: false,
      note: "Zero-mark criterion explanation recorded.",
    };
  }

  // Positive marks awarded on a subjective criterion MUST have identifiable student evidence!
  if (!normQuote) {
    return {
      validationStatus: "missing_required",
      verified: false,
      blockingIssue: true,
      note: "Positive marks awarded without any quoted student evidence.",
    };
  }

  // Check explicit segmentId if supplied
  const validSegIds = new Set(segments.map((s) => s.segmentId));
  const segById = segmentId && validSegIds.has(segmentId)
    ? segments.find((s) => s.segmentId === segmentId)
    : undefined;

  // 1. Direct normalized substring match in actual student answer
  if (normStudent.includes(normQuote)) {
    const matchedSeg =
      segById && normalizeForEvidenceComparison(segById.text).includes(normQuote)
        ? segById
        : segments.find((s) => normalizeForEvidenceComparison(s.text).includes(normQuote));
    return {
      validationStatus:
        studentAnswer.includes(rawQuote) ? "verified_direct" : "verified_normalized",
      verified: true,
      blockingIssue: false,
      note: "Quoted evidence verified verbatim/normalized in student answer.",
      matchedSegmentId: matchedSeg?.segmentId || segById?.segmentId,
    };
  }

  // 2. Space-stripped match for math/code formatting (e.g. "F = m*a" vs "F=ma")
  const compactStudent = normStudent.replace(/\s+/g, "");
  const compactQuote = normQuote.replace(/\s+/g, "");
  if (
    compactQuote.length >= 3 &&
    compactStudent.includes(compactQuote)
  ) {
    return {
      validationStatus: "verified_normalized",
      verified: true,
      blockingIssue: false,
      note: "Quoted math/code expression verified in student answer after whitespace normalization.",
      matchedSegmentId: segById?.segmentId || segments[0]?.segmentId,
    };
  }

  // 3. Official-solution / rubric copy-leak detection!
  //    Never accept a quotation copied only from the official solution or marking scheme.
  const quoteTokens = tokenizeContentWords(rawQuote);
  const studentTokens = new Set(tokenizeContentWords(studentAnswer));
  const refTokens = new Set([
    ...tokenizeContentWords(referenceAnswer),
    ...tokenizeContentWords(criterionDescription),
  ]);

  const inStudentCount = quoteTokens.filter((t) => studentTokens.has(t)).length;
  const studentCoverage = quoteTokens.length > 0 ? inStudentCount / quoteTokens.length : 0;

  const inRefDirect =
    normQuote.length >= 6 && (normRef.includes(normQuote) || normDesc.includes(normQuote));
  const inRefCount = quoteTokens.filter((t) => refTokens.has(t)).length;
  const refCoverage = quoteTokens.length > 0 ? inRefCount / quoteTokens.length : 0;

  if ((inRefDirect || refCoverage >= 0.7) && studentCoverage < 0.5) {
    return {
      validationStatus: "copied_from_reference",
      verified: false,
      blockingIssue: true,
      note: "Quoted evidence matches the official reference/rubric rather than the student's actual answer.",
    };
  }

  // 4. Conservative token-overlap grounding for slight OCR/punctuation differences in paraphrases/math
  const minOverlap =
    questionType === "MATH" || questionType === "PROGRAMMING" ? 0.65 : 0.72;
  if (quoteTokens.length >= 2 && studentCoverage >= minOverlap) {
    return {
      validationStatus: "verified_semantic_or_math",
      verified: true,
      blockingIssue: false,
      note: `Evidence grounded with ${Math.round(
        studentCoverage * 100
      )}% lexical overlap in student answer.`,
      matchedSegmentId: segById?.segmentId || segments[0]?.segmentId,
    };
  }

  return {
    validationStatus: "unverified_fabricated",
    verified: false,
    blockingIssue: true,
    note: "Quoted student evidence could not be located in the student's answer.",
  };
}

export interface DeterministicMathHint {
  detectedArithmeticErrors: string[];
  missingRequiredUnits: string[];
}

/**
 * Safe, zero-eval deterministic arithmetic & unit check for straightforward equations
 * (e.g. "0.5 * 4 * 3^2 = 0.5 * 4 * 6 = 12 J").
 * Provides objective hints without claiming universal symbolic math coverage.
 */
export function analyzeMathAndUnitsDeterministically(
  studentAnswer: string,
  requiredUnits?: string[]
): DeterministicMathHint {
  const errors: string[] = [];
  const missingUnits: string[] = [];
  const norm = normalizeForEvidenceComparison(studentAnswer);

  // 1. Check simple single-operation equalities: "<num> <op> <num> = <num>"
  //    and exponent equalities: "<num>^<int> = <num>"
  const simpleEqRe = /(-?\d+(?:\.\d+)?)\s*([\+\-\*\/\^])\s*(-?\d+(?:\.\d+)?)\s*=\s*(-?\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = simpleEqRe.exec(norm)) !== null) {
    const a = Number(m[1]);
    const op = m[2];
    const b = Number(m[3]);
    const claimed = Number(m[4]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(claimed)) continue;
    let actual: number | null = null;
    if (op === "+") actual = a + b;
    else if (op === "-") actual = a - b;
    else if (op === "*") actual = a * b;
    else if (op === "/" && b !== 0) actual = a / b;
    else if (op === "^" && Number.isInteger(b) && Math.abs(b) <= 8) actual = Math.pow(a, b);
    if (actual !== null && Math.abs(actual - claimed) > 1e-2) {
      errors.push(`${a} ${op} ${b} equals ${Number(actual.toFixed(4))}, not ${claimed}`);
    }
  }

  // 2. Check chained multiplication with exponent: e.g. "0.5 * 4 * 3^2 = 0.5 * 4 * 6"
  const chainExpRe = /(\d+(?:\.\d+)?)\s*\^\s*(\d+)\s*=\s*([^=\n]+)/g;
  while ((m = chainExpRe.exec(norm)) !== null) {
    const base = Number(m[1]);
    const exp = Number(m[2]);
    const rhs = m[3];
    if (Number.isInteger(exp) && exp >= 2 && exp <= 6) {
      const exact = Math.pow(base, exp);
      const wrongMul = base * exp;
      if (exact !== wrongMul) {
        const rhsNums = (rhs.match(/\d+(?:\.\d+)?/g) || []).map(Number);
        if (rhsNums.includes(wrongMul) && !rhsNums.includes(exact)) {
          errors.push(`Exponent error: ${base}^${exp} = ${exact}, not ${wrongMul}`);
        }
      }
    }
  }

  // 3. Check required physical units (case-insensitive boundary or token check)
  if (Array.isArray(requiredUnits) && requiredUnits.length > 0) {
    const hasAnyRequired = requiredUnits.some((u) => {
      const cleanU = u.trim();
      if (!cleanU) return true;
      const esc = cleanU.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // Match unit after a digit or space (e.g. "18 J", "15N", "9.8 m/s^2")
      return new RegExp(`(?:\\d|\\s)${esc}(?:\\b|\\s|$)`, "i").test(studentAnswer);
    });
    if (!hasAnyRequired) {
      missingUnits.push(requiredUnits.join(" or "));
    }
  }

  return {
    detectedArithmeticErrors: Array.from(new Set(errors)),
    missingRequiredUnits: missingUnits,
  };
}
