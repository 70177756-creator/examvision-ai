-- ExamVision AI — Neon Serverless PostgreSQL Schema
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'teacher',
  department TEXT NOT NULL DEFAULT 'AP & BISE STEM Dept',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  grade_level TEXT NOT NULL DEFAULT 'Grade 11',
  term TEXT NOT NULL DEFAULT 'Fall Term',
  total_marks DOUBLE PRECISION NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_number INTEGER NOT NULL,
  type TEXT NOT NULL,
  prompt TEXT NOT NULL,
  max_marks DOUBLE PRECISION NOT NULL,
  rubric_criteria JSONB NOT NULL,
  reference_answer TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_name TEXT NOT NULL DEFAULT 'Candidate',
  student_roll_no TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'needs_review',
  total_marks DOUBLE PRECISION NOT NULL DEFAULT 0,
  max_total_marks DOUBLE PRECISION NOT NULL DEFAULT 0,
  overall_confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
  scanned_pages JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS graded_answers (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  image_url TEXT,
  ocr_text TEXT NOT NULL DEFAULT '',
  rubric_evidence JSONB NOT NULL,
  awarded_marks DOUBLE PRECISION NOT NULL DEFAULT 0,
  confidence_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  teacher_overridden BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_questions_exam_id ON questions(exam_id);
CREATE INDEX IF NOT EXISTS idx_submissions_exam_id ON submissions(exam_id);
CREATE INDEX IF NOT EXISTS idx_submissions_roll_no ON submissions(student_roll_no);
CREATE INDEX IF NOT EXISTS idx_graded_answers_submission_id ON graded_answers(submission_id);
