import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import {
  CriterionEvaluation,
  RubricCriterion,
  ScannedPageRecord,
} from "@/types/exam";
import { GlobalAppConfig } from "@/lib/appConfig";

export interface QuestionRubricJsonb {
  criteria: RubricCriterion[];
  mcqOptions?: { A: string; B: string; C: string; D: string };
  correctOption?: "A" | "B" | "C" | "D";
  acceptedBlanks?: string[];
}

export interface GradedAnswerEvidenceJsonb {
  criteriaResults: CriterionEvaluation[];
  feedback: string;
  gradingEngine: string;
  selectedOption?: string;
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
  receivingAccountId: text("receiving_account_id").notNull().default("recv-nayapay-1"),
  receivingProvider: text("receiving_provider").notNull().default("NayaPay"),
  receivingAccountNumber: text("receiving_account_number").notNull().default("03288537102"),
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
