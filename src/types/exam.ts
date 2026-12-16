export type QuestionType = "MCQ" | "FILL_BLANK" | "SHORT_ANSWER" | "MATH";

export interface RubricCriterion {
  id: string;
  description: string;
  keywords: string[];
  weight: number; // Exact mark weight (e.g. 1.5)
}

export interface ExamQuestion {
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

export interface Exam {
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
}

export interface ScannedPageRecord {
  id: string;
  pageNumber: number;
  capturedAt: string;
  source: "camera-auto" | "camera-manual" | "upload-image" | "upload-pdf" | "sample-bise";
  previewDataUrl: string;
  warpedDataUrl?: string;
  sharpnessScore: number;
  confidence: number;
  passedQualityGate: boolean;
  needsHumanReview: boolean;
  issues: string[];
}

export interface StudentSubmission {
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
  reviewStatus: "needs_review" | "auto_verified" | "teacher_approved";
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
  | "pricing"
  | "owner-admin";
