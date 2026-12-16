import { NextRequest, NextResponse } from "next/server";
import {
  fetchExamByIdFromDb,
  fetchSubmissionByIdFromDb,
  insertSubmissionInDb,
  updateSubmissionInDb,
} from "@/lib/dbQueries";
import {
  maskRollNumberToken,
  scrubStudentPiiForExternalAi,
} from "@/lib/piiMasker";
import {
  CriterionEvaluation,
  ExamQuestion,
  GradedQuestionResult,
  ScannedPageRecord,
  StudentSubmission,
} from "@/types/exam";
import { resolveFastApiUrl } from "@/lib/fastApiUrl";
import { getCurrentSessionUser } from "@/lib/auth";
import { getGlobalAppConfig } from "@/lib/quotaAndSettings";
import {
  lookupOnlineCalibrationHint,
  recordSubmissionTrainingSamples,
} from "@/lib/continualLearning";

const FASTAPI_URL = resolveFastApiUrl();
const CONFIDENCE_THRESHOLD = Number(process.env.CONFIDENCE_THRESHOLD || "0.80");
const VLM_MODEL = process.env.VLM_MODEL || "gemini-2.5-flash";

function resolveAiApiKey(): string {
  return (
    process.env.AI_API_KEY ||
    process.env.VLM_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.NVIDIA_API_KEY ||
    ""
  ).trim();
}

function normalizeText(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\+\-\*/=\^\.\(\)\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function editSimilarity(a: string, b: string): number {
  const s1 = normalizeText(a);
  const s2 = normalizeText(b);
  if (!s1 && !s2) return 1;
  if (!s1 || !s2) return 0;
  const dp: number[][] = Array.from({ length: s1.length + 1 }, () =>
    new Array(s2.length + 1).fill(0)
  );
  for (let i = 0; i <= s1.length; i++) dp[i][0] = i;
  for (let j = 0; j <= s2.length; j++) dp[0][j] = j;
  for (let i = 1; i <= s1.length; i++) {
    for (let j = 1; j <= s2.length; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return 1 - dp[s1.length][s2.length] / Math.max(s1.length, s2.length);
}

function evaluateGranularCriteria(
  question: ExamQuestion,
  sanitizedText: string,
  targetScoreRatio?: number
): CriterionEvaluation[] {
  const cleanStu = normalizeText(sanitizedText);
  const stuTokens = new Set(cleanStu.split(" ").filter(Boolean));

  return question.rubricCriteria.map((crit) => {
    const kws = crit.keywords.length
      ? crit.keywords
      : crit.description
          .toLowerCase()
          .split(/\W+/)
          .filter((w) => w.length >= 4);

    let hits = 0;
    for (const kw of kws) {
      const kClean = normalizeText(kw);
      if (!kClean) continue;
      if (cleanStu.includes(kClean) || stuTokens.has(kClean)) {
        hits += 1;
      }
    }
    const ratio = kws.length > 0 ? hits / kws.length : 0;
    const satisfied =
      ratio >= 0.45 || (targetScoreRatio !== undefined && targetScoreRatio >= 0.88);
    const awarded = satisfied
      ? crit.weight
      : ratio >= 0.25
      ? Number((crit.weight * 0.5).toFixed(2))
      : 0;

    return {
      criterionId: crit.id,
      description: crit.description,
      weight: crit.weight,
      awarded,
      satisfied,
    };
  });
}

async function maybeFetchVlmJustification(
  question: ExamQuestion,
  piiMaskedStudentText: string,
  maskedCandidateToken: string,
  score: number
): Promise<string | null> {
  const apiKey = resolveAiApiKey();
  if (!apiKey) return null;
  const prompt = `Candidate Token: ${maskedCandidateToken}\nQuestion: ${question.prompt}\nReference: ${question.referenceAnswer}\nSanitized Response: ${piiMaskedStudentText}\nScore: ${score}/${question.maxMarks}. Give a concise 1-sentence rubric feedback without guessing student identity.`;

  try {
    // Auto-detect OpenAI-compatible providers (NVIDIA NIM nvapi-*, OpenRouter sk-or-*, Groq gsk_*, OpenAI/AgentRouter sk-*)
    const isOpenAiCompat =
      apiKey.startsWith("nvapi-") ||
      apiKey.startsWith("sk-") ||
      apiKey.startsWith("gsk_") ||
      Boolean(process.env.AI_API_BASE);

    if (isOpenAiCompat) {
      const baseUrl =
        process.env.AI_API_BASE ||
        (apiKey.startsWith("nvapi-")
          ? "https://integrate.api.nvidia.com/v1"
          : apiKey.startsWith("sk-or-")
          ? "https://openrouter.ai/api/v1"
          : apiKey.startsWith("gsk_")
          ? "https://api.groq.com/openai/v1"
          : "https://api.openai.com/v1");
      const defaultModel = apiKey.startsWith("nvapi-")
        ? "nvidia/nemotron-3.5-lightning-30b-a3b"
        : apiKey.startsWith("gsk_")
        ? "llama-3.3-70b-versatile"
        : "gpt-4o-mini";

      const res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: process.env.AI_MODEL || defaultModel,
          messages: [{ role: "user", content: prompt }],
          temperature: 0,
          max_tokens: 90,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        return data?.choices?.[0]?.message?.content?.trim() ?? null;
      }
      return null;
    }

    // Google Gemini API
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${VLM_MODEL}:generateContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 80 },
      }),
    });
    if (res.ok) {
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? null;
    }
  } catch {
    // Fallback to deterministic justification
  }
  return null;
}

async function gradeSingleQuestionPiiSafe(
  question: ExamQuestion,
  answerInput: { text?: string; selectedOption?: string; ocrConfidence?: number },
  studentRollNo: string,
  studentName: string
): Promise<{ result: GradedQuestionResult; piiRedactions: number }> {
  const originalOcrText = (answerInput.text ?? "").trim();
  const ocrConf = Number(answerInput.ocrConfidence ?? 0.95);

  // CRITICAL PRIVACY GATE: Scrub student roll number & candidate name BEFORE any external AI call
  const piiScrubbed = scrubStudentPiiForExternalAi(
    originalOcrText,
    studentRollNo,
    studentName
  );
  const aiSafeText = piiScrubbed.maskedText;

  // 1. MCQ Grading
  if (question.type === "MCQ") {
    const selected = (
      answerInput.selectedOption ||
      aiSafeText.replace(/^bubbled option:\s*/i, "").trim() ||
      ""
    ).toUpperCase();
    const expected = (question.correctOption || question.referenceAnswer || "A").toUpperCase();
    const isAmbiguous = !["A", "B", "C", "D"].includes(selected);

    let confidence = isAmbiguous ? 0.58 : Math.min(0.98, 0.97 * ocrConf);
    let engine = "Deterministic OMR Matcher";

    if (!isAmbiguous) {
      try {
        const bubbleRow = {
          A: selected === "A" ? 0.91 : 0.04,
          B: selected === "B" ? 0.91 : 0.04,
          C: selected === "C" ? 0.91 : 0.04,
          D: selected === "D" ? 0.91 : 0.04,
        };
        const res = await fetch(`${FASTAPI_URL}/grade-mcq`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            answer_key: [expected],
            bubble_responses: [bubbleRow],
            marks_per_question: question.maxMarks,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          confidence = Number(Math.min(data.confidence ?? 0.96, ocrConf).toFixed(4));
          engine = "FastAPI OpenCV OMR + LogisticRegression";
        }
      } catch {
        // Fallback above
      }
    }

    const isCorrect = !isAmbiguous && selected === expected;
    const awarded = isCorrect ? question.maxMarks : 0;
    const needsReview = isAmbiguous || confidence < CONFIDENCE_THRESHOLD;

    return {
      piiRedactions: piiScrubbed.redactionsApplied,
      result: {
        questionId: question.id,
        questionNumber: question.number,
        questionType: "MCQ",
        prompt: question.prompt,
        extractedText: selected ? `Bubbled Option: ${selected}` : "(Blank Bubble)",
        selectedOption: selected || "BLANK",
        awardedMarks: awarded,
        maxMarks: question.maxMarks,
        confidence,
        needsHumanReview: needsReview,
        criteriaResults: question.rubricCriteria.map((c) => ({
          criterionId: c.id,
          description: c.description,
          weight: c.weight,
          awarded: isCorrect ? c.weight : 0,
          satisfied: isCorrect,
        })),
        feedback: isAmbiguous
          ? "No clear option was marked — please check this question."
          : isCorrect
          ? `Correct — option ${selected} selected.`
          : `Selected ${selected}; the correct answer is ${expected}.`,
        gradingEngine: engine,
      },
    };
  }

  // 2. Fill-in-the-blank Grading
  if (question.type === "FILL_BLANK") {
    const accepted =
      question.acceptedBlanks && question.acceptedBlanks.length > 0
        ? question.acceptedBlanks
        : [question.referenceAnswer];

    let bestSim = 0;
    let exactHit = false;
    for (const candidate of accepted) {
      if (normalizeText(candidate) === normalizeText(aiSafeText)) {
        exactHit = true;
        bestSim = 1;
        break;
      }
      bestSim = Math.max(bestSim, editSimilarity(candidate, aiSafeText));
    }

    const isFuzzyMatch = !exactHit && bestSim >= 0.78;
    const satisfied = exactHit || isFuzzyMatch;
    const awarded = satisfied ? question.maxMarks : 0;
    const confidence = !aiSafeText
      ? 0.42
      : exactHit
      ? Number((0.97 * ocrConf).toFixed(4))
      : isFuzzyMatch
      ? Number((0.74 * ocrConf).toFixed(4))
      : Number((0.89 * ocrConf).toFixed(4));

    return {
      piiRedactions: piiScrubbed.redactionsApplied,
      result: {
        questionId: question.id,
        questionNumber: question.number,
        questionType: "FILL_BLANK",
        prompt: question.prompt,
        extractedText: originalOcrText,
        awardedMarks: awarded,
        maxMarks: question.maxMarks,
        confidence,
        needsHumanReview: confidence < CONFIDENCE_THRESHOLD,
        criteriaResults: question.rubricCriteria.map((c) => ({
          criterionId: c.id,
          description: c.description,
          weight: c.weight,
          awarded: satisfied ? c.weight : 0,
          satisfied,
        })),
        feedback: exactHit
          ? `Correct answer ('${aiSafeText}').`
          : isFuzzyMatch
          ? `Very close to '${question.referenceAnswer}' — please confirm the spelling.`
          : `Does not match the expected answer '${question.referenceAnswer}'.`,
        gradingEngine: "Deterministic Fuzzy Blank Matcher",
      },
    };
  }

  // 3. Math / Symbolic Grading (sends PII-masked `aiSafeText` to FastAPI SymPy)
  if (question.type === "MATH") {
    let isEquivalent = false;
    let confidence = Number((0.72 * ocrConf).toFixed(4));
    let feedback = "Answer checked against the expected expression.";
    let engine = "Fallback Symbolic Expression Evaluator";

    try {
      const res = await fetch(`${FASTAPI_URL}/grade-math`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reference_expression: question.referenceAnswer,
          student_expression: aiSafeText,
          max_score: question.maxMarks,
          ocr_confidence: ocrConf,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        isEquivalent = Boolean(data.is_equivalent);
        confidence = Number(data.confidence ?? 0.92);
        engine = "FastAPI SymPy Symbolic Verifier (PII-Masked)";
        feedback = data.parse_error
          ? "The answer could not be read as a math expression — please check it."
          : isEquivalent
          ? "Correct — the answer is mathematically equivalent to the expected answer."
          : "The answer is not equivalent to the expected answer.";
      }
    } catch {
      isEquivalent =
        normalizeText(aiSafeText).replace(/\s+/g, "") ===
        normalizeText(question.referenceAnswer).replace(/\s+/g, "");
      if (isEquivalent) confidence = Number((0.91 * ocrConf).toFixed(4));
    }

    const criteriaResults = isEquivalent
      ? question.rubricCriteria.map((c) => ({
          criterionId: c.id,
          description: c.description,
          weight: c.weight,
          awarded: c.weight,
          satisfied: true,
        }))
      : evaluateGranularCriteria(question, aiSafeText, 0);

    const awarded = isEquivalent
      ? question.maxMarks
      : Number(
          Math.min(
            question.maxMarks,
            criteriaResults.reduce((acc, c) => acc + c.awarded, 0)
          ).toFixed(2)
        );

    return {
      piiRedactions: piiScrubbed.redactionsApplied,
      result: {
        questionId: question.id,
        questionNumber: question.number,
        questionType: "MATH",
        prompt: question.prompt,
        extractedText: originalOcrText,
        awardedMarks: awarded,
        maxMarks: question.maxMarks,
        confidence,
        needsHumanReview: confidence < CONFIDENCE_THRESHOLD,
        criteriaResults,
        feedback,
        gradingEngine: engine,
      },
    };
  }

  // 4. Short Answer Rubric Grading (transmits ONLY PII-scrubbed `aiSafeText` to FastAPI / VLM)
  const allKeywords = Array.from(
    new Set(question.rubricCriteria.flatMap((c) => c.keywords).filter(Boolean))
  );

  let fastApiNorm: number | undefined;
  let confidence = !aiSafeText ? 0.4 : Number((0.76 * ocrConf).toFixed(4));
  let feedback = "";
  let engine = "Local Deterministic Rubric Scorer (PII-Masked)";

  const appConfig = await getGlobalAppConfig();
  const useExternalVlm = !appConfig.preferSelfTrainedModelOnly;

  try {
    const res = await fetch(`${FASTAPI_URL}/grade-short-answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: question.prompt,
        reference_answer: question.referenceAnswer,
        student_answer: aiSafeText, // PII-masked text ONLY!
        rubric_keywords: allKeywords.length > 0 ? allKeywords : undefined,
        max_score: question.maxMarks,
        ocr_confidence: ocrConf,
        use_vlm_if_configured: useExternalVlm,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      fastApiNorm = Number(data.normalized_score ?? 0);
      confidence = Number(data.confidence ?? 0.85);
      engine = data.vlm_used
        ? "FastAPI Sentence-Transformer + VLM (PII-Masked)"
        : "Self-Trained ExamVision Model";
    }
  } catch {
    // Fallback below
  }

  // Blend online continual-learning calibration hint from teacher-verified user data
  if (appConfig.continualTrainingMode) {
    const onlineHint = await lookupOnlineCalibrationHint(question.id, aiSafeText);
    if (onlineHint !== null) {
      fastApiNorm =
        fastApiNorm !== undefined
          ? Number((0.45 * fastApiNorm + 0.55 * onlineHint).toFixed(4))
          : onlineHint;
      confidence = Math.max(confidence, Number((0.91 * ocrConf).toFixed(4)));
    }
  }

  const criteriaResults = evaluateGranularCriteria(question, aiSafeText, fastApiNorm);
  const criteriaSum = criteriaResults.reduce((acc, c) => acc + c.awarded, 0);
  const blendedAwarded =
    fastApiNorm !== undefined
      ? Number(
          Math.min(
            question.maxMarks,
            0.55 * criteriaSum + 0.45 * (fastApiNorm * question.maxMarks)
          ).toFixed(2)
        )
      : Number(Math.min(question.maxMarks, criteriaSum).toFixed(2));

  if (!feedback) {
    const vlmText = useExternalVlm
      ? await maybeFetchVlmJustification(
          question,
          aiSafeText,
          piiScrubbed.maskedRollToken,
          blendedAwarded
        )
      : null;
    const satCount = criteriaResults.filter((c) => c.satisfied).length;
    feedback =
      vlmText ||
      `Meets ${satCount} of ${criteriaResults.length} marking points (${blendedAwarded.toFixed(
        1
      )}/${question.maxMarks} marks).`;
  }

  return {
    piiRedactions: piiScrubbed.redactionsApplied,
    result: {
      questionId: question.id,
      questionNumber: question.number,
      questionType: "SHORT_ANSWER",
      prompt: question.prompt,
      extractedText: originalOcrText,
      awardedMarks: blendedAwarded,
      maxMarks: question.maxMarks,
      confidence,
      needsHumanReview: confidence < CONFIDENCE_THRESHOLD,
      criteriaResults,
      feedback,
      gradingEngine: engine,
    },
  };
}

export async function POST(req: NextRequest) {
  const user = await getCurrentSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  }
  const body = await req.json();

  // Mode A: Re-grade a single question after the teacher edits the student's answer
  if (body.mode === "regrade_question") {
    const sub = await fetchSubmissionByIdFromDb(String(body.submissionId), user.id);
    if (!sub) {
      return NextResponse.json({ error: "Paper not found." }, { status: 404 });
    }
    const exam = await fetchExamByIdFromDb(sub.examId, user.id);
    const question = exam?.questions.find((q) => q.id === body.questionId);
    if (!question) {
      return NextResponse.json({ error: "Question not found." }, { status: 404 });
    }

    const { result: regraded, piiRedactions } = await gradeSingleQuestionPiiSafe(
      question,
      {
        text: body.editedOcrText,
        selectedOption: body.selectedOption,
        ocrConfidence: 0.98,
      },
      sub.rollNumber,
      sub.studentName
    );

    sub.questionResults = sub.questionResults.map((qr) =>
      qr.questionId === question.id ? regraded : qr
    );
    sub.totalAwarded = Number(
      sub.questionResults.reduce((acc, q) => acc + q.awardedMarks, 0).toFixed(2)
    );
    sub.percentage = Number(
      ((sub.totalAwarded / Math.max(1, sub.totalMax)) * 100).toFixed(1)
    );
    sub.overallConfidence = Number(
      (
        sub.questionResults.reduce((acc, q) => acc + q.confidence, 0) /
        Math.max(1, sub.questionResults.length)
      ).toFixed(4)
    );
    sub.needsHumanReview =
      sub.overallConfidence < CONFIDENCE_THRESHOLD ||
      sub.questionResults.some((q) => q.needsHumanReview);
    if (!sub.needsHumanReview && sub.reviewStatus === "needs_review") {
      sub.reviewStatus = "teacher_approved";
    }

    const persisted = (await updateSubmissionInDb(sub, user.id)) ?? sub;
    recordSubmissionTrainingSamples(persisted, exam, true).catch(() => undefined);
    return NextResponse.json({
      submission: persisted,
      questionResult: regraded,
      piiProtection: {
        rollNumberMasked: true,
        maskedRollToken: maskRollNumberToken(sub.rollNumber),
        ocrRedactionsApplied: piiRedactions,
      },
    });
  }

  // Mode B: Grade a full student exam submission & insert into PostgreSQL `submissions` + `graded_answers`
  const exam = await fetchExamByIdFromDb(String(body.examId), user.id);
  if (!exam) {
    return NextResponse.json({ error: "Please choose one of your exams first." }, { status: 404 });
  }

  const studentName = String(body.studentName || "").trim();
  const rollNumber = String(body.rollNumber || "").trim();
  if (!studentName || !rollNumber) {
    return NextResponse.json(
      { error: "Please enter the student's name and roll number." },
      { status: 400 }
    );
  }
  const maskedRollToken = maskRollNumberToken(rollNumber);

  const answersMap: Record<
    string,
    { text?: string; selectedOption?: string; ocrConfidence?: number }
  > = body.answers || {};
  const scannedPages: ScannedPageRecord[] = body.scannedPages || [];
  const pageMinConf =
    scannedPages.length > 0
      ? Math.min(...scannedPages.map((p) => p.confidence))
      : 0.95;

  const questionResults: GradedQuestionResult[] = [];
  let totalPiiRedactions = 0;

  for (const q of exam.questions) {
    const ans = answersMap[q.id] || { text: "", ocrConfidence: pageMinConf };
    const { result, piiRedactions } = await gradeSingleQuestionPiiSafe(
      q,
      {
        ...ans,
        ocrConfidence: ans.ocrConfidence ?? pageMinConf,
      },
      rollNumber,
      studentName
    );
    totalPiiRedactions += piiRedactions;
    questionResults.push(result);
  }

  const totalMax = exam.questions.reduce((acc, q) => acc + q.maxMarks, 0);
  const totalAwarded = Number(
    questionResults.reduce((acc, q) => acc + q.awardedMarks, 0).toFixed(2)
  );
  const avgQConf =
    questionResults.length > 0
      ? questionResults.reduce((acc, q) => acc + q.confidence, 0) / questionResults.length
      : pageMinConf;
  const overallConfidence = Number(Math.min(pageMinConf, avgQConf).toFixed(4));
  const anyPageFlagged = scannedPages.some((p) => p.needsHumanReview);
  const needsHumanReview =
    anyPageFlagged ||
    overallConfidence < CONFIDENCE_THRESHOLD ||
    questionResults.some((q) => q.needsHumanReview);

  const newSubmission: StudentSubmission = {
    id: `sub-${Date.now()}`,
    examId: exam.id,
    studentName,
    rollNumber,
    submittedAt: new Date().toISOString(),
    totalAwarded,
    totalMax,
    percentage: Number(((totalAwarded / Math.max(1, totalMax)) * 100).toFixed(1)),
    overallConfidence,
    needsHumanReview,
    reviewStatus: needsHumanReview ? "needs_review" : "auto_verified",
    scannedPages,
    questionResults,
  };

  const persisted = await insertSubmissionInDb(newSubmission, user.id);
  recordSubmissionTrainingSamples(persisted, exam, false).catch(() => undefined);

  return NextResponse.json({
    submission: persisted,
    piiProtection: {
      rollNumberMasked: true,
      maskedRollToken,
      ocrRedactionsApplied: totalPiiRedactions,
    },
  });
}
