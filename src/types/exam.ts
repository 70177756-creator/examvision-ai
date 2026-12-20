export type QuestionType = "MCQ" | "FILL_BLANK" | "SHORT_ANSWER" | "MATH" | "LONG_ANSWER" | "PROGRAMMING";

export interface RubricCriterion {
  id: string;
  description: string;
  keywords: string[];
  weight: number; // Exact mark weight (e.g. 1.5)
  // Phase 3C optional precision fields (backward-compatible with existing exams)
  fullCreditRequirements?: string;
  partialCreditConditions?: string[];
  allowedScoreLevels?: number[];
  requiredConcepts?: string[];
  requiredFormulas?: string[];
  requiredUnits?: string[];
  alternatives?:string[];
  exactWording?:boolean;
  errorCarriedForward?:string;
  commonMisconceptions?: string[];
  dependsOnCriterionIds?: string[];
  permittedDeductions?: { reason: string; marksDeducted: number }[];
}

export interface ExamQuestion {
  markingIncrement?: number;
  sourceNumber?: (string|null)[];
  /** Approved choose-N section identifier, preserved from the teacher rubric. */
  optionalGroup?: string | null;
  /** Number of questions that must be selected from this optional group. */
  optionalChoose?: number;
  id: string;
  number: number;
  type: QuestionType;
  prompt: string;
  maxMarks: number;
  // Type-specific reference configurations
  mcqOptions?: { A: string; B: string; C: string; D: string };
  correctOption?: "A" | "B" | "C" | "D";
  acceptedBlanks?: string[]; // For FILL_BLANK
  referenceAnswer: string;   // Model answer or symbolic math expression
  rubricCriteria: RubricCriterion[];
}

export interface ExamApprovalMetadata {
  version: number;
  digest: string;
  draftId: string;
  seriesId?: string;
  approvedAt?: string;
  approvedBy?: string;
  questionPaperDocumentId?: string | null;
  officialSolutionDocumentId?: string | null;
  sources?: {
    id: string;
    role: "paper" | "solution";
    page: number;
    fileId?: string;
    filePage: number;
    fileName?: string;
  }[];
}

export interface ReviewAuditEntry {
  at: string;
  by: string;
  action:
    | "override"
    | "approve"
    | "reject"
    | "return_regrade"
    | "flag_manual"
    | "reopen";
  questionId?: string;
  previousMarks?: number;
  newMarks?: number;
  reason: string;
}

export interface Exam {
  approval?: ExamApprovalMetadata;
  id: string;
  title: string;
  subject: string;
  gradeLevel: string;
  term: string;
  createdAt: string;
  totalMarks: number;
  questions: ExamQuestion[];
}

export interface CriterionEvaluation {
  criterionId: string;
  description: string;
  weight: number;
  awarded: number;
  satisfied: boolean;
}

export interface GradedQuestionResult {
  questionId: string;
  questionNumber: number;
  questionType: QuestionType;
  prompt: string;
  extractedText: string;
  selectedOption?: string;
  awardedMarks: number;
  maxMarks: number;
  confidence: number; // 0.0 to 1.0
  needsHumanReview: boolean; // Always true if confidence < 0.80
  teacherOverridden?: boolean;
  criteriaResults: CriterionEvaluation[];
  feedback: string;
  gradingEngine: string;
  assessment?: StructuredGradingOutput;
}

export interface ScannedPageRecord {
  id: string;
  pageNumber: number;
  rotation?: 0 | 90 | 180 | 270;
  capturedAt: string;
  source: "camera-auto" | "camera-manual" | "upload-image" | "upload-pdf" | "sample-bise";
  previewDataUrl: string;
  warpedDataUrl?: string;
  sharpnessScore: number;
  confidence: number;
  passedQualityGate: boolean;
  needsHumanReview: boolean;
  issues: string[];
  originalDataUrl?: string;
  transformations?: { rotation?: 0|90|180|270; corners?: {x:number;y:number}[]; adjustments?: {brightness?:number;contrast?:number;sharpen?:boolean;grayscale?:boolean}; correctedAt?:string };
  processingStatus?: "original" | "processing" | "corrected" | "failed";
  ocrStatus?: "not_run" | "processing" | "complete" | "failed" | "stale";
  ocrVersion?: number;
  duplicateFingerprint?: {sha256:string;perceptual:string};
  detectedCorners?: {x:number;y:number}[];
  boundaryConfidence?: number;
  duplicateWarning?: "exact" | "near";
}

export interface StudentSubmission {
  reviewRevision?: number;
  id: string;
  examId: string;
  studentName: string;
  rollNumber: string;
  submittedAt: string;
  totalAwarded: number;
  totalMax: number;
  percentage: number;
  overallConfidence: number; // 0.0 to 1.0
  needsHumanReview: boolean; // True if any question < 0.80 or page scan blurry
  reviewStatus:
    | "needs_review"
    | "auto_verified"
    | "teacher_approved"
    | "rejected"
    | "regrade_requested";
  rubricVersion?: number;
  rubricDigest?: string;
  auditTrail?: ReviewAuditEntry[];
  auditReason?: string;
  scannedPages: ScannedPageRecord[];
  questionResults: GradedQuestionResult[];
  teacherNotes?: string;
}

export type NavSection =
  | "dashboard"
  | "create-exam"
  | "live-scanner"
  | "grading-review"
  | "analytics"
  | "settings"
  | "help"
  | "pricing"
  | "owner-admin";

// ============================================================================
// Phase 3B — NVIDIA NIM Intelligent Grading Engine Contracts
// (Extends existing types without breaking current UI/API consumers)
// ============================================================================

export type GradingQuestionType = QuestionType | "LONG_ANSWER" | "PROGRAMMING";

export type CriterionStatus =
  | "satisfied"
  | "partially_satisfied"
  | "missing"
  | "incorrect"
  | "uncertain";

export type MistakeType =
  | "conceptual_error"
  | "calculation_error"
  | "incorrect_formula"
  | "missing_step"
  | "missing_concept"
  | "missing_unit"
  | "incorrect_answer"
  | "logical_error"
  | "ambiguous_answer"
  | "unreadable_content";

export interface QuestionGradingRules {
  /** Allowed fractional mark increment (e.g. 0.5, 0.25, 1.0). Defaults to 0.5. */
  markingIncrement?: number;
  /** Math: award subsequent method marks if an earlier arithmetic error is carried forward. */
  allowErrorCarriedForward?: boolean;
  /** MCQ: marks deducted for an incorrect selection (0 or undefined = no negative marking). */
  negativeMarkingDeduction?: number;
  /** MCQ: whether multiple selected options are permitted. */
  allowMultipleMcqSelections?: boolean;
  /** Fill-in-the-blank: require exact normalized match instead of semantic equivalence. */
  exactMatchRequired?: boolean;
  /** Fill-in-the-blank: allow minor spelling/terminology variants. */
  allowAlternativeSpellings?: boolean;
  /** Math/Science: required physical unit(s) (e.g. "m/s^2", "N", "mol"). */
  requiredUnits?: string[];
  /** Long answer: whether brevity/length itself should be penalized (default false). */
  penalizeLength?: boolean;
  /** OCR confidence below this value flags human review (default 0.80). */
  ocrUncertaintyThreshold?: number;
  /** Optional teacher-defined rule notes for this exam/question. */
  customInstructions?: string;
}

export interface StudentAnswerEvidence {
  pageNumbers?: number[];
  ocrConfidence?: number;
  isUnreadable?: boolean;
  evidenceNote?: string;
}

export interface GradingEngineInput {
  examId: string;
  questionId: string;
  questionNumber: number;
  questionType: GradingQuestionType;
  questionText: string;
  maxMarks: number;
  referenceAnswer: string;
  rubricCriteria: RubricCriterion[];
  studentAnswer: string;
  /** MCQ single or multi-select values (e.g. ["B"] or ["A", "C"]). */
  selectedOptions?: string[];
  /** Official MCQ correct option(s). */
  correctOptions?: string[];
  /** Approved alternative correct answers or solution methods. */
  approvedAlternatives?: string[];
  /** Relevant answer-sheet evidence or page references (never invented if absent). */
  answerEvidence?: StudentAnswerEvidence;
  /** Exam/question-specific grading rules. */
  gradingRules?: QuestionGradingRules;
  /** Language of the exam/answer (e.g. "en", "ur", "ar", "en+ur"). Defaults to "en". */
  language?: string;
  /** Version tag for the teacher's marking rubric (e.g. "v1.0"). */
  rubricVersion?: string;
  /** Optional PII fields scrubbed before any external NVIDIA API call. */
  studentRollNo?: string;
  studentName?: string;
}

export type EvidenceType =
  | "direct_textual"
  | "semantic_equivalence"
  | "mathematical_derivation"
  | "programming_logic"
  | "visual_diagram"
  | "missing_evidence"
  | "uncertain_unreadable";

export type EvidenceValidationStatus =
  | "verified_direct"
  | "verified_normalized"
  | "verified_semantic_or_math"
  | "copied_from_reference"
  | "unverified_fabricated"
  | "missing_required"
  | "uncertain_ocr";

export interface StudentAnswerSegment {
  segmentId: string;
  text: string;
  pageNumber?: number;
}

export type VerificationMode = "off" | "balanced" | "strict";

export type GradingLifecycleState =
  | "validated_provisional"
  | "disputed_provisional"
  | "unresolved"
  | "invalid_rubric"
  | "retryable_provider_failure"
  | "permanent_provider_failure";

export interface StructuredCriterionResult {
  criterionId: string;
  criterionDescription: string;
  maxMarks: number;
  awardedMarks: number;
  deductedMarks: number;
  status: CriterionStatus;
  studentEvidence: string;
  explanation: string;
  // Phase 3C evidence-grounding metadata
  segmentId?: string;
  pageReference?: number | null;
  evidenceType?: EvidenceType;
  evidenceValidationStatus?: EvidenceValidationStatus;
  evidenceValidationNote?: string;
}

export interface DisputedCriterionRecord {
  criterionId: string;
  primaryMarks: number;
  verifierMarks: number;
  primaryStatus: CriterionStatus;
  verifierStatus: CriterionStatus;
  primaryEvidence: string;
  verifierEvidence: string;
  resolution: "resolved_by_rubric_rule" | "unresolved_human_review";
  resolutionReason: string;
}

export interface VerificationSummary {
  mode: VerificationMode;
  performed: boolean;
  verifierModelId?: string;
  agreed?: boolean;
  disputedCriteria: DisputedCriterionRecord[];
  primaryAwardedMarks?: number;
  verifierAwardedMarks?: number;
  verifierResult?: StructuredGradingOutput;
  auditSampleTriggered?: boolean;
  triggerReasons: string[];
}

export interface GradingTelemetry {
  primaryLatencyMs: number;
  repairLatencyMs: number;
  verificationLatencyMs: number;
  totalLatencyMs: number;
  apiCallCount: number;
  repairAttempts: number;
  verificationAttempts: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface StructuredDeduction {
  criterionId: string;
  marksDeducted: number;
  reason: string;
  studentEvidence: string;
  expectedAnswerOrStep: string;
  correction: string;
}

export interface StructuredMistake {
  mistakeType: MistakeType;
  description: string;
  evidence: string;
  correction: string;
  relatedCriterionIds: string[];
}

export interface StructuredGradingOutput {
  questionId: string;
  questionNumber: number;
  questionType: GradingQuestionType;
  maxMarks: number;
  awardedMarks: number;
  deductedMarks: number;
  studentAnswer: string;
  referenceAnswer: string;
  criteriaResults: StructuredCriterionResult[];
  strengths: string[];
  mistakes: StructuredMistake[];
  deductions: StructuredDeduction[];
  feedback: string;
  needsHumanReview: boolean;
  reviewReasons: string[];
  modelId: string;
  rubricVersion: string;
  promptVersion: string;
  gradingTimestamp: string;
  // Phase 3C lifecycle, verification & telemetry metadata
  gradingState?: GradingLifecycleState;
  verificationSummary?: VerificationSummary;
  telemetry?: GradingTelemetry;
}

export type GradingFailureCode =
  | "RUBRIC_INVALID"
  | "UNSUPPORTED_POLICY"
  | "INVALID_LLM_JSON"
  | "TRUNCATED_LLM_RESPONSE"
  | "INTEGRITY_VIOLATION"
  | "EVIDENCE_GROUNDING_FAILED"
  | "PROVIDER_CONFIG_ERROR"
  | "PROVIDER_AUTH_ERROR"
  | "PROVIDER_MODEL_NOT_FOUND"
  | "PROVIDER_RATE_LIMITED"
  | "PROVIDER_TIMEOUT"
  | "PROVIDER_SERVER_ERROR"
  | "PROVIDER_NETWORK_ERROR"
  | "DEADLINE_EXCEEDED";

export type GradingEngineOutcome =
  | {
      ok: true;
      result: StructuredGradingOutput;
      gradingState?: GradingLifecycleState;
      piiRedactionsApplied: number;
      latencyMs: number;
      usage?: {
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
      };
      telemetry?: GradingTelemetry;
    }
  | {
      ok: false;
      gradingState?: GradingLifecycleState;
      errorCode: GradingFailureCode;
      retryable: boolean;
      message: string;
      preservedStudentAnswer: string;
      questionId: string;
      questionNumber: number;
      reviewReasons: string[];
      modelId?: string;
      latencyMs: number;
      telemetry?: GradingTelemetry;
    };

export interface SubmissionQuestionAnswer {
  questionId: string;
  studentAnswer: string;
  selectedOptions?: string[];
  answerEvidence?: StudentAnswerEvidence;
}

export interface SubmissionGradingInput {
  examId: string;
  rubricVersion?: string;
  language?: string;
  studentRollNo?: string;
  studentName?: string;
  questions: Omit<
    GradingEngineInput,
    "examId" | "studentAnswer" | "selectedOptions" | "answerEvidence" | "studentRollNo" | "studentName"
  >[];
  answers: SubmissionQuestionAnswer[];
  /** Previously succeeded question outcomes to preserve during safe retry of failed items. */
  existingOutcomes?: Record<string, GradingEngineOutcome>;
}

export type QuestionOrchestrationStatus =
  | "validated"
  | "disputed"
  | "unresolved"
  | "failed_retryable"
  | "failed_permanent"
  | "pending";

export interface SubmissionQuestionRecord {
  questionId: string;
  questionNumber: number;
  status: QuestionOrchestrationStatus;
  outcome: GradingEngineOutcome;
}

export interface SubmissionGradingResult {
  examId: string;
  rubricVersion: string;
  promptVersion: string;
  isComplete: boolean;
  totalMaxMarks: number;
  gradedMaxMarks: number;
  awardedMarks: number;
  deductedMarks: number;
  needsHumanReview: boolean;
  reviewReasons: string[];
  counts: {
    total: number;
    validated: number;
    disputed: number;
    unresolved: number;
    failedRetryable: number;
    failedPermanent: number;
    pending: number;
  };
  questionRecords: SubmissionQuestionRecord[];
  modelsUsed: string[];
  telemetry: {
    totalLatencyMs: number;
    totalApiCalls: number;
    totalRepairAttempts: number;
    totalVerificationAttempts: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalTokens: number;
  };
  gradedAt: string;
}

export interface GradingItem {
  question: ExamQuestion;
  answer: { text: string; selectedOption?: string; ocrConfidence?: number; sourcePageIds?:string[]; sourceSegmentIds?:string[] };
  state: "pending" | "running" | "failed" | "review" | "scored";
  reason?: string;
  result?: GradedQuestionResult;
}

export interface GradingRun {
  approval?: Exam["approval"];
  questionDigest?:string;
  studentName: string;
  rollNumber: string;
  scannedPages: ScannedPageRecord[];
  items: GradingItem[];
  rubricVersion: string;
  regrade?: string;
  previousAnswerVersion?: string;
}

export interface GradingProgress extends GradingRun {
  runId: string;
  revision: number;
  examId: string;
  isComplete: boolean;
  needsHumanReview: boolean;
  submission?: StudentSubmission;
}
