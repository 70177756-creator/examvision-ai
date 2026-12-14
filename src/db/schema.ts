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

// 1. users (teachers/admins with secure authentication)
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("teacher"), // 'teacher' | 'admin'
  department: text("department").notNull().default("AP & BISE STEM Dept"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 2. exams (title, subject, total_marks, created_by)
export const exams = pgTable("exams", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  subject: text("subject").notNull(),
  gradeLevel: text("grade_level").notNull().default("Grade 11"),
  term: text("term").notNull().default("Fall Term"),
  totalMarks: doublePrecision("total_marks").notNull(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 3. questions (exam_id, question_number, type, max_marks, rubric_criteria JSONB, reference_answer)
export const questions = pgTable("questions", {
  id: text("id").primaryKey(),
  examId: text("exam_id")
    .notNull()
    .references(() => exams.id, { onDelete: "cascade" }),
  questionNumber: integer("question_number").notNull(),
  type: text("type").notNull(), // 'MCQ' | 'FILL_BLANK' | 'SHORT_ANSWER' | 'MATH'
  prompt: text("prompt").notNull(),
  maxMarks: doublePrecision("max_marks").notNull(),
  rubricCriteria: jsonb("rubric_criteria").$type<QuestionRubricJsonb>().notNull(),
  referenceAnswer: text("reference_answer").notNull(),
});

// 4. submissions (exam_id, student_roll_no, status, total_marks, created_at)
export const submissions = pgTable("submissions", {
  id: text("id").primaryKey(),
  examId: text("exam_id")
    .notNull()
    .references(() => exams.id, { onDelete: "cascade" }),
  studentName: text("student_name").notNull().default("Candidate"),
  studentRollNo: text("student_roll_no").notNull(),
  status: text("status").notNull().default("needs_review"), // 'needs_review' | 'auto_verified' | 'teacher_approved'
  totalMarks: doublePrecision("total_marks").notNull().default(0),
  maxTotalMarks: doublePrecision("max_total_marks").notNull().default(0),
  overallConfidence: doublePrecision("overall_confidence").notNull().default(0),
  scannedPages: jsonb("scanned_pages").$type<ScannedPageRecord[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// 5. graded_answers (submission_id, question_id, image_url, ocr_text, rubric_evidence JSONB, awarded_marks, confidence_score, needs_review, teacher_overridden)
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
