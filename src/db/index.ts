import path from "path";
import fs from "fs";
import bcrypt from "bcryptjs";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon, NeonHttpDatabase } from "drizzle-orm/neon-http";
import { drizzle as drizzlePglite, PgliteDatabase } from "drizzle-orm/pglite";
import { count } from "drizzle-orm";
import * as schema from "./schema";
import { INITIAL_EXAMS, INITIAL_SUBMISSIONS } from "@/lib/seedData";

export type DrizzleDB = NeonHttpDatabase<typeof schema> | PgliteDatabase<typeof schema>;

export interface DatabaseConnectionInfo {
  db: DrizzleDB | null;
  driver: "neon-serverless" | "pglite-postgresql" | "in-memory-fallback";
  isNeonCloud: boolean;
  hostPreview: string;
}

const DDL_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'teacher',
    department TEXT NOT NULL DEFAULT 'AP & BISE STEM Dept',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS exams (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    grade_level TEXT NOT NULL DEFAULT 'Grade 11',
    term TEXT NOT NULL DEFAULT 'Fall Term',
    total_marks DOUBLE PRECISION NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    question_number INTEGER NOT NULL,
    type TEXT NOT NULL,
    prompt TEXT NOT NULL,
    max_marks DOUBLE PRECISION NOT NULL,
    rubric_criteria JSONB NOT NULL,
    reference_answer TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS submissions (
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
  )`,
  `CREATE TABLE IF NOT EXISTS graded_answers (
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
  )`,
];

const globalForDb = globalThis as unknown as {
  __examVisionConn?: DatabaseConnectionInfo;
  __examVisionBootstrapped?: Promise<void>;
  __examVisionActiveUrl?: string;
};

function resolveCandidateDatabaseUrls(): string[] {
  const candidates = [
    process.env.EXAMVISION_DB_DATABASE_URL,
    process.env.EXAMVISION_DB_POSTGRES_URL,
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
  ];
  const unique: string[] = [];
  for (const candidate of candidates) {
    const raw = (candidate || "").trim().replace(/^["']|["']$/g, "");
    if (
      (raw.startsWith("postgres://") || raw.startsWith("postgresql://")) &&
      !raw.includes("ep-placeholder.neon.tech") &&
      !unique.includes(raw)
    ) {
      unique.push(raw);
    }
  }
  return unique;
}

export async function getDbConnection(): Promise<DatabaseConnectionInfo> {
  const candidateUrls = resolveCandidateDatabaseUrls();
  const isVercelOrProdBuild =
    Boolean(process.env.VERCEL) || process.env.NODE_ENV === "production";

  // 1. If no DATABASE_URL on Vercel / production build -> zero-dependency in-memory state
  if (candidateUrls.length === 0 && isVercelOrProdBuild) {
    return {
      db: null,
      driver: "in-memory-fallback",
      isNeonCloud: false,
      hostPreview: "vercel-in-memory (no DATABASE_URL required)",
    };
  }

  if (
    globalForDb.__examVisionConn &&
    globalForDb.__examVisionActiveUrl &&
    candidateUrls.includes(globalForDb.__examVisionActiveUrl)
  ) {
    if (globalForDb.__examVisionBootstrapped) {
      try {
        await globalForDb.__examVisionBootstrapped;
        return globalForDb.__examVisionConn;
      } catch {
        globalForDb.__examVisionConn = undefined;
        globalForDb.__examVisionActiveUrl = undefined;
        globalForDb.__examVisionBootstrapped = undefined;
      }
    } else {
      return globalForDb.__examVisionConn;
    }
  }

  // 2. Neon Serverless Cloud PostgreSQL: try each configured URL in priority order
  for (const neonUrl of candidateUrls) {
    try {
      const sqlClient = neon(neonUrl);
      const db = drizzleNeon(sqlClient, { schema });
      let hostPreview = "neon.tech";
      try {
        hostPreview = new URL(neonUrl).hostname;
      } catch {
        // default
      }

      const bootstrapPromise = (async () => {
        for (const stmt of DDL_STATEMENTS) {
          await sqlClient.query(stmt);
        }
        await seedInitialPostgresDataIfEmpty(db);
      })();

      await bootstrapPromise;

      const connInfo: DatabaseConnectionInfo = {
        db,
        driver: "neon-serverless",
        isNeonCloud: true,
        hostPreview,
      };
      globalForDb.__examVisionConn = connInfo;
      globalForDb.__examVisionActiveUrl = neonUrl;
      globalForDb.__examVisionBootstrapped = bootstrapPromise;
      return connInfo;
    } catch {
      globalForDb.__examVisionConn = undefined;
      globalForDb.__examVisionActiveUrl = undefined;
      globalForDb.__examVisionBootstrapped = undefined;
    }
  }

  if (candidateUrls.length > 0) {
    return {
      db: null,
      driver: "in-memory-fallback",
      isNeonCloud: false,
      hostPreview: "in-memory-fallback (Neon auth/connection failed)",
    };
  }

  // 3. Local Development embedded PostgreSQL 16 (PGlite), falling back to in-memory if FS/WASM restricted
  try {
    const { PGlite } = await import("@electric-sql/pglite");
    const pgDir = path.join(process.cwd(), ".pgdata-neon-local");
    if (!fs.existsSync(pgDir)) {
      fs.mkdirSync(pgDir, { recursive: true });
    }
    const client = new PGlite(pgDir);
    await client.waitReady;
    const db = drizzlePglite(client, { schema });

    const connInfo: DatabaseConnectionInfo = {
      db,
      driver: "pglite-postgresql",
      isNeonCloud: false,
      hostPreview: "local-pg16 (.pgdata-neon-local)",
    };

    globalForDb.__examVisionConn = connInfo;
    globalForDb.__examVisionActiveUrl = "pglite-local";
    globalForDb.__examVisionBootstrapped = (async () => {
      for (const stmt of DDL_STATEMENTS) {
        await client.exec(stmt);
      }
      await seedInitialPostgresDataIfEmpty(db);
    })();

    await globalForDb.__examVisionBootstrapped;
    return connInfo;
  } catch {
    return {
      db: null,
      driver: "in-memory-fallback",
      isNeonCloud: false,
      hostPreview: "in-memory-fallback",
    };
  }
}

async function seedInitialPostgresDataIfEmpty(db: DrizzleDB): Promise<void> {
  const existingUsers = await db.select({ value: count() }).from(schema.users);
  if ((existingUsers[0]?.value ?? 0) > 0) {
    return;
  }

  const teacherHash = await bcrypt.hash("Teacher@2026", 10);
  const adminHash = await bcrypt.hash("Admin@2026", 10);

  const teacherId = "usr-maya-lin";
  const adminId = "usr-bise-admin";

  await db.insert(schema.users).values([
    {
      id: teacherId,
      name: "Dr. Maya Lin",
      email: "maya.lin@examvision.edu.pk",
      passwordHash: teacherHash,
      role: "teacher",
      department: "AP & BISE STEM Dept",
    },
    {
      id: adminId,
      name: "Prof. Tariq Mehmood",
      email: "admin@examvision.edu.pk",
      passwordHash: adminHash,
      role: "admin",
      department: "Controller of Examinations",
    },
  ]);

  for (const ex of INITIAL_EXAMS) {
    await db.insert(schema.exams).values({
      id: ex.id,
      title: ex.title,
      subject: ex.subject,
      gradeLevel: ex.gradeLevel,
      term: ex.term,
      totalMarks: ex.totalMarks,
      createdBy: teacherId,
      createdAt: new Date(ex.createdAt),
    });

    if (ex.questions.length > 0) {
      await db.insert(schema.questions).values(
        ex.questions.map((q) => ({
          id: q.id,
          examId: ex.id,
          questionNumber: q.number,
          type: q.type,
          prompt: q.prompt,
          maxMarks: q.maxMarks,
          rubricCriteria: {
            criteria: q.rubricCriteria,
            mcqOptions: q.mcqOptions,
            correctOption: q.correctOption,
            acceptedBlanks: q.acceptedBlanks,
          },
          referenceAnswer: q.referenceAnswer,
        }))
      );
    }
  }

  for (const sub of INITIAL_SUBMISSIONS) {
    await db.insert(schema.submissions).values({
      id: sub.id,
      examId: sub.examId,
      studentName: sub.studentName,
      studentRollNo: sub.rollNumber,
      status: sub.reviewStatus,
      totalMarks: sub.totalAwarded,
      maxTotalMarks: sub.totalMax,
      overallConfidence: sub.overallConfidence,
      scannedPages: sub.scannedPages,
      createdAt: new Date(sub.submittedAt),
    });

    const firstImg =
      sub.scannedPages[0]?.warpedDataUrl || sub.scannedPages[0]?.previewDataUrl || null;

    if (sub.questionResults.length > 0) {
      await db.insert(schema.gradedAnswers).values(
        sub.questionResults.map((qr) => ({
          id: `ga-${sub.id}-${qr.questionId}`,
          submissionId: sub.id,
          questionId: qr.questionId,
          imageUrl: firstImg,
          ocrText: qr.extractedText,
          rubricEvidence: {
            criteriaResults: qr.criteriaResults,
            feedback: qr.feedback,
            gradingEngine: qr.gradingEngine,
            selectedOption: qr.selectedOption,
          },
          awardedMarks: qr.awardedMarks,
          confidenceScore: qr.confidence,
          needsReview: qr.needsHumanReview,
          teacherOverridden: Boolean(qr.teacherOverridden),
        }))
      );
    }
  }
}
