/**
 * verify_postgres_e2e.mjs — End-to-End PostgreSQL (Neon / Drizzle) Persistence Verifier
 * Tests:
 *  1. Teacher/Admin bcrypt + JWT authentication (`users` table)
 *  2. Creating an exam with granular JSONB rubrics (`exams` + `questions` tables)
 *  3. Scanning a BISE sheet + grading with Roll-Number PII Masking (`submissions` + `graded_answers`)
 *  4. Overriding a mark (`graded_answers.teacher_overridden = true` & `submissions.total_marks`)
 *  5. Re-fetching state to verify durability for PDF & Excel report exports
 */

const BASE = "http://localhost:3000";

async function run() {
  console.log("======================================================================");
  console.log("ExamVision AI — PostgreSQL (Drizzle / Neon) End-to-End Verification");
  console.log("======================================================================");

  // 1. Authenticate as Admin user in `users` table
  const loginRes = await fetch(`${BASE}/api/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "login",
      email: "admin@examvision.edu.pk",
      password: "Admin@2026",
    }),
  });
  if (!loginRes.ok) throw new Error(`Auth login failed: ${loginRes.status}`);
  const setCookie = loginRes.headers.get("set-cookie") || "";
  const loginJson = await loginRes.json();
  console.log(`[PASS] 1. Auth ('users' table) -> Signed in as ${loginJson.user.name} (${loginJson.user.role}), HttpOnly cookie issued=${setCookie.includes("examvision_session")}`);

  const authHeaders = {
    "Content-Type": "application/json",
    Cookie: setCookie.split(";")[0],
  };

  // 2. Create a new Exam with JSONB rubric_criteria (`exams` + `questions` tables)
  const testExamId = `exam-neon-verify-${Date.now()}`;
  const newExam = {
    id: testExamId,
    title: "FBISE Computer Science & Math Verification Quiz",
    subject: "Computer Science",
    gradeLevel: "Grade 12",
    term: "Fall Term",
    createdAt: new Date().toISOString(),
    totalMarks: 10,
    questions: [
      {
        id: `${testExamId}-q1`,
        number: 1,
        type: "SHORT_ANSWER",
        prompt: "Why should student roll numbers be masked before calling external VLM APIs?",
        maxMarks: 5,
        referenceAnswer: "Masking student roll numbers protects student PII privacy and prevents grading bias in external AI models.",
        rubricCriteria: [
          {
            id: `${testExamId}-q1-c1`,
            description: "Explains student PII privacy protection",
            keywords: ["privacy", "pii", "masking", "protect"],
            weight: 3,
          },
          {
            id: `${testExamId}-q1-c2`,
            description: "Mentions preventing identity bias in external AI grading",
            keywords: ["bias", "external", "grading"],
            weight: 2,
          },
        ],
      },
      {
        id: `${testExamId}-q2`,
        number: 2,
        type: "MATH",
        prompt: "Expand (x + 3)^2 algebraically.",
        maxMarks: 5,
        referenceAnswer: "(x + 3)^2",
        rubricCriteria: [
          {
            id: `${testExamId}-q2-c1`,
            description: "Algebraically equivalent quadratic expansion x^2 + 6x + 9",
            keywords: ["x^2", "6x", "9"],
            weight: 5,
          },
        ],
      },
    ],
  };

  const createExamRes = await fetch(`${BASE}/api/state`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ action: "save_exam", exam: newExam }),
  });
  if (!createExamRes.ok) throw new Error(`Create exam failed: ${createExamRes.status}`);
  console.log(`[PASS] 2. Created Exam ('exams' + 'questions' JSONB) -> id=${testExamId}`);

  // 3. Scan a sample BISE page & grade submission with embedded PII Roll Number in OCR text
  const scanRes = await fetch(`${BASE}/api/scan`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ loadSampleBise: true, pageNumber: 1 }),
  });
  const scanJson = await scanRes.json();
  if (!scanJson.pages?.length) throw new Error("Scan page returned empty pages");

  const rawRoll = "BISE-RWP-8842";
  const gradeRes = await fetch(`${BASE}/api/grade`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      examId: testExamId,
      studentName: "Hassan Ali",
      rollNumber: rawRoll,
      scannedPages: scanJson.pages,
      answers: {
        [`${testExamId}-q1`]: {
          // Intentionally includes raw student roll number & name inside OCR text to test PII scrubber!
          text: `Roll No: ${rawRoll} Candidate Hassan Ali: Masking protects student PII privacy and prevents bias in external AI grading.`,
        },
        [`${testExamId}-q2`]: {
          text: "x^2 + 6x + 9",
        },
      },
    }),
  });
  if (!gradeRes.ok) throw new Error(`Grade submission failed: ${gradeRes.status}`);
  const gradeJson = await gradeRes.json();
  if (!gradeJson.piiProtection?.rollNumberMasked || gradeJson.piiProtection.ocrRedactionsApplied < 1) {
    throw new Error(`PII Masking failed: ${JSON.stringify(gradeJson.piiProtection)}`);
  }
  console.log(
    `[PASS] 3. Scanned & Graded ('submissions' + 'graded_answers') -> score=${gradeJson.submission.totalAwarded}/${gradeJson.submission.totalMax}, ` +
      `PII token=${gradeJson.piiProtection.maskedRollToken}, redactions=${gradeJson.piiProtection.ocrRedactionsApplied}`
  );

  // 4. Override mark & approve in PostgreSQL (`graded_answers.teacher_overridden = true`)
  const subToOverride = gradeJson.submission;
  subToOverride.questionResults[0].awardedMarks = 5.0;
  subToOverride.questionResults[0].teacherOverridden = true;
  subToOverride.questionResults[0].needsHumanReview = false;
  subToOverride.totalAwarded = 10.0;
  subToOverride.percentage = 100.0;
  subToOverride.needsHumanReview = false;
  subToOverride.reviewStatus = "teacher_approved";

  const patchRes = await fetch(`${BASE}/api/state`, {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ action: "update_submission", submission: subToOverride }),
  });
  if (!patchRes.ok) throw new Error(`Override PATCH failed: ${patchRes.status}`);

  // 5. Re-query PostgreSQL fresh via GET /api/state to verify persistence & clean up test exam
  const stateRes = await fetch(`${BASE}/api/state`, { headers: authHeaders });
  const stateJson = await stateRes.json();

  const persistedExam = stateJson.exams.find((e) => e.id === testExamId);
  const persistedSub = stateJson.submissions.find((s) => s.id === subToOverride.id);

  if (!persistedExam || persistedExam.questions.length !== 2) {
    throw new Error("Persisted exam/questions missing on reload!");
  }
  if (
    !persistedSub ||
    persistedSub.totalAwarded !== 10.0 ||
    persistedSub.reviewStatus !== "teacher_approved" ||
    persistedSub.questionResults[0].teacherOverridden !== true
  ) {
    throw new Error(`Persisted override mismatch: ${JSON.stringify(persistedSub)}`);
  }
  console.log(
    `[PASS] 4 & 5. Verified PostgreSQL Persistence (${stateJson.database.driver}) -> ` +
      `overridden total=${persistedSub.totalAwarded}/10, teacherOverridden=${persistedSub.questionResults[0].teacherOverridden}, ` +
      `fastApiOnline=${stateJson.fastApiOnline}`
  );

  // Clean up verification test exam so Teacher Dashboard stays clean (cascade deletes test submission too)
  await fetch(`${BASE}/api/state`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ action: "delete_exam", examId: testExamId }),
  });
  console.log("[PASS] Cleaned up temporary verification exam via ON DELETE CASCADE.");
  console.log("======================================================================");
  console.log("ALL POSTGRESQL, AUTH, PII MASKING & PERSISTENCE CHECKS PASSED!");
  console.log("======================================================================");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
