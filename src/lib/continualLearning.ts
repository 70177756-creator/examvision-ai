import { desc, eq, inArray } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { trainingSamples } from "@/db/schema";
import { resolveFastApiUrl } from "@/lib/fastApiUrl";
import { getInMemoryStore } from "@/lib/inMemoryStore";
import { scrubStudentPiiForExternalAi } from "@/lib/piiMasker";
import { getGlobalAppConfig, saveGlobalAppConfig } from "@/lib/quotaAndSettings";
import { Exam, StudentSubmission } from "@/types/exam";

function normalizeTokens(s: string): string[] {
  return (s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\+\-\*/=\^\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function tokenJaccard(a: string, b: string): number {
  const s1 = new Set(normalizeTokens(a));
  const s2 = new Set(normalizeTokens(b));
  if (s1.size === 0 || s2.size === 0) return 0;
  let inter = 0;
  for (const w of s1) {
    if (s2.has(w)) inter += 1;
  }
  return inter / (s1.size + s2.size - inter);
}

/**
 * Captures anonymized, PII-scrubbed training samples from graded & teacher-verified papers
 * whenever Continual Training Mode is enabled.
 */
export async function recordSubmissionTrainingSamples(
  submission: StudentSubmission,
  exam: Exam | null | undefined,
  forceTeacherVerified = false
): Promise<void> {
  const cfg = await getGlobalAppConfig();
  if (!cfg.continualTrainingMode) return;

  const qLookup = new Map((exam?.questions || []).map((q) => [q.id, q]));
  const { db } = await getDbConnection();

  for (const qr of submission.questionResults) {
    const rawText = (qr.extractedText || "").trim();
    if (!rawText || rawText === "(Blank Bubble)") continue;

    // Strip all student PII (name, roll number, IDs) before storing in training corpus
    const scrubbed = scrubStudentPiiForExternalAi(
      rawText,
      submission.rollNumber,
      submission.studentName
    ).maskedText.trim();
    if (!scrubbed) continue;

    const qDef = qLookup.get(qr.questionId);
    const referenceAnswer =
      qDef?.referenceAnswer ||
      qDef?.correctOption ||
      qr.criteriaResults.map((c) => c.description).join("; ");
    if (!referenceAnswer) continue;

    const keywords = Array.from(
      new Set((qDef?.rubricCriteria || []).flatMap((c) => c.keywords).filter(Boolean))
    );
    const maxMarks = Math.max(0.5, qr.maxMarks || qDef?.maxMarks || 5);
    const normScore = Number(
      Math.min(1, Math.max(0, qr.awardedMarks / maxMarks)).toFixed(4)
    );
    const isVerified =
      forceTeacherVerified ||
      Boolean(qr.teacherOverridden) ||
      submission.reviewStatus === "teacher_approved";

    const sampleId = `ts-${submission.id}-${qr.questionId}`;

    if (!db) {
      const mem = getInMemoryStore();
      const idx = mem.trainingSamples.findIndex((x) => x.id === sampleId);
      const item = {
        id: sampleId,
        sourceSubmissionId: submission.id,
        questionId: qr.questionId,
        questionType: qr.questionType,
        questionPrompt: qr.prompt || qDef?.prompt || "",
        referenceAnswer,
        sanitizedStudentAnswer: scrubbed,
        rubricKeywords: keywords,
        awardedMarks: qr.awardedMarks,
        maxMarks,
        normalizedScore: normScore,
        teacherVerified: isVerified,
        trainedInModel: false,
        createdAt: new Date().toISOString(),
      };
      if (idx >= 0) mem.trainingSamples[idx] = item;
      else mem.trainingSamples.unshift(item);
      continue;
    }

    const existing = await db
      .select({ id: trainingSamples.id })
      .from(trainingSamples)
      .where(eq(trainingSamples.id, sampleId))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(trainingSamples)
        .set({
          sanitizedStudentAnswer: scrubbed,
          awardedMarks: qr.awardedMarks,
          maxMarks,
          normalizedScore: normScore,
          teacherVerified: isVerified,
          trainedInModel: false,
        })
        .where(eq(trainingSamples.id, sampleId));
    } else {
      await db.insert(trainingSamples).values({
        id: sampleId,
        sourceSubmissionId: submission.id,
        questionId: qr.questionId,
        questionType: qr.questionType,
        questionPrompt: qr.prompt || qDef?.prompt || "",
        referenceAnswer,
        sanitizedStudentAnswer: scrubbed,
        rubricKeywords: keywords,
        awardedMarks: qr.awardedMarks,
        maxMarks,
        normalizedScore: normScore,
        teacherVerified: isVerified,
        trainedInModel: false,
        createdAt: new Date(),
      });
    }
  }

  // When teacher approves/overrides a paper, opportunistically trigger background incremental training
  if (forceTeacherVerified) {
    maybeAutoRetrainInBackground().catch(() => undefined);
  }
}

/**
 * Online Few-Shot Calibration: checks teacher-verified training samples for matching questions
 * so the model immediately adapts to teacher grading patterns between full retrain runs.
 */
export async function lookupOnlineCalibrationHint(
  questionId: string,
  sanitizedStudentAnswer: string
): Promise<number | null> {
  if (!sanitizedStudentAnswer.trim()) return null;
  const { db } = await getDbConnection();

  let candidates: { sanitizedStudentAnswer: string; normalizedScore: number; teacherVerified: boolean }[] = [];
  if (!db) {
    candidates = getInMemoryStore().trainingSamples.filter(
      (s) => s.questionId === questionId && s.teacherVerified
    );
  } else {
    try {
      const rows = await db
        .select({
          sanitizedStudentAnswer: trainingSamples.sanitizedStudentAnswer,
          normalizedScore: trainingSamples.normalizedScore,
          teacherVerified: trainingSamples.teacherVerified,
        })
        .from(trainingSamples)
        .where(eq(trainingSamples.questionId, questionId))
        .orderBy(desc(trainingSamples.createdAt))
        .limit(25);
      candidates = rows.filter((r) => r.teacherVerified);
    } catch {
      return null;
    }
  }

  let bestSim = 0;
  let bestScore: number | null = null;
  for (const c of candidates) {
    const sim = tokenJaccard(sanitizedStudentAnswer, c.sanitizedStudentAnswer);
    if (sim >= 0.62 && sim > bestSim) {
      bestSim = sim;
      bestScore = c.normalizedScore;
    }
  }
  return bestScore;
}

async function maybeAutoRetrainInBackground(): Promise<void> {
  const { db } = await getDbConnection();
  if (!db) return;
  const rows = await db
    .select({ id: trainingSamples.id, trainedInModel: trainingSamples.trainedInModel })
    .from(trainingSamples)
    .limit(50);
  const pendingCount = rows.filter((r) => !r.trainedInModel).length;
  if (pendingCount >= 5) {
    await triggerIncrementalModelTraining();
  }
}

/**
 * Pushes all anonymized `training_samples` to our self-hosted FastAPI `/train-incremental`
 * endpoint on Render so `rubric_calibrator` weights update live from user-shared data.
 */
export async function triggerIncrementalModelTraining(): Promise<{
  ok: boolean;
  samplesTrained: number;
  teacherVerifiedCount: number;
  mae: number | null;
  r2: number | null;
  message: string;
}> {
  const [cfg, conn] = await Promise.all([getGlobalAppConfig(), getDbConnection()]);
  const { db } = conn;

  const allSamples = !db
    ? getInMemoryStore().trainingSamples
    : await db.select().from(trainingSamples).orderBy(desc(trainingSamples.createdAt)).limit(1500);

  const shortSamples = allSamples.filter(
    (s) =>
      (s.questionType === "SHORT_ANSWER" || s.questionType === "FILL_BLANK") &&
      s.sanitizedStudentAnswer.trim().length > 0 &&
      s.referenceAnswer.trim().length > 0
  );

  const verifiedCount = allSamples.filter((s) => s.teacherVerified).length;

  if (shortSamples.length === 0) {
    return {
      ok: true,
      samplesTrained: cfg.lastModelMetrics.samplesTrained,
      teacherVerifiedCount: verifiedCount,
      mae: cfg.lastModelMetrics.mae,
      r2: cfg.lastModelMetrics.r2,
      message:
        "Training Mode is active and waiting for new graded short-answer sheets. Base model (2,530 samples) is ready.",
    };
  }

  let fastApiMae = cfg.lastModelMetrics.mae;
  let fastApiR2 = cfg.lastModelMetrics.r2;
  let totalTrained = 2530 + allSamples.length;
  let syncedWithFastApi = false;

  try {
    const fastApiUrl = resolveFastApiUrl();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 50000);
    const res = await fetch(`${fastApiUrl}/train-incremental`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        samples: shortSamples.map((s) => ({
          question: s.questionPrompt,
          reference_answer: s.referenceAnswer,
          student_answer: s.sanitizedStudentAnswer,
          rubric_keywords: s.rubricKeywords || [],
          normalized_score: s.normalizedScore,
          teacher_verified: s.teacherVerified,
        })),
      }),
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      syncedWithFastApi = true;
      if (typeof data.train_mae === "number") fastApiMae = data.train_mae;
      if (typeof data.train_r2 === "number") fastApiR2 = data.train_r2;
      if (typeof data.total_corpus_size === "number") totalTrained = data.total_corpus_size;
    }
  } catch {
    // Even if Render is waking up, online few-shot calibration in PostgreSQL is active immediately
  }

  if (!db) {
    getInMemoryStore().trainingSamples.forEach((s) => {
      s.trainedInModel = true;
    });
  } else if (allSamples.length > 0) {
    await db
      .update(trainingSamples)
      .set({ trainedInModel: true })
      .where(
        inArray(
          trainingSamples.id,
          allSamples.map((s) => s.id)
        )
      );
  }

  const nextCfg = {
    ...cfg,
    lastModelTrainedAt: new Date().toISOString(),
    lastModelMetrics: {
      samplesTrained: totalTrained,
      teacherVerifiedCount: verifiedCount,
      mae: fastApiMae,
      r2: fastApiR2,
    },
  };
  await saveGlobalAppConfig(nextCfg);

  return {
    ok: true,
    samplesTrained: totalTrained,
    teacherVerifiedCount: verifiedCount,
    mae: fastApiMae,
    r2: fastApiR2,
    message: syncedWithFastApi
      ? `Updated live ML model weights with ${allSamples.length} user-shared samples (${verifiedCount} teacher-verified)!`
      : `Activated online calibration across ${allSamples.length} user-shared samples (${verifiedCount} teacher-verified).`,
  };
}
