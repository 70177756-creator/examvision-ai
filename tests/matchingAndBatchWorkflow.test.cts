const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { NextRequest } = require("next/server");
const { sql } = require("drizzle-orm");
const sharp = require("sharp");

for (const key of Object.keys(process.env)) {
  if (
    /EXAMVISION_ENV|STORE_ID|DATABASE_URL|POSTGRES_URL|VERCEL|READ_WRITE_TOKEN|API_KEY|^RATE_|^GRADING_|^NVIDIA_/.test(
      key,
    )
  ) {
    delete process.env[key];
  }
}

Object.assign(process.env, {
  NODE_ENV: "test",
  AUTH_SECRET: crypto.randomUUID(),
  PII_MASK_SALT: crypto.randomUUID(),
  NVIDIA_API_KEY: "nvapi-synthetic-workflow",
  EXAMVISION_PRIVATE_READ_WRITE_TOKEN: "fake",
  GRADING_VERIFICATION_MODE: "off",
  GRADING_MAX_REPAIR_ATTEMPTS: "0",
  RATE_GRADE: "400",
  RATE_UPLOAD: "400",
  RATE_SCAN: "400",
  RATE_EXTRACT: "400",
});

let token, tokenA, tokenB, db;
require("next/headers").cookies = async () => ({
  get: () => (token ? { value: token } : undefined),
});

const { getDbConnection } = require("../src/db");
const { signSessionToken } = require("../src/lib/auth");
const {
  fetchExamByIdFromDb,
  fetchSubmissionByIdFromDb,
  fetchAllSubmissionsFromDb,
} = require("../src/lib/dbQueries");
const {
  assembleDraft,
  generateDraftRubric,
} = require("../src/lib/draftMatching");
const { validateRubric } = require("../src/lib/rubricValidation");
const { parsePage } = require("../src/lib/draftContracts");
const { combineConfirmedSegments } = require("../src/lib/answerMapping");

const draftsRoute = require("../src/app/api/drafts/route");
const filesRoute = require("../src/app/api/files/[id]/route");
const scanRoute = require("../src/app/api/scan/route");
const ocrRoute = require("../src/app/api/scan/pages/[pageId]/ocr/route");
const answersRoute = require("../src/app/api/scan/pages/[pageId]/answers/route");
const gradeRoute = require("../src/app/api/grade/route");
const stateRoute = require("../src/app/api/state/route");

const base = "https://example.test";
const fixturesDir = path.join(process.cwd(), "tests", "fixtures");
const questionPaperBytes = fs.readFileSync(
  path.join(fixturesDir, "ExamVision_Question_Paper.pdf"),
);
const officialSolutionBytes = fs.readFileSync(
  path.join(fixturesDir, "ExamVision_Official_Solution_Rubric.pdf"),
);
const studentAnswerPdfBytes = fs.readFileSync(
  path.join(fixturesDir, "ExamVision_Sample_Student_Answers.pdf"),
);

// Exact EV-001 Question Paper extracted items (matches real production NVIDIA extraction shape,
// including single-question headings placed inside sectionId that previously broke matching)
const EV001_PAPER_ITEMS = [
  {
    sectionId: "Question 1",
    questionNumber: "1",
    subQuestionNumber: null,
    questionText:
      "(a) Which learning paradigm uses labeled training examples? A. Unsupervised learning B. Supervised learning C. Reinforcement learning D. Clustering\n" +
      "(b) Which Python data type is mutable? A. tuple B. str C. list D. int\n" +
      "(c) Which metric equals TP / (TP + FP)? A. Recall B. Accuracy C. Precision D. Specificity\n" +
      "(d) Overfitting means a model: A. Performs well on training data but poorly on unseen data B. Always has high bias C. Needs no validation D. Cannot learn patterns",
    questionType: "MCQ",
    maxMarks: 4,
    optionalGroup: null,
    options: [
      "A. Unsupervised learning",
      "B. Supervised learning",
      "C. Reinforcement learning",
      "D. Clustering",
    ],
    equations: ["TP / (TP + FP)"],
    tables: [],
    diagrams: [],
    evidence: "Question 1 - Multiple Choice (4 marks)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Question 2",
    questionNumber: "2",
    subQuestionNumber: null,
    questionText:
      "Define supervised learning and state one classification application.",
    questionType: "SHORT_ANSWER",
    maxMarks: 3,
    optionalGroup: null,
    options: [],
    equations: [],
    tables: [],
    diagrams: [],
    evidence: "Question 2 - Short answer (3 marks)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Question 3",
    questionNumber: "3",
    subQuestionNumber: null,
    questionText:
      "Define precision and recall, write the formula for each, and explain in one sentence when recall is especially important.",
    questionType: "SHORT_ANSWER",
    maxMarks: 4,
    optionalGroup: null,
    options: [],
    equations: [],
    tables: [],
    diagrams: [],
    evidence: "Question 3 - Concepts (4 marks)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Question 4",
    questionNumber: "4",
    subQuestionNumber: null,
    questionText:
      "A binary classifier yields TP = 30, FP = 10, FN = 5, TN = 55. Calculate (i) accuracy as a percentage, (ii) precision as a percentage, and (iii) recall as a percentage. Show formulas and steps. Round to two decimal places.",
    questionType: "MATH",
    maxMarks: 5,
    optionalGroup: null,
    options: [],
    equations: ["TP = 30, FP = 10, FN = 5, TN = 55"],
    tables: [],
    diagrams: [],
    evidence: "Question 4 - Numerical problem (5 marks)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Question 5",
    questionNumber: "5",
    subQuestionNumber: null,
    questionText:
      'Write Python-like pseudocode for a function predict_label(score) that returns "Pass" when score is at least 50 and "Fail" otherwise. Include a function definition, condition, and both return outcomes.',
    questionType: "PROGRAMMING",
    maxMarks: 4,
    optionalGroup: null,
    options: [],
    equations: [],
    tables: [],
    diagrams: [],
    evidence: "Question 5 - Python pseudocode (4 marks)",
    uncertain: false,
    continuation: false,
  },
];

// Exact EV-001 Official Solution extracted items (5-item parent shape)
const EV001_SOLUTION_ITEMS_5 = [
  {
    sectionId: "Q1 - MCQs (4 marks)",
    questionNumber: "1",
    subQuestionNumber: null,
    officialAnswer:
      "(a) B - Supervised learning; (b) C - list; (c) C - Precision; (d) A - Strong training performance but weak generalization.",
    solutionSteps: [
      "(a) B - Supervised learning",
      "(b) C - list",
      "(c) C - Precision",
      "(d) A - Strong training performance but weak generalization",
    ],
    criteria: [
      { description: "(a) B - Supervised learning", marks: 1, partialRule: null },
      { description: "(b) C - list", marks: 1, partialRule: null },
      { description: "(c) C - Precision", marks: 1, partialRule: null },
      {
        description: "(d) A - Strong training performance but weak generalization",
        marks: 1,
        partialRule: null,
      },
    ],
    evidence: "Q1 - MCQs (4 marks)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Q2 - Supervised learning (3 marks)",
    questionNumber: "2",
    subQuestionNumber: null,
    officialAnswer:
      "A machine-learning method that learns from labeled input-output examples; application e.g. email spam filtering, disease classification, or fraud detection.",
    solutionSteps: [
      "Definition: learns from labeled input-output examples",
      "Application: email spam filtering, disease classification, or fraud detection",
    ],
    criteria: [
      {
        description: "Learns from labeled input-output data",
        marks: 1,
        partialRule: null,
      },
      {
        description: "Learns a mapping or prediction from examples",
        marks: 1,
        partialRule: null,
      },
      {
        description: "One valid classification application (e.g. spam filtering, disease classification, fraud detection)",
        marks: 1,
        partialRule: null,
      },
    ],
    evidence: "Q2 - Supervised learning (3 marks)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Q3 - Precision and recall (4 marks)",
    questionNumber: "3",
    subQuestionNumber: null,
    officialAnswer:
      "Precision = TP / (TP + FP), proportion of predicted positives that truly are positive. Recall = TP / (TP + FN), proportion of actual positives correctly detected. Recall is important when missing a positive case is costly, e.g. medical screening.",
    solutionSteps: [
      "Precision = TP / (TP + FP)",
      "Recall = TP / (TP + FN)",
      "Recall matters when missing a positive case is costly, e.g. medical screening",
    ],
    criteria: [
      {
        description: "Precision formula TP / (TP + FP) and meaning",
        marks: 1.5,
        partialRule: "1 for correct formula, 0.5 for meaning",
      },
      {
        description: "Recall formula TP / (TP + FN) and meaning",
        marks: 1.5,
        partialRule: "1 for correct formula, 0.5 for meaning",
      },
      {
        description: "Explains when recall is important (e.g. medical screening)",
        marks: 1,
        partialRule: null,
      },
    ],
    evidence: "Q3 - Precision and recall (4 marks)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Q4 - Numerical (5 marks)",
    questionNumber: "4",
    subQuestionNumber: null,
    officialAnswer:
      "Total = 100. Accuracy = 85.00%. Precision = 75.00%. Recall = 85.71%.",
    solutionSteps: [
      "Total = 30 + 10 + 5 + 55 = 100",
      "Accuracy = (TP + TN) / (TP + FP + FN + TN) = 85 / 100 = 85.00%",
      "Precision = TP / (TP + FP) = 30 / 40 = 75.00%",
      "Recall = TP / (TP + FN) = 30 / 35 = 85.71%",
    ],
    criteria: [
      {
        description: "Accuracy equation/working and 85.00% result",
        marks: 2,
        partialRule: "correct equation/working 1, result 1",
      },
      {
        description: "Precision = 30 / 40 = 75.00%",
        marks: 1,
        partialRule: null,
      },
      {
        description: "Recall denominator/formula TP / (TP + FN) and 85.71% result",
        marks: 2,
        partialRule: "correct denominator/formula 1, result 1",
      },
    ],
    evidence: "Q4 - Numerical (5 marks)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Q5 - Python pseudocode (4 marks)",
    questionNumber: "5",
    subQuestionNumber: null,
    officialAnswer:
      'def predict_label(score):\n  if score >= 50:\n    return "Pass"\n  else:\n    return "Fail"',
    solutionSteps: [
      "def predict_label(score):",
      "if score >= 50: return 'Pass'",
      "else: return 'Fail'",
    ],
    criteria: [
      {
        description: "Valid function definition and parameter predict_label(score)",
        marks: 1,
        partialRule: null,
      },
      {
        description: "Threshold comparison using >= 50",
        marks: 1,
        partialRule: null,
      },
      {
        description: 'Correct "Pass" return outcome',
        marks: 1,
        partialRule: null,
      },
      {
        description: 'Correct "Fail" / else return outcome',
        marks: 1,
        partialRule: null,
      },
    ],
    evidence: "Q5 - Python pseudocode (4 marks)",
    uncertain: false,
    continuation: false,
  },
];

// 8-item subpart shape (reproducing Neon draft 56734cfa where Q1 extracted 4 child subparts (a)..(d))
const EV001_SOLUTION_ITEMS_8 = [
  {
    sectionId: "Q1 - MCQs (4 marks)",
    questionNumber: "1",
    subQuestionNumber: "a",
    officialAnswer: "B - Supervised learning",
    solutionSteps: [],
    criteria: [{ description: "B - Supervised learning", marks: 1, partialRule: null }],
    evidence: "(a) B - Supervised learning (1)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Q1 - MCQs (4 marks)",
    questionNumber: "1",
    subQuestionNumber: "b",
    officialAnswer: "C - list",
    solutionSteps: [],
    criteria: [{ description: "C - list", marks: 1, partialRule: null }],
    evidence: "(b) C - list (1)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Q1 - MCQs (4 marks)",
    questionNumber: "1",
    subQuestionNumber: "c",
    officialAnswer: "C - Precision",
    solutionSteps: [],
    criteria: [{ description: "C - Precision", marks: 1, partialRule: null }],
    evidence: "(c) C - Precision (1)",
    uncertain: false,
    continuation: false,
  },
  {
    sectionId: "Q1 - MCQs (4 marks)",
    questionNumber: "1",
    subQuestionNumber: "d",
    officialAnswer: "A - Strong training performance but weak generalization",
    solutionSteps: [],
    criteria: [
      {
        description: "A - Strong training performance but weak generalization",
        marks: 1,
        partialRule: null,
      },
    ],
    evidence: "(d) A - Strong training performance",
    uncertain: false,
    continuation: false,
  },
  ...EV001_SOLUTION_ITEMS_5.slice(1),
];

let fetchHandler = null;
const fetchCalls = [];
global.fetch = async (url, init) => {
  assert.equal(url, "https://integrate.api.nvidia.com/v1/chat/completions");
  const parsedBody = init?.body ? JSON.parse(init.body) : {};
  fetchCalls.push(parsedBody);
  if (!fetchHandler) {
    throw new Error("Unexpected NVIDIA fetch without fetchHandler configured");
  }
  return fetchHandler(parsedBody, url, init);
};

before(async () => {
  ({ db } = await getDbConnection());
  assert.equal((await getDbConnection()).driver, "pglite-postgresql");
  for (const id of ["teacher-a", "teacher-b"]) {
    await db.execute(
      sql`insert into users(id,name,email,password_hash) values (${id},${id},${id + "@school.test"},'disabled')`,
    );
  }
  [tokenA, tokenB] = await Promise.all(
    ["teacher-a", "teacher-b"].map((id) =>
      signSessionToken({
        id,
        name: id,
        email: id + "@school.test",
        role: "teacher",
        department: "CS",
      }),
    ),
  );
  token = tokenA;
});

after(async () => {
  await db?.$client.close();
});

function draftReq(body, id = "", idempotencyKey) {
  const isForm = body instanceof FormData;
  return (body ? draftsRoute.POST : draftsRoute.GET)(
    new NextRequest(base + "/api/drafts" + (id ? "?id=" + id : ""), {
      method: body ? "POST" : "GET",
      headers: {
        origin: base,
        ...(isForm ? {} : body ? { "content-type": "application/json" } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      ...(body ? { body: isForm ? body : JSON.stringify(body) } : {}),
    }),
  );
}

async function draftOk(body, id = "", idempotencyKey) {
  const r = await draftReq(body, id, idempotencyKey);
  assert.equal(r.status, 200, `Expected 200 on /api/drafts, got ${r.status}`);
  return r.json();
}

function jsonReq(handler, urlPath, body, method = "POST", ctxParams, idempotencyKey) {
  const req = new NextRequest(base + urlPath, {
    method,
    headers: {
      origin: base,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return ctxParams ? handler(req, { params: Promise.resolve(ctxParams) }) : handler(req);
}

// Helper to build valid grounded LLM grading JSON for any question based on desired per-criterion scores
function buildGroundedGradingJson(questionPromptPayload, desiredScores, studentText) {
  // Parse criterion IDs from the grading prompt
  const matches = [...questionPromptPayload.matchAll(/"criterionId"\s*:\s*"([^"]+)"|"id"\s*:\s*"([^"]+)"/g)];
  const ids = [];
  for (const m of matches) {
    const id = m[1] || m[2];
    if (id && !ids.includes(id)) ids.push(id);
  }
  return null;
}

function makeCriterionGraderResponse(question, scores, quotes) {
  const criteriaResults = question.rubricCriteria.map((c, idx) => {
    const awarded = scores[idx] ?? 0;
    const max = c.weight;
    const status =
      awarded >= max
        ? "satisfied"
        : awarded > 0
          ? "partially_satisfied"
          : "incorrect";
    return {
      criterionId: c.id,
      awardedMarks: awarded,
      status,
      studentEvidence: awarded > 0 ? quotes[idx] : quotes[idx] || "",
      evidenceType: awarded > 0 ? "direct_textual" : "missing",
      segmentId: "seg-1",
      explanation:
        awarded >= max
          ? `Satisfies ${c.description}.`
          : `Missing or incorrect for ${c.description}.`,
    };
  });
  const deductions = [];
  const mistakes = [];
  question.rubricCriteria.forEach((c, idx) => {
    const awarded = scores[idx] ?? 0;
    const deducted = Number((c.weight - awarded).toFixed(3));
    if (deducted > 0) {
      deductions.push({
        criterionId: c.id,
        marksDeducted: deducted,
        reason: `Incomplete or incorrect response for ${c.description}`,
        studentEvidence: quotes[idx] || "",
        expectedAnswerOrStep: c.description,
        correction: `Provide ${c.description}`,
      });
      mistakes.push({
        mistakeType: "conceptual_error",
        description: `Error on ${c.description}`,
        evidence: quotes[idx] || "",
        correction: `Review ${c.description}`,
        relatedCriterionIds: [c.id],
      });
    }
  });
  return {
    criteriaResults,
    strengths: ["Evaluated against approved EV-001 rubric"],
    mistakes,
    deductions,
    feedback: "Criterion-grounded evaluation complete.",
    needsHumanReview: false,
    reviewReasons: [],
  };
}

let sharedApprovedExam = null;
let sharedDraftAfterV1 = null;
let sharedStudentSubmissionIds = [];

test("Items 1-6, 19, 22: EV-001 PDF upload, failed-extraction retry, 5/5 automatic matching (both 5-item and 8-subpart shapes), source-grounded rubric generation, refresh persistence, and immutable v1 approval", async () => {
  token = tokenA;

  // Create draft
  let draft = await draftOk({
    action: "create",
    details: {
      title: "TEST PACK EV-001 Midterm",
      subject: "Introduction to AI and Python",
      className: "BS-RAI-5",
      instructions: "Answer all five questions.",
      totalMarks: 20,
    },
  });

  // 1. Upload synthetic question paper PDF (1 page) + duplicate upload prevention check (Item 21)
  const paperForm = () => {
    const f = new FormData();
    f.set("id", draft.examDraftId);
    f.set("revision", String(draft.revision));
    f.set("role", "paper");
    f.set(
      "file",
      new Blob([questionPaperBytes], { type: "application/pdf" }),
      "ExamVision_Question_Paper.pdf",
    );
    return f;
  };
  draft = await draftOk(paperForm());
  const revAfterPaper = draft.revision;
  // Duplicate identical upload does not duplicate pages or bump revision
  const dupPaper = new FormData();
  dupPaper.set("id", draft.examDraftId);
  dupPaper.set("revision", String(draft.revision));
  dupPaper.set("role", "paper");
  dupPaper.set(
    "file",
    new Blob([questionPaperBytes], { type: "application/pdf" }),
    "ExamVision_Question_Paper.pdf",
  );
  const afterDup = await draftOk(dupPaper);
  assert.equal(afterDup.revision, revAfterPaper);
  assert.equal(afterDup.pages.filter((p) => p.role === "paper").length, 1);

  // 2. Upload synthetic official solution PDF (2 pages: Page 1 Q1..Q5, Page 2 summary "total 20.")
  const solForm = new FormData();
  solForm.set("id", draft.examDraftId);
  solForm.set("revision", String(draft.revision));
  solForm.set("role", "solution");
  solForm.set(
    "file",
    new Blob([officialSolutionBytes], { type: "application/pdf" }),
    "ExamVision_Official_Solution_Rubric.pdf",
  );
  draft = await draftOk(solForm);
  assert.equal(draft.pages.length, 3); // 1 paper + 2 solution pages

  // 22. Simulate failed extraction (timeout) on paper page 1, verify clean failure & retry recovery
  let failOnce = true;
  fetchHandler = async () => {
    if (failOnce) {
      failOnce = false;
      throw new DOMException("Simulated extraction timeout", "AbortError");
    }
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              instructions: ["Answer all five questions."],
              warnings: [],
              unreadable: false,
              items: EV001_PAPER_ITEMS,
            }),
          },
        },
      ],
    });
  };

  const paperPage = draft.pages.find((p) => p.role === "paper");
  draft = await draftOk({
    id: draft.examDraftId,
    revision: draft.revision,
    action: "extract",
    pageId: paperPage.id,
  });
  assert.equal(draft.pages.find((p) => p.id === paperPage.id).state, "failed");
  assert.equal(draft.complete, false);

  // Retry failed paper page -> succeeds
  draft = await draftOk({
    id: draft.examDraftId,
    revision: draft.revision,
    action: "extract",
    pageId: paperPage.id,
    retry: true,
  });
  assert.equal(draft.pages.find((p) => p.id === paperPage.id).state, "done");

  // 3. Extract Official Solution Page 1 (8-subpart shape first to prove Q1(a)..(d) consolidation!) and Page 2 (summary-only local extraction)
  fetchHandler = async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              instructions: ["Max marks: 20"],
              warnings: [],
              unreadable: false,
              items: EV001_SOLUTION_ITEMS_8,
            }),
          },
        },
      ],
    });

  const solPages = draft.pages.filter((p) => p.role === "solution");
  const callsBeforeSolPage2 = fetchCalls.length;
  draft = await draftOk({
    id: draft.examDraftId,
    revision: draft.revision,
    action: "extract",
    pageId: solPages[0].id,
  });
  const callsAfterSolPage1 = fetchCalls.length;
  assert.equal(callsAfterSolPage1, callsBeforeSolPage2 + 1);

  // Solution Page 2 is summary-only ("total 20.") — must complete without dispatching an AI call
  draft = await draftOk({
    id: draft.examDraftId,
    revision: draft.revision,
    action: "extract",
    pageId: solPages[1].id,
  });
  assert.equal(fetchCalls.length, callsAfterSolPage1);
  assert.equal(draft.complete, true);

  // 4. Verify ALL 5 questions match automatically (Q1->Sol1 .. Q5->Sol5) and 0 solutions are marked unused!
  assert.equal(draft.questions.length, 5);
  assert.equal(draft.solutions.length, 5);
  assert.equal(draft.unmatchedSolutions.length, 0);

  for (let i = 0; i < 5; i++) {
    const q = draft.questions[i];
    assert.equal(q.questionNumber, String(i + 1));
    assert.equal(q.matchedSolutionNumber, String(i + 1));
    assert.equal(q.matchingStatus, "matched");
    assert.equal(q.matchDetailStatus, "matched_complete");
    assert.ok(q.matchConfidence >= 0.9);
    assert.ok(q.officialAnswer && q.officialAnswer.length > 5);
    assert.ok(q.proposedCriteria.length >= 1);
    assert.deepEqual(q.missingFields, []);
  }

  // Also verify 5-item direct parent solution shape matches 5/5 identically
  const fiveItemView = assembleDraft("synthetic-5-shape", 1, {
    details: draft.details,
    edits: [],
    pages: [
      {
        id: crypto.randomUUID(),
        role: "paper",
        page: 1,
        filePage: 1,
        state: "done",
        extracted: parsePage(
          "paper",
          JSON.stringify({
            instructions: [],
            warnings: [],
            unreadable: false,
            items: EV001_PAPER_ITEMS,
          }),
        ),
      },
      {
        id: crypto.randomUUID(),
        role: "solution",
        page: 1,
        filePage: 1,
        state: "done",
        extracted: parsePage(
          "solution",
          JSON.stringify({
            instructions: [],
            warnings: [],
            unreadable: false,
            items: EV001_SOLUTION_ITEMS_5,
          }),
        ),
      },
    ],
  });
  assert.equal(fiveItemView.unmatchedSolutions.length, 0);
  assert.deepEqual(
    fiveItemView.questions.map((q) => q.matchedSolutionNumber),
    ["1", "2", "3", "4", "5"],
  );

  // 5. Verify automatic source-grounded rubric generation: 5 of 5 questions ready!
  const { rubric, inferredTotalMarks } = generateDraftRubric(draft);
  assert.equal(inferredTotalMarks, 20);
  assert.equal(rubric.length, 5);
  assert.equal(rubric[2].increment, 0.5); // Q3 has 1.5-mark criteria & 0.5 partial rule
  assert.ok(rubric[3].criteria[0].requiredUnits.includes("%")); // Q4 percentage unit preserved

  const issuesBeforeGlobalSignOff = validateRubric(draft, rubric);
  const readyQuestions = rubric.filter(
    (r) => !issuesBeforeGlobalSignOff.some((iss) => iss.questionId === r.questionId),
  );
  assert.equal(readyQuestions.length, 5, "Expected 5 of 5 questions ready automatically");

  // Save draft rubric & reload (Item 19 & 20)
  draft = await draftOk({
    id: draft.examDraftId,
    revision: draft.revision,
    action: "rubric",
    reviewed: true,
    rubric,
  });
  const reloadedDraft = await draftOk(undefined, draft.examDraftId);
  assert.equal(reloadedDraft.rubric.length, 5);
  assert.equal(reloadedDraft.reviewed, true);

  // Validate -> 0 issues
  draft = await draftOk({
    id: draft.examDraftId,
    revision: draft.revision,
    action: "validate",
  });
  assert.deepEqual(draft.issues, []);

  // 6. Approve marking scheme ONCE -> locks question paper, official solution, and rubric v1
  draft = await draftOk({
    id: draft.examDraftId,
    revision: draft.revision,
    action: "approve",
    confirm: true,
  });
  assert.equal(draft.lifecycle, "approved");
  assert.equal(draft.approval.version, 1);
  assert.ok(draft.approvedExamId);

  const exam = await fetchExamByIdFromDb(draft.approvedExamId, "teacher-a");
  assert.ok(exam);
  assert.equal(exam.totalMarks, 20);
  assert.equal(exam.questions.length, 5);
  assert.equal(exam.approval.version, 1);
  assert.ok(exam.approval.questionPaperDocumentId);
  assert.ok(exam.approval.officialSolutionDocumentId);

  // Verify locked private documents remain accessible to owning teacher via /api/files/[id]
  const paperFileRes = await filesRoute.GET(
    new NextRequest(`${base}/api/files/${exam.approval.questionPaperDocumentId}`),
    { params: Promise.resolve({ id: exam.approval.questionPaperDocumentId }) },
  );
  assert.equal(paperFileRes.status, 200);
  assert.equal(paperFileRes.headers.get("content-type"), "application/pdf");

  sharedApprovedExam = exam;
  sharedDraftAfterV1 = draft;
});

test("Items 7-13, 21, 24, 25, 27: Batch grade 3 student papers (PDF + PNG + WebP) against locked rubric v1 without re-uploading solution, hide final grades until approval, enforce audit trail & lock, recover partial grading failure, and preserve v1 results when rubric v2 is created", async () => {
  token = tokenA;
  const exam = sharedApprovedExam;
  assert.ok(exam, "Approved exam v1 must exist");

  // Prepare 3 distinct student uploads:
  // Student 1: ExamVision_Sample_Student_Answers.pdf (TEST-STUDENT-001, expected 13.5 / 20)
  // Student 2: PNG answer sheet (TEST-STUDENT-002, expected 20 / 20)
  // Student 3: WebP answer sheet (TEST-STUDENT-003, expected 9 / 20, with partial-grading failure recovery on Q3!)
  const pngStudent2 = await sharp(
    Buffer.from(
      '<svg width="800" height="600"><rect width="100%" height="100%" fill="white"/><text x="32" y="80" font-size="24" fill="black">Candidate TEST-STUDENT-002 Full Solutions</text></svg>',
    ),
  )
    .png()
    .toBuffer();

  const webpStudent3 = await sharp(
    Buffer.from(
      '<svg width="800" height="600"><rect width="100%" height="100%" fill="white"/><text x="32" y="80" font-size="24" fill="black">Candidate TEST-STUDENT-003 Partial Solutions</text></svg>',
    ),
  )
    .webp()
    .toBuffer();

  async function uploadStudentFile(bytes, mime, filename, idempotencyKey) {
    const f = new FormData();
    f.set("examId", exam.id);
    f.set("pageNumber", "1");
    f.set("file", new Blob([bytes], { type: mime }), filename);
    const res = await scanRoute.POST(
      new NextRequest(base + "/api/scan", {
        method: "POST",
        headers: {
          origin: base,
          ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
        },
        body: f,
      }),
    );
    assert.equal(res.status, 200, `Upload ${filename} failed: HTTP ${res.status}`);
    return res.json();
  }

  // 7, 24, 25. Upload PDF, PNG, and WebP student papers + verify idempotent duplicate upload prevention (Item 21)
  const idemKey1 = crypto.randomUUID();
  const scan1 = await uploadStudentFile(
    studentAnswerPdfBytes,
    "application/pdf",
    "ExamVision_Sample_Student_Answers.pdf",
    idemKey1,
  );
  const scan1Dup = await uploadStudentFile(
    studentAnswerPdfBytes,
    "application/pdf",
    "ExamVision_Sample_Student_Answers.pdf",
    idemKey1,
  );
  assert.equal(scan1.pages[0].id, scan1Dup.pages[0].id, "Idempotent student upload must not duplicate page");

  const scan2 = await uploadStudentFile(
    pngStudent2,
    "image/png",
    "student_002.png",
    crypto.randomUUID(),
  );
  const scan3 = await uploadStudentFile(
    webpStudent3,
    "image/webp",
    "student_003.webp",
    crypto.randomUUID(),
  );

  assert.equal(scan1.pages.length, 1);
  assert.equal(scan2.pages.length, 1);
  assert.equal(scan3.pages.length, 1);

  // Student answer transcripts (Student 1 uses exact text from ExamVision_Sample_Student_Answers.pdf)
  const studentProfiles = [
    {
      name: "Synthetic Student One",
      roll: "TEST-STUDENT-001",
      scan: scan1,
      ocrAnswers: [
        // Test subpart OCR mapping Q1(a)..(d) -> parent Q1!
        { questionNumber: "Q1", subQuestionNumber: "a", text: "B", ocrConfidence: 0.96 },
        { questionNumber: "Q1", subQuestionNumber: "b", text: "C", ocrConfidence: 0.96 },
        { questionNumber: "Q1", subQuestionNumber: "c", text: "A", ocrConfidence: 0.96 },
        { questionNumber: "Q1", subQuestionNumber: "d", text: "A", ocrConfidence: 0.96 },
        {
          questionNumber: "Question 2",
          text: "Supervised learning means the computer learns from labeled examples, such as images with known categories.",
          ocrConfidence: 0.94,
        },
        {
          questionNumber: "Question 3",
          text: "Precision is TP / (TP + FP). It shows how many predicted positive results are correct. Recall is TP / (TP + FP). It shows how many positives our model finds. Recall matters when screening for disease.",
          ocrConfidence: 0.93,
        },
        {
          questionNumber: "Question 4",
          text: "Total = 30 + 10 + 5 + 55 = 100. Accuracy = (30 + 55) / 100 = 85%. Precision = 30 / (30 + 10) = 75%. Recall = 30 / (30 + 10) = 75%.",
          ocrConfidence: 0.95,
        },
        {
          questionNumber: "Question 5",
          text: 'def predict_label(score):\n  if score > 50:\n    return "Pass"\n  return "Fail"',
          ocrConfidence: 0.95,
        },
      ],
      // Exact QA checklist scores: Q1=3/4, Q2=2/3, Q3=2.5/4, Q4=3/5, Q5=3/4 => 13.5 / 20
      perQuestionScores: [
        [1, 1, 0, 1],
        [1, 1, 0],
        [1.5, 0, 1],
        [2, 1, 0],
        [1, 0, 1, 1],
      ],
      perQuestionQuotes: [
        ["(a) B", "(b) C", "(c) A", "(d) A"],
        ["labeled examples", "learns from labeled examples", ""],
        ["Precision is TP / (TP + FP)", "Recall is TP / (TP + FP)", "screening for disease"],
        ["Accuracy = (30 + 55) / 100 = 85%", "Precision = 30 / (30 + 10) = 75%", "Recall = 30 / (30 + 10) = 75%"],
        ["def predict_label(score):", "if score > 50:", 'return "Pass"', 'return "Fail"'],
      ],
      expectedTotal: 13.5,
      failOnQIndex: -1,
    },
    {
      name: "Synthetic Student Two",
      roll: "TEST-STUDENT-002",
      scan: scan2,
      ocrAnswers: [
        { questionNumber: "1", text: "(a) B (b) C (c) C (d) A", ocrConfidence: 0.97 },
        {
          questionNumber: "2",
          text: "Supervised learning learns a predictive mapping from labeled examples, used in email spam filtering.",
          ocrConfidence: 0.95,
        },
        {
          questionNumber: "3",
          text: "Precision = TP / (TP + FP) true positives over predicted positives. Recall = TP / (TP + FN) detected actual positives. Critical in medical screening.",
          ocrConfidence: 0.96,
        },
        {
          questionNumber: "4",
          text: "Accuracy = 85.00%, Precision = 75.00%, Recall = 30 / 35 = 85.71%.",
          ocrConfidence: 0.97,
        },
        {
          questionNumber: "5",
          text: 'def predict_label(score): if score >= 50: return "Pass" else: return "Fail"',
          ocrConfidence: 0.98,
        },
      ],
      perQuestionScores: [
        [1, 1, 1, 1],
        [1, 1, 1],
        [1.5, 1.5, 1],
        [2, 1, 2],
        [1, 1, 1, 1],
      ],
      perQuestionQuotes: [
        ["(a) B", "(b) C", "(c) C", "(d) A"],
        ["labeled examples", "predictive mapping", "email spam filtering"],
        ["Precision = TP / (TP + FP)", "Recall = TP / (TP + FN)", "medical screening"],
        ["Accuracy = 85.00%", "Precision = 75.00%", "Recall = 30 / 35 = 85.71%"],
        ["def predict_label(score):", "if score >= 50:", 'return "Pass"', 'return "Fail"'],
      ],
      expectedTotal: 20,
      failOnQIndex: -1,
    },
    {
      name: "Synthetic Student Three",
      roll: "TEST-STUDENT-003",
      scan: scan3,
      ocrAnswers: [
        { questionNumber: "1", text: "(a) B (b) C (c) A (d) B", ocrConfidence: 0.91 },
        { questionNumber: "2", text: "Learns from labeled examples for spam filtering.", ocrConfidence: 0.9 },
        { questionNumber: "3", text: "Precision = TP / (TP + FP) predicted positive ratio.", ocrConfidence: 0.9 },
        { questionNumber: "4", text: "Precision = 75%.", ocrConfidence: 0.92 },
        { questionNumber: "5", text: 'def predict_label(score): return "Pass"', ocrConfidence: 0.91 },
      ],
      perQuestionScores: [
        [1, 1, 0, 0],
        [1, 0, 1],
        [1.5, 0, 0],
        [0, 1, 0],
        [1, 0, 1, 0],
      ],
      perQuestionQuotes: [
        ["(a) B", "(b) C", "(c) A", "(d) B"],
        ["labeled examples", "", "spam filtering"],
        ["Precision = TP / (TP + FP)", "", ""],
        ["", "Precision = 75%", ""],
        ["def predict_label(score):", "", 'return "Pass"', ""],
      ],
      expectedTotal: 8.5,
      failOnQIndex: 2, // Item 27: Simulate transient failure on Q3, verify Q1 & Q2 preserved & retry completes!
    },
  ];

  for (const student of studentProfiles) {
    const pageRecord = student.scan.pages[0];

    // Run Vision OCR on student page
    fetchHandler = async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                rawTranscript: "Student transcript",
                answers: student.ocrAnswers,
              }),
            },
          },
        ],
      });

    const ocrRes = await jsonReq(
      ocrRoute.POST,
      `/api/scan/pages/${pageRecord.id}/ocr`,
      { examId: exam.id },
      "POST",
      { pageId: pageRecord.id },
    );
    assert.equal(ocrRes.status, 200);
    const ocrPayload = await ocrRes.json();
    const segments = ocrPayload.ocr.segments;
    assert.ok(segments.every((s) => s.mappingStatus === "mapped" && s.questionId));

    // Confirm mapped segments into scan_pages.teacher_answers
    const putAns = await jsonReq(
      answersRoute.PUT,
      `/api/scan/pages/${pageRecord.id}/answers`,
      { examId: exam.id, revision: 0, segments },
      "PUT",
      { pageId: pageRecord.id },
    );
    assert.equal(putAns.status, 200);

    const combined = combineConfirmedSegments(segments);
    const answersPayload = {};
    for (const q of exam.questions) {
      const qSegs = segments.filter((s) => s.questionId === q.id);
      answersPayload[q.id] = {
        text: combined.answers[q.id] ?? "",
        ocrConfidence: 0.94,
        sourcePageIds: [pageRecord.id],
        sourceSegmentIds: qSegs.map((s) => s.segmentId),
      };
    }

    // Start grading run against locked approved rubric v1 (NO solution upload requested!)
    const startRes = await jsonReq(gradeRoute.POST, "/api/grade", {
      examId: exam.id,
      studentName: student.name,
      rollNumber: student.roll,
      scannedPages: [pageRecord],
      answers: answersPayload,
    });
    assert.equal(startRes.status, 202);
    let progress = await startRes.json();
    assert.equal(progress.rubricVersion, exam.approval.digest);
    assert.equal(progress.approval.version, 1);

    let failTriggered = false;
    for (let qIdx = 0; qIdx < exam.questions.length; qIdx++) {
      const eq = exam.questions[qIdx];
      fetchHandler = async () => {
        if (student.failOnQIndex === qIdx && !failTriggered) {
          failTriggered = true;
          return new Response("", { status: 429 });
        }
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify(
                  makeCriterionGraderResponse(
                    eq,
                    student.perQuestionScores[qIdx],
                    student.perQuestionQuotes[qIdx],
                  ),
                ),
              },
            },
          ],
        });
      };

      const stepRes = await jsonReq(gradeRoute.POST, "/api/grade", {
        mode: "step",
        runId: progress.runId,
        revision: progress.revision,
        questionId: eq.id,
      });
      assert.ok([200, 202].includes(stepRes.status));
      progress = await stepRes.json();

      if (student.failOnQIndex === qIdx) {
        // Item 27: Verify Q1 & Q2 completed results remain intact while Q3 failed with rate-limit
        assert.equal(progress.items[0].state, "scored");
        assert.equal(progress.items[1].state, "scored");
        assert.equal(progress.items[qIdx].state, "failed");
        assert.equal(progress.items[qIdx].reason, "PROVIDER_RATE_LIMITED");
        assert.equal(progress.isComplete, false);

        const callsBeforeRetry = fetchCalls.length;
        const retryRes = await jsonReq(gradeRoute.POST, "/api/grade", {
          mode: "retry",
          runId: progress.runId,
          revision: progress.revision,
          questionId: eq.id,
        });
        assert.ok([200, 202].includes(retryRes.status));
        progress = await retryRes.json();
        assert.equal(fetchCalls.length, callsBeforeRetry + 1, "Retry only dispatches failed question");
        assert.equal(progress.items[qIdx].state, "scored");
      }
    }

    assert.equal(progress.isComplete, true);
    assert.ok(progress.submission);
    assert.equal(progress.submission.totalAwarded, student.expectedTotal);
    // 9. Every graded submission MUST enter approval queue (needs_review), NEVER auto_approved!
    assert.equal(progress.submission.reviewStatus, "needs_review");
    assert.equal(progress.submission.rubricVersion, 1);
    assert.equal(progress.submission.rubricDigest, exam.approval.digest);
    sharedStudentSubmissionIds.push(progress.submission.id);
  }

  assert.equal(sharedStudentSubmissionIds.length, 3);

  // 10 & 11. Approve Student 1 (final grade released), leave Student 2 & 3 pending (final grade hidden)
  const sub1 = await fetchSubmissionByIdFromDb(sharedStudentSubmissionIds[0], "teacher-a");
  assert.equal(sub1.totalAwarded, 13.5);
  assert.equal(sub1.percentage, 67.5);
  assert.equal(sub1.reviewStatus, "needs_review");

  const approveSub1Res = await jsonReq(
    stateRoute.PATCH,
    "/api/state",
    {
      action: "update_submission",
      submission: { ...sub1, reviewStatus: "teacher_approved", auditReason: "Verified all 5 criterion deductions against EV-001 checklist" },
    },
    "PATCH",
  );
  assert.equal(approveSub1Res.status, 200);

  const sub1Approved = await fetchSubmissionByIdFromDb(sub1.id, "teacher-a");
  assert.equal(sub1Approved.reviewStatus, "teacher_approved");
  assert.equal(sub1Approved.auditTrail.length, 1);
  assert.equal(sub1Approved.auditTrail[0].action, "approve");

  // Approved paper is locked: modifying without an auditReason MUST fail with HTTP 409!
  const unreasonedEditOnApproved = await jsonReq(
    stateRoute.PATCH,
    "/api/state",
    {
      action: "update_submission",
      submission: { ...sub1Approved, reviewStatus: "needs_review" },
    },
    "PATCH",
  );
  assert.equal(unreasonedEditOnApproved.status, 409);

  // Students 2 and 3 remain unapproved (pending in approval queue -> final grades hidden)
  const sub2 = await fetchSubmissionByIdFromDb(sharedStudentSubmissionIds[1], "teacher-a");
  const sub3 = await fetchSubmissionByIdFromDb(sharedStudentSubmissionIds[2], "teacher-a");
  assert.equal(sub2.reviewStatus, "needs_review");
  assert.equal(sub3.reviewStatus, "needs_review");

  // 12. Override one AI score on Student 2 and verify persistent audit trail
  const overriddenSub2 = structuredClone(sub2);
  overriddenSub2.questionResults[0].awardedMarks = 3; // change Q1 from 4 to 3
  overriddenSub2.questionResults[0].teacherOverridden = true;
  const overrideRes = await jsonReq(
    stateRoute.PATCH,
    "/api/state",
    {
      action: "update_submission",
      submission: { ...overriddenSub2, auditReason: "Student crossed out (c) in margin on physical sheet" },
    },
    "PATCH",
  );
  assert.equal(overrideRes.status, 200);

  const sub2Reloaded = await fetchSubmissionByIdFromDb(sub2.id, "teacher-a");
  assert.equal(sub2Reloaded.totalAwarded, 19);
  assert.equal(sub2Reloaded.reviewStatus, "needs_review"); // Still awaiting final approval!
  assert.ok(
    sub2Reloaded.auditTrail.some(
      (entry) =>
        entry.action === "override" &&
        entry.previousMarks === 4 &&
        entry.newMarks === 3 &&
        /crossed out/.test(entry.reason),
    ),
  );

  // Also verify Reject / Return for Regrade statuses on Student 3
  const rejectSub3Res = await jsonReq(
    stateRoute.PATCH,
    "/api/state",
    {
      action: "update_submission",
      submission: { ...sub3, reviewStatus: "regrade_requested", auditReason: "Requesting fresh re-check on Q4 working" },
    },
    "PATCH",
  );
  assert.equal(rejectSub3Res.status, 200);
  const sub3Reloaded = await fetchSubmissionByIdFromDb(sub3.id, "teacher-a");
  assert.equal(sub3Reloaded.reviewStatus, "regrade_requested");
  assert.equal(sub3Reloaded.auditTrail.at(-1).action, "return_regrade");

  // 13. Create Rubric v2 and verify existing v1 student results remain 100% unchanged!
  let draftV2 = await draftOk({
    id: sharedDraftAfterV1.examDraftId,
    revision: sharedDraftAfterV1.revision,
    action: "revise",
  });
  assert.notEqual(draftV2.lifecycle, "approved");
  const updatedRubric = structuredClone(draftV2.rubric);
  updatedRubric[1].criteria[2].alternatives = [
    "spam detection",
    "medical diagnosis",
    "sentiment classification",
  ];
  draftV2 = await draftOk({
    id: draftV2.examDraftId,
    revision: draftV2.revision,
    action: "rubric",
    reviewed: true,
    rubric: updatedRubric,
  });
  draftV2 = await draftOk({
    id: draftV2.examDraftId,
    revision: draftV2.revision,
    action: "validate",
  });
  assert.deepEqual(draftV2.issues, []);
  draftV2 = await draftOk({
    id: draftV2.examDraftId,
    revision: draftV2.revision,
    action: "approve",
    confirm: true,
  });
  assert.equal(draftV2.approval.version, 2);
  assert.notEqual(draftV2.approval.digest, exam.approval.digest);

  // Verify existing v1 submissions did NOT mutate!
  const allSubsAfterV2 = await fetchAllSubmissionsFromDb("teacher-a");
  for (const id of sharedStudentSubmissionIds) {
    const s = allSubsAfterV2.find((x) => x.id === id);
    assert.ok(s);
    assert.equal(s.rubricVersion, 1);
    assert.equal(s.rubricDigest, exam.approval.digest);
  }
  assert.equal(
    allSubsAfterV2.find((x) => x.id === sub1.id).totalAwarded,
    13.5,
  );
  assert.equal(
    allSubsAfterV2.find((x) => x.id === sub2.id).totalAwarded,
    19,
  );
});

test("Items 14-18, 23, 26: Mismatched numbering, missing solutions, duplicate solutions, ambiguous solutions, manual rematch & automatic rematch action, unreadable handwriting gate, and cross-teacher ownership isolation", async () => {
  token = tokenA;

  // 14. Mismatched numbering: "Question 01" matches "Answer 1", while "Question 9" has no match and is NOT guessed
  const mismatched = assembleDraft(crypto.randomUUID(), 1, {
    details: { title: "Mismatch", subject: "AI", className: "A", instructions: "", totalMarks: 4 },
    edits: [],
    pages: [
      {
        id: crypto.randomUUID(),
        role: "paper",
        page: 1,
        filePage: 1,
        state: "done",
        extracted: parsePage(
          "paper",
          JSON.stringify({
            instructions: [],
            warnings: [],
            unreadable: false,
            items: [
              { ...EV001_PAPER_ITEMS[1], sectionId: "Question 01", questionNumber: "01", maxMarks: 3 },
              { ...EV001_PAPER_ITEMS[2], sectionId: "Question 9", questionNumber: "9", maxMarks: 4 },
            ],
          }),
        ),
      },
      {
        id: crypto.randomUUID(),
        role: "solution",
        page: 1,
        filePage: 1,
        state: "done",
        extracted: parsePage(
          "solution",
          JSON.stringify({
            instructions: [],
            warnings: [],
            unreadable: false,
            items: [
              { ...EV001_SOLUTION_ITEMS_5[1], sectionId: "Answer 1", questionNumber: "1" },
            ],
          }),
        ),
      },
    ],
  });
  assert.equal(mismatched.questions[0].matchDetailStatus, "matched_complete");
  assert.equal(mismatched.questions[0].matchedSolutionNumber, "1");
  // 15. Missing solution on Q9 -> unmatched + missingFields populated + blocks approval
  assert.equal(mismatched.questions[1].matchDetailStatus, "unmatched");
  assert.ok(mismatched.questions[1].missingFields.some((m) => m.field === "Matched solution"));
  const { rubric: misRubric } = generateDraftRubric(mismatched);
  assert.ok(validateRubric({ ...mismatched, reviewed: true }, misRubric).length > 0);

  // 16 & 17. Duplicate & ambiguous solutions -> flagged ambiguous, never guessed
  const duplicateSols = assembleDraft(crypto.randomUUID(), 1, {
    details: { title: "Dup", subject: "AI", className: "A", instructions: "", totalMarks: 3 },
    edits: [],
    pages: [
      {
        id: crypto.randomUUID(),
        role: "paper",
        page: 1,
        filePage: 1,
        state: "done",
        extracted: parsePage(
          "paper",
          JSON.stringify({
            instructions: [],
            warnings: [],
            unreadable: false,
            items: [EV001_PAPER_ITEMS[1]],
          }),
        ),
      },
      {
        id: crypto.randomUUID(),
        role: "solution",
        page: 1,
        filePage: 1,
        state: "done",
        extracted: parsePage(
          "solution",
          JSON.stringify({
            instructions: [],
            warnings: [],
            unreadable: false,
            items: [
              EV001_SOLUTION_ITEMS_5[1],
              { ...EV001_SOLUTION_ITEMS_5[1], officialAnswer: "Alternative duplicate Q2 solution" },
            ],
          }),
        ),
      },
    ],
  });
  assert.equal(duplicateSols.questions[0].matchDetailStatus, "ambiguous");
  assert.equal(duplicateSols.questions[0].matchingSolutionId, null);
  assert.equal(duplicateSols.unmatchedSolutions.length, 2);

  // 18. Manual rematching (action: "match") + clearing + automatic rematching (action: "rematch") via /api/drafts
  const seedId = crypto.randomUUID();
  await db.execute(
    sql`insert into exam_drafts(id,owner_id,data) values(${seedId},'teacher-a',${JSON.stringify({
      details: { title: "Rematch Test", subject: "AI", className: "A", instructions: "", totalMarks: 7 },
      edits: [],
      pages: [
        {
          id: crypto.randomUUID(),
          role: "paper",
          page: 1,
          filePage: 1,
          state: "done",
          extracted: parsePage(
            "paper",
            JSON.stringify({
              instructions: [],
              warnings: [],
              unreadable: false,
              items: [EV001_PAPER_ITEMS[1], EV001_PAPER_ITEMS[2]],
            }),
          ),
        },
        {
          id: crypto.randomUUID(),
          role: "solution",
          page: 1,
          filePage: 1,
          state: "done",
          extracted: parsePage(
            "solution",
            JSON.stringify({
              instructions: [],
              warnings: [],
              unreadable: false,
              items: [EV001_SOLUTION_ITEMS_5[1], EV001_SOLUTION_ITEMS_5[2]],
            }),
          ),
        },
      ],
    })}::jsonb)`,
  );
  let d = await draftOk(undefined, seedId);
  assert.equal(d.unmatchedSolutions.length, 0);
  // Save initial rubric, then clear Q2 match manually -> becomes unmatched
  const initialRubric = generateDraftRubric(d).rubric;
  d = await draftOk({ id: d.examDraftId, revision: d.revision, action: "rubric", reviewed: false, rubric: initialRubric });
  d = await draftOk({
    id: d.examDraftId,
    revision: d.revision,
    action: "match",
    questionId: d.questions[0].questionId,
    solutionId: null,
  });
  assert.equal(d.questions[0].matchingSolutionId, null);
  assert.equal(d.unmatchedSolutions.length, 1);

  // Trigger action: "rematch" -> automatically re-matches and restores rubric readiness!
  d = await draftOk({
    id: d.examDraftId,
    revision: d.revision,
    action: "rematch",
  });
  assert.equal(d.unmatchedSolutions.length, 0);
  assert.equal(d.questions[0].matchDetailStatus, "matched_complete");
  assert.equal(d.rubric[0].criteria.length, 3);

  // 23. Unreadable student handwriting is NEVER fabricated and blocks silent dispatch
  const exam = sharedApprovedExam;
  const blankPng = await sharp({
    create: { width: 400, height: 400, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  const f = new FormData();
  f.set("examId", exam.id);
  f.set("pageNumber", "1");
  f.set("file", new Blob([blankPng], { type: "image/png" }), "unreadable.png");
  const unreadableScan = await (
    await scanRoute.POST(
      new NextRequest(base + "/api/scan", {
        method: "POST",
        headers: { origin: base },
        body: f,
      }),
    )
  ).json();
  const uPage = unreadableScan.pages[0];

  fetchHandler = async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              rawTranscript: "[illegible scribble]",
              answers: [
                {
                  questionNumber: "2",
                  text: "",
                  ocrConfidence: 0.25,
                  uncertain: true,
                  unreadable: true,
                },
              ],
            }),
          },
        },
      ],
    });
  const uOcr = await (
    await jsonReq(
      ocrRoute.POST,
      `/api/scan/pages/${uPage.id}/ocr`,
      { examId: exam.id },
      "POST",
      { pageId: uPage.id },
    )
  ).json();
  assert.equal(uOcr.ocr.segments[0].unreadable, true);
  assert.equal(combineConfirmedSegments(uOcr.ocr.segments).unresolved.length, 1);

  await jsonReq(
    answersRoute.PUT,
    `/api/scan/pages/${uPage.id}/answers`,
    { examId: exam.id, revision: 0, segments: uOcr.ocr.segments },
    "PUT",
    { pageId: uPage.id },
  );
  // Attempting to grade citing an unresolved unreadable segment MUST return 409 Conflict!
  const blockedGrade = await jsonReq(gradeRoute.POST, "/api/grade", {
    examId: exam.id,
    studentName: "Unreadable Paper",
    rollNumber: "UNREAD-001",
    scannedPages: [uPage],
    answers: {
      [exam.questions[1].id]: {
        text: "",
        sourcePageIds: [uPage.id],
        sourceSegmentIds: [uOcr.ocr.segments[0].segmentId],
      },
    },
  });
  assert.equal(blockedGrade.status, 409);

  // 26. Cross-teacher ownership & unauthenticated isolation across drafts, files, scans, state, and grading
  token = null;
  assert.equal((await draftReq(undefined, seedId)).status, 401);
  assert.equal(
    (
      await filesRoute.GET(
        new NextRequest(`${base}/api/files/${exam.approval.questionPaperDocumentId}`),
        { params: Promise.resolve({ id: exam.approval.questionPaperDocumentId }) },
      )
    ).status,
    401,
  );

  token = tokenB;
  assert.equal((await draftReq(undefined, seedId)).status, 404);
  assert.equal(
    (
      await filesRoute.GET(
        new NextRequest(`${base}/api/files/${exam.approval.questionPaperDocumentId}`),
        { params: Promise.resolve({ id: exam.approval.questionPaperDocumentId }) },
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await jsonReq(gradeRoute.POST, "/api/grade", {
        examId: exam.id,
        studentName: "Intruder",
        rollNumber: "X",
        answers: {},
      })
    ).status,
    404,
  );
  const teacherBState = await (
    await stateRoute.GET(new NextRequest(base + "/api/state"))
  ).json();
  assert.equal(teacherBState.exams.length, 0);
  assert.equal(teacherBState.submissions.length, 0);

  token = tokenA;
  const teacherAState = await (
    await stateRoute.GET(new NextRequest(base + "/api/state"))
  ).json();
  assert.ok(teacherAState.exams.length >= 2); // v1 and v2
  assert.equal(teacherAState.submissions.length, 3);
});

if (process.env.EXAMVISION_TEST_CHROME) {
  test("Item 32: Chromium browser verification of EV-001 5/5 match table, rubric approval, exam dashboard, batch uploader, and hidden-final-grade review queue", async () => {
    token = tokenA;
    const { chromium } = require("playwright-core");
    const esbuild = require("esbuild");

    // Seed an extracted 5-question EV-001 draft to verify browser UI auto-matching & approval
    const browserDraftId = crypto.randomUUID();
    await db.execute(
      sql`insert into exam_drafts(id,owner_id,data) values(${browserDraftId},'teacher-a',${JSON.stringify({
        details: {
          title: "Browser EV-001 Exam",
          subject: "Introduction to AI and Python",
          className: "BS-RAI",
          instructions: "Answer all five questions.",
          totalMarks: 20,
        },
        edits: [],
        pages: [
          {
            id: crypto.randomUUID(),
            role: "paper",
            page: 1,
            filePage: 1,
            state: "done",
            extracted: parsePage(
              "paper",
              JSON.stringify({
                instructions: [],
                warnings: [],
                unreadable: false,
                items: EV001_PAPER_ITEMS.map((q, index) => index === 0 ? {
                  ...q,
                  questionText: q.questionText + "\\n\\tCheck the source.",
                } : q),
              }),
            ),
          },
          {
            id: crypto.randomUUID(),
            role: "solution",
            page: 1,
            filePage: 1,
            state: "done",
            extracted: parsePage(
              "solution",
              JSON.stringify({
                instructions: ["Transcribe ONE exam document page into strict JSON"],
                warnings: [],
                unreadable: false,
                items: EV001_SOLUTION_ITEMS_8,
              }),
            ),
          },
        ],
      })}::jsonb)`,
    );

    const bundle = esbuild.buildSync({
      stdin: {
        contents: `
          import { createRoot } from "react-dom/client";
          import { ExamVisionProvider, useExamVision } from "./src/context/ExamVisionContext";
          import { ExamDraftView } from "./src/components/ExamDraftView";
          import { ExamManagerView } from "./src/components/ExamManagerView";
          import { LiveScannerView } from "./src/components/LiveScannerView";
          import { ReviewQueueView } from "./src/components/ReviewQueueView";
          function Harness() {
            const { activeSection, setActiveSection, refreshState } = useExamVision();
            return (
              <div>
                <nav>
                  <button onClick={() => setActiveSection("create-exam")}>NavExams</button>
                  <button onClick={() => setActiveSection("live-scanner")}>NavScanner</button>
                  <button onClick={() => setActiveSection("grading-review")}>NavReview</button>
                </nav>
                <section id="draft-host"><ExamDraftView onClose={() => {}} onScan={async () => {}} onApproved={refreshState} /></section>
                {activeSection === "create-exam" && <ExamManagerView />}
                {activeSection === "live-scanner" && <LiveScannerView />}
                {activeSection === "grading-review" && <ReviewQueueView />}
              </div>
            );
          }
          createRoot(document.querySelector("main")).render(
            <ExamVisionProvider><Harness /></ExamVisionProvider>
          );
        `,
        resolveDir: process.cwd(),
        loader: "tsx",
      },
      bundle: true,
      write: false,
      jsx: "automatic",
      platform: "browser",
    }).outputFiles[0].text;

    const browser = await chromium.launch({
      executablePath: process.env.EXAMVISION_TEST_CHROME,
      headless: true,
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      page.setDefaultTimeout(10000);
      const pageErrors = [];
      const scanPosts = [];
      let gradePosts = 0;
      const ocrPosts = [];
      page.on("pageerror", (e) => pageErrors.push(e.message));
      page.on("dialog", (d) => d.accept());

      await page.route("**/*", async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        if (u.origin !== base) return route.abort();
        if (u.pathname === "/") {
          return route.fulfill({
            contentType: "text/html",
            body: "<main></main><script src='/harness.js'></script>",
          });
        }
        if (u.pathname === "/harness.js") {
          return route.fulfill({
            contentType: "application/javascript",
            body: bundle,
          });
        }
        if (u.pathname === "/api/scan" && req.method() === "POST") {
          const form = await new Response(req.postDataBuffer(), { headers: req.headers() }).formData();
          scanPosts.push({ exam: form.get("examId"), type: form.get("file").type });
        }
        if (u.pathname === "/api/grade" && req.method() === "POST") gradePosts++;
        if (/^\/api\/scan\/pages\/[^/]+\/ocr$/.test(u.pathname)) {
          ocrPosts.push(u.pathname);
          if (ocrPosts.length === 1) {
            return route.fulfill({ status: 503, headers: { "Retry-After": "1" }, json: { code: "provider_unavailable", autoRetry: true } });
          }
          return route.fulfill({ json: { ocrVersion: 1, ocr: { usedVisionApi: true, segments: [{ confidence: 0.32, uncertain: true }] } } });
        }
        if (/^\/api\/scan\/pages\/[^/]+\/answers$/.test(u.pathname))
          return route.fulfill({ json: { teacher_answers_revision: 0, teacher_answers: [] } });
        const routes = {
          "/api/state": stateRoute,
          "/api/drafts": draftsRoute,
          "/api/scan": scanRoute,
          "/api/grade": gradeRoute,
        };
        const handler = u.pathname.startsWith("/api/files/")
          ? filesRoute.GET
          : routes[u.pathname]?.[req.method()];
        if (!handler) return route.fulfill({ status: 204 });
        const res = await handler(
          new NextRequest(req.url(), {
            method: req.method(),
            headers: req.headers(),
            body: req.postDataBuffer() ?? undefined,
          }),
          { params: Promise.resolve({ id: u.pathname.split("/").pop() }) },
        );
        await route.fulfill({
          status: res.status,
          contentType: res.headers.get("content-type") || "application/json",
          body: Buffer.from(await res.arrayBuffer()),
        });
      });

      await page.goto(base + "/");
      const draftHost = page.locator("#draft-host");
      await draftHost.locator("select").first().selectOption(browserDraftId);

      // Verify 5 of 5 questions ready & match table rendered automatically!
      await draftHost.getByRole("status").filter({ hasText: /5 of 5 questions ready/ }).last().waitFor();
      await draftHost.getByRole("columnheader", { name: "Matched solution" }).waitFor();
      assert.equal(
        await draftHost.getByRole("table").getByText("Matched and complete", { exact: true }).count(),
        5,
      );

      assert.equal(await draftHost.getByRole("region", { name: "MCQ preview" }).count(), 1);
      assert.match(await draftHost.locator("#rubric-question-text").inputValue(), /\n {4}Check the source\./);
      await draftHost.getByText("Extracted text preview", { exact: true }).last().click();
      assert.doesNotMatch(await draftHost.innerText(), /Transcribe ONE exam document page/);
      assert.equal(await draftHost.getByText("Technical details", { exact: true }).count(), 0);
      assert.equal(await draftHost.getByRole("navigation", { name: "Questions" }).getByText("Matched and complete", { exact: true }).count(), 5);

      // Re-run automatic matching button works in browser
      await draftHost.getByRole("button", { name: "Re-run automatic matching" }).click();
      await draftHost.getByRole("status").filter({ hasText: /5 of 5 questions ready/ }).last().waitFor();
      await draftHost.getByText(/^Saved \d/).waitFor();
      await page.reload();
      await draftHost.locator("select").first().selectOption(browserDraftId);
      await draftHost.getByText(/^Saved \d/).waitFor();
      assert.equal(await draftHost.getByText("Unsaved changes", { exact: true }).count(), 0);

      // Confirm source review, save & validate, and approve examination
      await draftHost.getByLabel(/I checked all source/).check();
      await draftHost.getByRole("button", { name: "Save and validate marking scheme" }).click();
      await draftHost.getByRole("button", { name: "Approve examination", exact: true }).click();
      await page.getByRole("button", { name: "Confirm approval", exact: true }).click();
      await draftHost.getByText(/Approved rubric version 1/).waitFor();
      await draftHost.getByRole("button", { name: "Upload student papers" }).waitFor();

      // Verify Exam Dashboard in ExamManagerView shows hidden unapproved grades & approved metrics
      await page.getByRole("button", { name: "NavExams" }).click();
      await page.getByRole("button", { name: "TEST PACK EV-001 Midterm v1" }).click();
      await page.getByText("Hidden until teacher approval").first().waitFor();

      // Verify BatchStudentGrader in LiveScannerView
      await page.getByRole("button", { name: "NavScanner" }).click();
      const batch = page.getByRole("region", { name: "Batch student papers" });
      await batch.getByRole("button", { name: "Upload student papers", exact: true }).waitFor();
      const approvedExamSelect = page.getByRole("combobox", { name: "Examination", exact: true });
      await approvedExamSelect.selectOption({ label: "Browser EV-001 Exam · Rubric v1" });
      const approvedExamId = await approvedExamSelect.inputValue();
      const mcq = page.getByRole("region", { name: "Question 1 answer", exact: true });
      await mcq.getByText("Question 1 · MCQ", { exact: true }).waitFor();
      assert.equal(await mcq.getByRole("combobox").count(), 4);
      await mcq.getByText(/Part \(a\) · 1 mark\b/).waitFor();
      await mcq.getByRole("option", { name: "B · Supervised learning", exact: true }).waitFor({state:"attached"});
      const png = await sharp({
        create: { width: 360, height: 480, channels: 3, background: "white" },
      }).png().toBuffer();
      const chooseFiles = page.waitForEvent("filechooser");
      await batch.getByRole("button", { name: "Upload student papers", exact: true }).click();
      await (await chooseFiles).setFiles([
        { name: "browser-synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from(studentAnswerPdfBytes) },
        { name: "browser-synthetic.png", mimeType: "image/png", buffer: png },
      ]);
      await page.getByText(/browser-synthetic.png/).first().waitFor();
      await page.getByText(/1 saved page/).last().waitFor();
      assert.deepEqual(scanPosts, [
        { exam: approvedExamId, type: "application/pdf" },
        { exam: approvedExamId, type: "image/png" },
      ]);
      await page.getByRole("checkbox", { name: /I confirm visible personal headers/ }).check();
      await page.getByRole("button", { name: "Grade Paper", exact: true }).first().click();
      await batch.getByText(/Retrying the saved page/).waitFor();
      await page.getByText("Lowest OCR confidence 32%").waitFor();
      assert.deepEqual(ocrPosts, [ocrPosts[0], ocrPosts[0]]);
      assert.equal(scanPosts.length, 2);
      await page.getByRole("button", { name: "Review handwriting" }).waitFor();
      assert.equal(gradePosts, 0);


      // Verify ReviewQueueView hides unapproved final grades and shows Audit Trail on approved/overridden papers
      await page.getByRole("button", { name: "NavReview" }).click();
      await page.getByText("Final grade hidden until teacher approval").first().waitFor();
      await page.getByText("Approval & Mark-Change Audit Trail").first().waitFor();

      assert.deepEqual(pageErrors, []);
    } finally {
      await browser.close();
    }
  });
}
