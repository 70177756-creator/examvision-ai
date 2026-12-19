const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");
const { sql } = require("drizzle-orm");
const live = process.argv.includes("--live-synthetic");
const network = global.fetch;
for (const key of Object.keys(process.env)) {
  if (
    /EXAMVISION_ENV|STORE_ID|DATABASE_URL|POSTGRES_URL|VERCEL|READ_WRITE_TOKEN|API_KEY|^RATE_|^GRADING_|^NVIDIA_/.test(
      key,
    )
  )
    delete process.env[key];
}
Object.assign(process.env, {
  NODE_ENV: "test",
  AUTH_SECRET: crypto.randomUUID(),
  PII_MASK_SALT: crypto.randomUUID(),
  NVIDIA_API_KEY: live
    ? require("dotenv").parse(require("node:fs").readFileSync(".env"))
        .NVIDIA_API_KEY
    : "nvapi-synthetic",
  GRADING_VERIFICATION_MODE: "off",
  GRADING_MAX_REPAIR_ATTEMPTS: "0",
  RATE_GRADE: "100",
});
let token, a, b, db;
require("next/headers").cookies = async () => ({
  get: () => (token ? { value: token } : undefined),
});
const { getDbConnection } = require("../src/db");
const { signSessionToken } = require("../src/lib/auth");
const {
  upsertExamInDb,
  fetchSubmissionByIdFromDb,
} = require("../src/lib/dbQueries");
const grade = require("../src/app/api/grade/route");
const state = require("../src/app/api/state/route");
const calls = [];
let behavior = "ok";
global.fetch = async (url, init) => {
  assert.equal(url, "https://integrate.api.nvidia.com/v1/chat/completions");
  calls.push(JSON.parse(init.body));
  if (live) {
    if (calls.length !== 1) throw Error("One synthetic call only");
    return network(url, init);
  }
  if (behavior === "timeout") throw new DOMException("timeout", "AbortError");
  if (behavior === "busy") return new Response("", { status: 429 });
  const content =
    behavior === "invalid"
      ? "invalid"
      : JSON.stringify({
          criteriaResults: [
            {
              criterionId: "unit",
              awardedMarks: 1,
              status: "satisfied",
              studentEvidence: "metre",
              evidenceType: "direct_textual",
              segmentId: "seg-1",
              explanation: "Correct unit.",
            },
          ],
          strengths: ["Correct SI unit"],
          mistakes: [],
          deductions: [],
          feedback: "Correct.",
          needsHumanReview: false,
          reviewReasons: [],
        });
  return Response.json({ choices: [{ message: { content } }] });
};
const q = {
  id: "q1",
  number: 1,
  type: "SHORT_ANSWER",
  prompt: "Name the SI base unit of length.",
  maxMarks: 1,
  referenceAnswer: "metre",
  rubricCriteria: [
    {
      id: "unit",
      description: "Names the metre as the SI unit of length",
      keywords: ["metre"],
      weight: 1,
    },
  ],
};
function post(body, handler = grade.POST, method = "POST") {
  return handler(
    new NextRequest("https://example.test/api/grade", {
      method,
      headers: {
        origin: "https://example.test",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
}
async function request(body) {
  const response = await post(body);
  assert.ok(response.ok, "HTTP " + response.status);
  return response.json();
}
async function start(roll, examId = "one") {
  return request({
    examId,
    studentName: "Synthetic Candidate",
    rollNumber: roll,
    answers: {
      q1: { text: live ? "metre" : "metre, Synthetic Candidate " + roll },
      q2: { text: "metre" },
      empty: { text: "metre" },
    },
    rubricCriteria: [{ id: "forged", weight: 50 }],
  });
}
function step(run, qid = "q1", mode = "step", extra = {}) {
  return {
    mode,
    runId: run.runId,
    revision: run.revision,
    questionId: qid,
    ...extra,
  };
}
before(async () => {
  ({ db } = await getDbConnection());
  assert.equal((await getDbConnection()).driver, "pglite-postgresql");
  for (const id of ["a", "b"])
    await db.execute(
      sql`insert into users(id,name,email,password_hash) values (${id},${id},${id + "@example.test"},'disabled')`,
    );
  [a, b] = await Promise.all(
    ["a", "b"].map((id) =>
      signSessionToken({
        id,
        name: id,
        email: id + "@example.test",
        role: "teacher",
        department: "",
      }),
    ),
  );
  token = a;
  for (const [id, questions] of [
    ["one", [q]],
    [
      "two",
      [
        { ...q, id: "q2" },
        { ...q, id: "empty", number: 2 },
      ],
    ],
    ["missing", [{ ...q, id: "bad", rubricCriteria: [] }]],
  ]) {
    await upsertExamInDb(
      {
        id,
        questions,
        title: id,
        subject: "Physics",
        gradeLevel: "9",
        term: "test",
        totalMarks: questions.length,
      },
      "a",
    );
  }
  const optionalQuestions = [
    ...Array.from({length:5},(_,i)=>({...q,id:`opt-${i+1}`,number:i+1,optionalGroup:"G",optionalChoose:3})),
    {...q,id:"required",number:6,optionalGroup:null,optionalChoose:undefined,maxMarks:2,rubricCriteria:[{...q.rubricCriteria[0],weight:2}]},
  ];
  await upsertExamInDb({id:"optional",questions:optionalQuestions,title:"Optional synthetic",subject:"Physics",gradeLevel:"9",term:"test",totalMarks:5},"a");
  const draftId=crypto.randomUUID(),seriesId=crypto.randomUUID();
  await db.execute(sql`insert into exam_drafts(id,owner_id,revision,data) values (${draftId},'a',2,'{"lifecycle":"approved"}'::jsonb)`);
  await db.execute(sql`insert into approved_rubrics(exam_id,series_id,draft_id,version,owner_id,payload,digest) values ('optional',${seriesId},${draftId},1,'a','{}'::jsonb,'synthetic-digest')`);
});
after(async () => {
  await db?.$client.close();
});
if (live) {
  test("single synthetic NVIDIA call through grade API", async () => {
    const run = await start("synthetic-001");
    const result = await request(step(run));
    const item = result.items[0];
    console.log(
      JSON.stringify({
        calls: calls.length,
        state: item.state,
        reason: item.reason,
        model: item.result?.gradingEngine,
        awarded: item.result?.awardedMarks,
        review: result.needsHumanReview,
        complete: result.isComplete,
      }),
    );
    assert.equal(result.isComplete, true);
    assert.equal(item.result.awardedMarks, 1);
  });
} else {
  test("unsigned and foreign accounts cannot create, inspect, advance or list another run", async () => {
    const run = await start("private-001");
    token = null;
    assert.equal((await post(step(run))).status, 401);
    token = b;
    assert.equal((await post({ examId: "one" })).status, 404);
    assert.equal((await post(step(run))).status, 404);
    assert.deepEqual(
      (await (await grade.GET(new NextRequest("https://example.test"))).json())
        .runs,
      [],
    );
    token = a;
    assert.equal(calls.length, 0);
  });
  test("NVIDIA validation, masking, duplicate starts and simultaneous steps, database reload", async () => {
    const run = await start("ROLL-9901");
    assert.equal((await start("ROLL-9901")).runId, run.runId);
    await Promise.all([request(step(run)), request(step(run))]);
    const done = await request(step(run));
    assert.equal(done.isComplete, true);
    assert.equal(calls.length, 1);
    assert.doesNotMatch(
      JSON.stringify(calls),
      /Synthetic Candidate|ROLL-9901|forged/,
    );
    const persisted = await fetchSubmissionByIdFromDb(done.submission.id, "a");
    assert.equal(persisted.totalAwarded, 1);
    const ai = persisted.questionResults[0].assessment;
    assert.equal(ai.criteriaResults[0].studentEvidence, "metre");
    assert.equal(ai.deductedMarks, 0);
    assert.equal(ai.rubricVersion, run.rubricVersion);
    assert.ok(ai.modelId);
    assert.equal(
      await fetchSubmissionByIdFromDb(done.submission.id, "b"),
      null,
    );
    const regrade = await request({
      mode: "regrade_question",
      submissionId: persisted.id,
      questionId: "q1",
      editedOcrText: "metre",
    });
    const edited = await request(step(regrade));
    assert.equal(edited.submission.id, persisted.id);
    assert.equal(edited.submission.reviewStatus, "needs_review");
    assert.equal(edited.submission.questionResults[0].extractedText, "metre");
    assert.equal((await request(step(regrade))).submission.totalAwarded, 1);
    assert.equal(calls.length, 2);
    const approval = { ...edited.submission, reviewStatus: "teacher_approved" };
    approval.questionResults[0].assessment = { modelId: "forged" };
    const patch = await post(
      { action: "update_submission", submission: approval },
      state.PATCH,
      "PATCH",
    );
    assert.equal(patch.status, 200);
    const saved = await fetchSubmissionByIdFromDb(persisted.id, "a");
    assert.equal(saved.reviewStatus, "teacher_approved");
    assert.equal(saved.questionResults[0].assessment.modelId, ai.modelId);
  });
  test("approved choose 3 of 5 selection, compulsory questions, excess answer rejection and restored policy", async () => {
    const {fetchExamByIdFromDb}=require("../src/lib/dbQueries");
    const exam=await fetchExamByIdFromDb("optional","a");
    assert.equal(exam.questions.find(x=>x.id==="opt-1").optionalGroup,"G");
    assert.equal(exam.questions.find(x=>x.id==="opt-1").optionalChoose,3);
    const base={examId:"optional",studentName:"Synthetic",rollNumber:"OPT-01",answers:{"opt-1":{text:"metre"},"opt-2":{text:"metre"},"opt-3":{text:"metre"},required:{text:"metre"}}};
    assert.equal((await post(base)).status,409);
    assert.equal((await post({...base,optionalSelections:{G:["opt-1","opt-2"]}})).status,400);
    const excessive={...base,answers:{...base.answers,"opt-4":{text:"extra"}},optionalSelections:{G:["opt-1","opt-2","opt-3"]}};
    assert.equal((await post(excessive)).status,409);
    const accepted={...base,optionalSelections:{G:["opt-1","opt-2","opt-3"]}};
    const run=await request(accepted);
    assert.deepEqual(run.items.map(i=>i.question.id),["opt-1","opt-2","opt-3","required"]);
    assert.equal(run.approval.digest,"synthetic-digest");
    assert.equal(run.rubricVersion,"synthetic-digest");
  });
  test("missing rubric never reaches NVIDIA and explicit teacher marks resolve review", async () => {
    const before = calls.length;
    const run = await request({
      examId: "missing",
      studentName: "Synthetic",
      rollNumber: "ID-102",
      answers: { bad: { text: "metre" } },
    });
    const pending = await request(step(run, "bad"));
    assert.equal(pending.items[0].state, "review");
    assert.equal(pending.needsHumanReview, true);
    assert.equal(pending.submission, undefined);
    assert.equal(
      (await post(step(pending, "bad", "manual", { marks: 2 }))).status,
      400,
    );
    const resolved = await request(
      step(pending, "bad", "manual", { marks: 0.5 }),
    );
    assert.equal(resolved.submission.totalAwarded, 0.5);
    assert.equal(
      resolved.submission.questionResults[0].teacherOverridden,
      true,
    );
    assert.equal(calls.length, before);
  });
  for (const [name, code] of [
    ["invalid", "INVALID_LLM_JSON"],
    ["timeout", "PROVIDER_TIMEOUT"],
  ])
    test(
      name + " response stays unscored and replay does not redispatch",
      async () => {
        behavior = name;
        const run = await start("case-" + name);
        const before = calls.length;
        const result = await request(step(run));
        assert.equal(result.items[0].reason, code);
        assert.equal(result.items[0].result, undefined);
        assert.equal(result.submission, undefined);
        await request(step(result, "q1", "retry"));
        assert.equal(calls.length, before + 1);
        behavior = "ok";
      },
    );
  test("partial failure, resume only rejected question, preserve completed result", async () => {
    const run = await start("case-partial", "two");
    const first = await request(step(run, "q2"));
    behavior = "busy";
    const partial = await request(step(first, "empty"));
    assert.equal(partial.items[1].reason, "PROVIDER_RATE_LIMITED");
    assert.equal(partial.submission, undefined);
    const before = calls.length;
    behavior = "ok";
    const resumed = await request(step(partial, "empty", "retry"));
    assert.equal(resumed.submission.totalAwarded, 2);
    assert.deepEqual(resumed.items[0].result, first.items[0].result);
    assert.equal(calls.length, before + 1);
  });
  test("expired dispatch is not billed twice", async () => {
    const run = await start("expired-02");
    const before = calls.length;
    await db.execute(sql`update grading_runs set updated_at=now()-interval '2 minutes',
      payload=jsonb_set(payload,'{items,0,state}',to_jsonb('running'::text)) where id=${run.runId}`);
    const result = await request(step(run));
    assert.equal(result.items[0].reason, "dispatch_uncertain");
    assert.equal(result.needsHumanReview, true);
    assert.equal(calls.length, before);
  });
  test("rubric change after dispatch blocks publication without losing the outcome", async () => {
    const run = await start("edited-03");
    const before = calls.length;
    const mock = global.fetch;
    global.fetch = async (...args) => {
      await db.execute(sql`update questions set prompt='Edited' where id='q1'`);
      return mock(...args);
    };
    try {
      assert.equal((await post(step(run))).status, 409);
      const saved = await request(step(run, "q1", "status"));
      assert.equal(saved.items[0].state, "scored");
      assert.equal(saved.submission, undefined);
      assert.equal(calls.length, before + 1);
    } finally {
      global.fetch = mock;
      await db.execute(
        sql`update questions set prompt=${q.prompt} where id='q1'`,
      );
    }
  });
  test("ambiguous weights require review and strict verification uses masked data", async () => {
    const question = {
      ...q,
      id: "ambiguous",
      maxMarks: 2,
      rubricCriteria: [{ ...q.rubricCriteria[0], weight: 2 }],
    };
    await upsertExamInDb(
      {
        id: "amb",
        questions: [question],
        title: "test",
        subject: "physics",
        gradeLevel: "9",
        term: "test",
        totalMarks: 2,
      },
      "a",
    );
    const before = calls.length;
    const run = await request({
      examId: "amb",
      studentName: "Ali",
      rollNumber: "ABC-546",
      answers: { ambiguous: { text: "metre Ali ABC-546" } },
    });
    process.env.GRADING_VERIFICATION_MODE = "strict";
    const mock = global.fetch;
    global.fetch = async (...args) => {
      const response = await mock(...args);
      return new Response(
        (await response.text()).replace(
          '"awardedMarks\\":1',
          '"awardedMarks\\":2',
        ),
      );
    };
    try {
      const result = await request(step(run, "ambiguous"));
      assert.equal(result.needsHumanReview, true);
      assert.equal(result.submission.reviewStatus, "needs_review");
      assert.equal(calls.length, before + 2);
      assert.doesNotMatch(
        JSON.stringify(calls.slice(before)),
        /\bAli\b|ABC-546/,
      );
    } finally {
      global.fetch = mock;
      process.env.GRADING_VERIFICATION_MODE = "off";
    }
  });
  test("private page ownership is checked and scan blanks require review", async () => {
    const id = crypto.randomUUID();
    await db.execute(sql`insert into private_documents(id,owner_id,purpose,mime)
      values (${id},'a','scan','image/jpeg')`);
    const page = {
      id: "page",
      pageNumber: 1,
      confidence: 0.92,
      previewDataUrl: "/api/files/" + id,
    };
    const payload = {
      examId: "one",
      studentName: "Mock",
      rollNumber: "SCAN-42",
      answers: { q1: { text: "" } },
      scannedPages: [page],
    };
    const before = calls.length;
    const run = await request(payload);
    const result = await request(step(run));
    assert.equal(result.items[0].reason, "confirm_blank_scan");
    assert.equal(result.items[0].result, undefined);
    await db.execute(
      sql`update private_documents set owner_id='b' where id=${id}`,
    );
    assert.equal((await post(payload)).status, 404);
    assert.equal(calls.length, before);
  });
  test("an explicitly blank typed answer stores deductions and corrective feedback", async () => {
    const before = calls.length;
    const run = await request({
      examId: "one",
      studentName: "Mock",
      rollNumber: "blank-12",
      answers: { q1: { text: "" } },
    });
    const result = await request(step(run));
    const assessment = result.submission.questionResults[0].assessment;
    assert.equal(assessment.awardedMarks, 0);
    assert.equal(assessment.deductedMarks, 1);
    assert.ok(assessment.deductions[0].reason);
    assert.ok(assessment.deductions[0].correction);
    assert.ok(assessment.mistakes[0].description);
    assert.equal(calls.length, before);
  });
  test("G2 rate limit stops dispatch", async () => {
    const run = await start("rate-999");
    const before = calls.length;
    process.env.RATE_GRADE = "1";
    const res = await post(step(run));
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get("retry-after")) > 0);
    assert.equal(calls.length, before);
  });
}
