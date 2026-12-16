import path from "path";
import fs from "fs";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon, NeonHttpDatabase } from "drizzle-orm/neon-http";
import { drizzle as drizzlePglite, PgliteDatabase } from "drizzle-orm/pglite";
import { inArray } from "drizzle-orm";
import * as schema from "./schema";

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
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'free'`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_pages_used INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_reset_date TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_pages_used INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_reset_month TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_page_limit INTEGER`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'free'`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_renews_at TIMESTAMPTZ`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    config JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS subscription_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_email TEXT NOT NULL,
    user_name TEXT NOT NULL,
    requested_plan TEXT NOT NULL,
    amount_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
    amount_pkr DOUBLE PRECISION NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'NayaPay',
    receiving_account_id TEXT NOT NULL DEFAULT 'recv-nayapay-1',
    receiving_provider TEXT NOT NULL DEFAULT 'NayaPay',
    receiving_account_number TEXT NOT NULL DEFAULT '03288537102',
    auto_renew_requested BOOLEAN NOT NULL DEFAULT TRUE,
    transaction_id TEXT NOT NULL DEFAULT '',
    sender_account TEXT NOT NULL DEFAULT '',
    receipt_url TEXT NOT NULL DEFAULT '',
    organization_name TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS amount_usd DOUBLE PRECISION NOT NULL DEFAULT 0`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS amount_pkr DOUBLE PRECISION NOT NULL DEFAULT 0`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'NayaPay'`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS receiving_account_id TEXT NOT NULL DEFAULT 'recv-nayapay-1'`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS receiving_provider TEXT NOT NULL DEFAULT 'NayaPay'`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS receiving_account_number TEXT NOT NULL DEFAULT '03288537102'`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS auto_renew_requested BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS transaction_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS sender_account TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE subscription_requests ADD COLUMN IF NOT EXISTS receipt_url TEXT NOT NULL DEFAULT ''`,
  `CREATE TABLE IF NOT EXISTS training_samples (
    id TEXT PRIMARY KEY,
    source_submission_id TEXT NOT NULL DEFAULT '',
    question_id TEXT NOT NULL DEFAULT '',
    question_type TEXT NOT NULL,
    question_prompt TEXT NOT NULL,
    reference_answer TEXT NOT NULL,
    sanitized_student_answer TEXT NOT NULL,
    rubric_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
    awarded_marks DOUBLE PRECISION NOT NULL DEFAULT 0,
    max_marks DOUBLE PRECISION NOT NULL DEFAULT 5,
    normalized_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    teacher_verified BOOLEAN NOT NULL DEFAULT FALSE,
    trained_in_model BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS email_otp_tokens (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
        await removeLegacyDemoData(db);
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
      await removeLegacyDemoData(db);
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

const LEGACY_DEMO_EXAM_IDS = ["exam-fsc-phy-midterm", "exam-ap-calc-midterm", "exam-chem-stoich"];
const LEGACY_DEMO_USER_IDS = ["usr-maya-lin", "usr-bise-admin"];

/** Removes the sample exams/papers/accounts that earlier builds pre-loaded. Safe to run repeatedly. */
async function removeLegacyDemoData(db: DrizzleDB): Promise<void> {
  await db.delete(schema.exams).where(inArray(schema.exams.id, LEGACY_DEMO_EXAM_IDS));
  await db.delete(schema.exams).where(inArray(schema.exams.createdBy, LEGACY_DEMO_USER_IDS));
  await db.delete(schema.users).where(inArray(schema.users.id, LEGACY_DEMO_USER_IDS));
}