import type { DraftData } from "@/lib/draftContracts";
import {
  uuid,
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import {
  CriterionEvaluation,
  GradingRun,
  ReviewAuditEntry,
  StructuredGradingOutput,
  RubricCriterion,
  ScannedPageRecord,
} from "@/types/exam";
import { GlobalAppConfig } from "@/lib/appConfig";

export interface QuestionRubricJsonb {
  markingIncrement?:number;
  sourceNumber?:(string|null)[];
  optionalGroup?:string|null;
  optionalChoose?:number;
  criteria: RubricCriterion[];
  mcqOptions?: { A: string; B: string; C: string; D: string };
  correctOption?: "A" | "B" | "C" | "D";
  acceptedBlanks?: string[];
}

export interface GradedAnswerEvidenceJsonb {
  criteriaResults: CriterionEvaluation[];
  feedback: string;
  gradingEngine: string;
  assessment?: StructuredGradingOutput;
  selectedOption?: string;
  rubricVersion?: number;
  rubricDigest?: string;
  auditTrail?: ReviewAuditEntry[];
}

// 1. users
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("teacher"),
  department: text("department").notNull().default(""),
  plan: text("plan").notNull().default("free"),
  dailyPagesUsed: integer("daily_pages_used").notNull().default(0),
  dailyResetDate: text("daily_reset_date").notNull().default(""),
  monthlyPagesUsed: integer("monthly_pages_used").notNull().default(0),
  monthlyResetMonth: text("monthly_reset_month").notNull().default(""),
  customPageLimit: integer("custom_page_limit"),
  autoRenew: boolean("auto_renew").notNull().default(true),
  subscriptionStatus: text("subscription_status").notNull().default("free"),
  subscriptionRenewsAt: timestamp("subscription_renews_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 2. exams
export const exams = pgTable("exams", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  subject: text("subject").notNull(),
  gradeLevel: text("grade_level").notNull().default("Grade 11"),
  term: text("term").notNull().default("Current"),
  totalMarks: doublePrecision("total_marks").notNull(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 3. questions
export const questions = pgTable("questions", {
  id: text("id").primaryKey(),
  examId: text("exam_id")
    .notNull()
    .references(() => exams.id, { onDelete: "cascade" }),
  questionNumber: integer("question_number").notNull(),
  type: text("type").notNull(),
  prompt: text("prompt").notNull(),
  maxMarks: doublePrecision("max_marks").notNull(),
  rubricCriteria: jsonb("rubric_criteria").$type<QuestionRubricJsonb>().notNull(),
  referenceAnswer: text("reference_answer").notNull(),
});

// 4. submissions
export const submissions = pgTable("submissions", {
  reviewRevision: integer("review_revision").notNull().default(0),
  id: text("id").primaryKey(),
  examId: text("exam_id")
    .notNull()
    .references(() => exams.id, { onDelete: "cascade" }),
  studentName: text("student_name").notNull().default("Candidate"),
  studentRollNo: text("student_roll_no").notNull(),
  status: text("status").notNull().default("needs_review"),
  totalMarks: doublePrecision("total_marks").notNull().default(0),
  maxTotalMarks: doublePrecision("max_total_marks").notNull().default(0),
  overallConfidence: doublePrecision("overall_confidence").notNull().default(0),
  scannedPages: jsonb("scanned_pages").$type<ScannedPageRecord[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 5. graded_answers
export const gradedAnswers = pgTable("graded_answers", {
  id: text("id").primaryKey(),
  submissionId: text("submission_id")
    .notNull()
    .references(() => submissions.id, { onDelete: "cascade" }),
  questionId: text("question_id")
    .notNull()
    .references(() => questions.id, { onDelete: "cascade" }),
  imageUrl: text("image_url"),
  ocrText: text("ocr_text").notNull().default(""),
  rubricEvidence: jsonb("rubric_evidence").$type<GradedAnswerEvidenceJsonb>().notNull(),
  awardedMarks: doublePrecision("awarded_marks").notNull().default(0),
  confidenceScore: doublePrecision("confidence_score").notNull().default(0),
  needsReview: boolean("needs_review").notNull().default(false),
  teacherOverridden: boolean("teacher_overridden").notNull().default(false),
});

// 6. app_settings
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  config: jsonb("config").$type<GlobalAppConfig>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 7. subscription_requests (with NayaPay payment verification fields)
export const subscriptionRequests = pgTable("subscription_requests", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  userEmail: text("user_email").notNull(),
  userName: text("user_name").notNull(),
  requestedPlan: text("requested_plan").notNull(),
  amountUsd: doublePrecision("amount_usd").notNull().default(0),
  amountPkr: doublePrecision("amount_pkr").notNull().default(0),
  paymentMethod: text("payment_method").notNull().default("NayaPay"),
  annualBilling: boolean("annual_billing").notNull().default(false),
  receivingAccountId: text("receiving_account_id").notNull().default(""),
  receivingProvider: text("receiving_provider").notNull().default("NayaPay"),
  receivingAccountNumber: text("receiving_account_number").notNull().default(""),
  autoRenewRequested: boolean("auto_renew_requested").notNull().default(true),
  transactionId: text("transaction_id").notNull().default(""),
  senderAccount: text("sender_account").notNull().default(""),
  receiptUrl: text("receipt_url").notNull().default(""),
  organizationName: text("organization_name").notNull().default(""),
  notes: text("notes").notNull().default(""),
  status: text("status").notNull().default("pending"), // 'pending' | 'approved' | 'rejected'
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 8. training_samples (PII-scrubbed user-shared & teacher-verified data for continual model training)
export const trainingSamples = pgTable("training_samples", {
  id: text("id").primaryKey(),
  sourceSubmissionId: text("source_submission_id").notNull().default(""),
  questionId: text("question_id").notNull().default(""),
  questionType: text("question_type").notNull(),
  questionPrompt: text("question_prompt").notNull(),
  referenceAnswer: text("reference_answer").notNull(),
  sanitizedStudentAnswer: text("sanitized_student_answer").notNull(),
  rubricKeywords: jsonb("rubric_keywords").$type<string[]>().notNull().default([]),
  awardedMarks: doublePrecision("awarded_marks").notNull().default(0),
  maxMarks: doublePrecision("max_marks").notNull().default(5),
  normalizedScore: doublePrecision("normalized_score").notNull().default(0),
  teacherVerified: boolean("teacher_verified").notNull().default(false),
  trainedInModel: boolean("trained_in_model").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const securityLimits = pgTable("security_limits", {
  bucket: text("bucket").primaryKey(),
  hits: integer("hits").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
export const appSessions = pgTable("app_sessions", {
  id: uuid("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
export const privateDocuments = pgTable("private_documents", {
  id: uuid("id").primaryKey(),
  ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
  purpose: text("purpose").notNull(),
  mime: text("mime").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const gradingRuns = pgTable("grading_runs", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  examId: text("exam_id").notNull().references(() => exams.id, { onDelete: "cascade" }),
  submissionId: text("submission_id").references(() => submissions.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull().default(0),
  payload: jsonb("payload").$type<GradingRun>().notNull(),
  finished: boolean("finished").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const scanRequestResults = pgTable("scan_request_results", {
  ownerId: text("owner_id").notNull().references(()=>users.id,{onDelete:"cascade"}),
  requestId: uuid("request_id").notNull(),
  responseStatus: integer("response_status"),
  response: jsonb("response").$type<Record<string,unknown>>(),
  createdAt: timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
},table=>[primaryKey({columns:[table.ownerId,table.requestId]})]);

export const scanPages = pgTable("scan_pages", {
  ownerId: text("owner_id").notNull().references(()=>users.id,{onDelete:"cascade"}),
  pageId: uuid("page_id").notNull(),
  originalDocumentId: uuid("original_document_id").notNull().references(()=>privateDocuments.id,{onDelete:"restrict"}),
  correctedDocumentId: uuid("corrected_document_id").references(()=>privateDocuments.id,{onDelete:"restrict"}),
  transformations: jsonb("transformations").$type<Record<string,unknown>>().notNull().default({}),
  quality: jsonb("quality").$type<Record<string,unknown>>().notNull().default({}),
  exactFingerprint: text("exact_fingerprint").notNull(),
  perceptualFingerprint: text("perceptual_fingerprint").notNull(),
  ocrStatus: text("ocr_status").notNull().default("not_run"),
  ocrVersion: integer("ocr_version").notNull().default(0),
  ocrHistory: jsonb("ocr_history").$type<Record<string,unknown>[]>().notNull().default([]),
  teacherAnswers: jsonb("teacher_answers").$type<Record<string,unknown>[]>().notNull().default([]),
  teacherAnswersRevision: integer("teacher_answers_revision").notNull().default(0),
  processStatus: text("process_status").notNull().default("ready"),
  processRequestId: uuid("process_request_id"),
  updatedAt: timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),
},table=>[primaryKey({columns:[table.ownerId,table.pageId]})]);

export const examDrafts = pgTable("exam_drafts", {
  id: uuid("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(()=>users.id,{onDelete:"cascade"}),
  revision: integer("revision").notNull().default(0),
  data: jsonb("data").$type<DraftData>().notNull(),
  updatedAt:timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),
});

export const approvedRubrics = pgTable("approved_rubrics", {
  seriesId:uuid("series_id").notNull(),
  examId: text("exam_id").primaryKey().references(() => exams.id, {onDelete:"restrict"}),
  draftId: uuid("draft_id").notNull().references(() => examDrafts.id, {onDelete:"restrict"}),
  version: integer("version").notNull(),
  ownerId: text("owner_id").notNull().references(() => users.id, {onDelete:"restrict"}),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  digest: text("digest").notNull(),
  approvedAt: timestamp("approved_at",{withTimezone:true}).notNull().defaultNow(),
});

export const rubricEditHistory = pgTable("rubric_edit_history", {
  draftId: uuid("draft_id").notNull().references(()=>examDrafts.id,{onDelete:"cascade"}),
  revision: integer("revision").notNull(),
  teacherId: text("teacher_id").notNull().references(()=>users.id,{onDelete:"restrict"}),
  savedAt: timestamp("saved_at",{withTimezone:true}).notNull().defaultNow(),
  corrections: jsonb("corrections").notNull(),
},table=>[primaryKey({columns:[table.draftId,table.revision]})]);
