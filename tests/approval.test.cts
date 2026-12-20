const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");
const { sql } = require("drizzle-orm");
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
  RATE_UPLOAD: "200",
  NVIDIA_API_KEY: "nvapi-synthetic",
  EXAMVISION_PRIVATE_READ_WRITE_TOKEN: "fake",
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
const { upsertExamInDb } = require("../src/lib/dbQueries");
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
});
after(async () => {
  await db?.$client.close();
});
const drafts = require("../src/app/api/drafts/route");
const { parsePage } = require("../src/lib/draftContracts");
const details = {
  title: "Sample",
  subject: "Math",
  className: "A",
  instructions: "",
  totalMarks: 2,
};
const common = {
  questionNumber: "1",
  subQuestionNumber: null,
  sectionId: null,
  evidence: "2 + 2",
  uncertain: false,
  continuation: false,
};
const q = {
  ...common,
  questionText: "What is 2 + 2?",
  questionType: "MATH",
  maxMarks: 2,
  options: [],
  optionalGroup: null,
  equations: ["2 + 2"],
  tables: [],
  diagrams: [],
};
const sol = {
  ...common,
  officialAnswer: "4",
  solutionSteps: ["Add"],
  criteria: [],
};
const output = (...items) => ({
  items,
  instructions: [],
  warnings: [],
  unreadable: false,
});
const page = (role, items, page = 1) => ({
  id: crypto.randomUUID(),
  role,
  page,
  filePage: page,
  state: "done",
  extracted: parsePage(role, JSON.stringify(output(...items))),
});
const base = "https://example.test";
function request(body, id = "", origin = base) {
  const form = body instanceof FormData;
  return (body ? drafts.POST : drafts.GET)(
    new NextRequest(base + "/api/drafts" + (id ? "?id=" + id : ""), {
      method: body ? "POST" : "GET",
      headers: {
        origin,
        ...(form ? {} : { "content-type": "application/json" }),
      },
      body: form ? body : JSON.stringify(body),
    }),
  );
}
async function ok(body, id) {
  const r = await request(body, id);
  assert.equal(r.status, 200);
  return r.json();
}
const ref = (d) => ({ id: d.examDraftId, revision: d.revision });
const { gradeRequest } = require("../src/lib/gradingRuns");
const { fetchExamByIdFromDb } = require("../src/lib/dbQueries");
const { validateRubric } = require("../src/lib/rubricValidation");
const uid = () => crypto.randomUUID();
global.fetch = async () => {
  throw Error("No network in approval tests");
};
async function seed(mode = "normal") {
  const id = uid();
  const pages =
    mode === "failed"
      ? ["paper", "solution"].map((role) => ({
          id: uid(),
          role,
          state: "failed",
          page: 1,
          filePage: 1,
          attempts: 1,
          reason: "Synthetic timeout",
        }))
      : [
          page(
            "paper",
            mode === "two"
              ? [q, { ...q, questionNumber: "2" }]
              : [{ ...q, uncertain: true }],
          ),
          page("solution", [
            sol,
            { ...sol, questionNumber: "2", officialAnswer: "Second" },
          ]),
        ];
  const data = { details, pages, edits: [] };
  await db.execute(
    sql`insert into exam_drafts(id,owner_id,data) values(${id},'a',${JSON.stringify(data)}::jsonb)`,
  );
  return ok(undefined, id);
}
function row(d, i = 0) {
  const source = d.questions[i];
  return {
    manual: !source,
    questionId: source?.questionId ?? uid(),
    reviewed: true,
    choose: 1,
    manualAnswer: !source,
    sectionId: "Section A",
    questionNumber: "Q" + (i + 1) + "(a)",
    subQuestionNumber: null,
    questionText: "Teacher question " + i,
    questionType: "MCQ",
    maxMarks: 2,
    officialAnswer: "A",
    solutionSteps: ["Add", "Check"],
    increment: 0.5,
    correctOption: "A",
    acceptedAnswers: ["4"],
    options: ["4", "7"],
    optionalGroup: null,
    matchingSolutionId: d.solutions[i]?.id ?? null,
    criteria: [
      {
        id: uid(),
        description: "Correct selection",
        marks: 2,
        keywords: ["four"],
        fullCreditRequirements: "Select A",
        partialCreditConditions: [],
        alternatives: ["four"],
        requiredFormulas: ["2+2"],
        requiredUnits: ["m"],
        allowedScoreLevels: [0, 2],
        errorCarriedForward: "No",
        exactWording: true,
      },
    ],
  };
}
const save = (d, rubric, reviewed = true) =>
  ok({ ...ref(d), action: "rubric", reviewed, rubric });
const check = (d) => ok({ ...ref(d), action: "validate" });
const approve = (d) => ({ ...ref(d), action: "approve", confirm: true });
test("automatic match, clear, manual rematch, displacement and persisted one-to-one assignment", async () => {
  let d = await seed("two");
  const [first, second] = d.solutions;
  assert.equal(d.questions[0].matchingSolutionId, first.id);
  const match = async (solutionId) => {
    d = await ok({
      ...ref(d),
      action: "match",
      questionId: d.questions[0].questionId,
      solutionId,
    });
    d = await ok(undefined, d.examDraftId);
    assert.equal(d.questions[0].matchingSolutionId, solutionId || null);
  };
  await match(null);
  assert.equal(d.unmatchedSolutions[0].id, first.id);
  await match(first.id);
  await match(second.id);
  assert.equal(d.questions[1].matchingSolutionId, null);
  assert.equal(d.questions[0].officialAnswer, "Second");
  await match("");
  assert.equal(d.unmatchedSolutions.length, 2);
  assert.equal(
    (
      await request({
        ...ref(d),
        action: "match",
        questionId: d.questions[0].questionId,
        solutionId: d.pages[1].id,
      })
    ).status,
    400,
  );
  const rows = [row(d), row(d, 1)];
  const saved = await save(d, rows);
  rows[0].criteria[0].alternatives.push("other");
  const reloaded = await save(saved, rows);
  assert.deepEqual((await ok(undefined, reloaded.examDraftId)).rubric, rows);
  assert.equal(
    (
      await request({
        ...ref(reloaded),
        action: "rubric",
        rubric: [rows[0], { ...rows[1], matchingSolutionId: first.id }],
      })
    ).status,
    400,
  );
});
test("teacher corrections, partial rules, levels, missing fields, duplicate IDs, optional totals and source warnings", async () => {
  let d = await seed();
  const r = row(d),
    c = r.criteria[0];
  r.questionType = "MATH";
  r.officialAnswer = "4";
  r.correctOption = null;
  c.allowedScoreLevels = [0, 0.5, 2];
  c.partialCreditConditions = ["0.5 for method"];
  const pages = d.pages;
  d = await save(d, [r], false);
  assert.ok((await check(d)).issues.length);
  d = await ok(undefined, d.examDraftId);
  d = await save(d, [r]);
  d = await check(d);
  assert.deepEqual(d.issues, []);
  assert.deepEqual(d.pages, pages);
  assert.deepEqual(d.rubric, [r]);
  for (const change of [
    { officialAnswer: "" },
    { questionText: "" },
    { increment: 0.3 },
    { increment: 0.0001 },
    { criteria: [] },
    { criteria: [c, c] },
    { matchingSolutionId: null },
    { reviewed: false },
    { questionType: "MCQ", correctOption: "D" },
  ])
    assert.ok(validateRubric(d, [{ ...r, ...change }]).length);
  for (const change of [
    { marks: -1 },
    { marks: 1 },
    { allowedScoreLevels: [0, 0.2, 2] },
    { partialCreditConditions: [] },
    { allowedScoreLevels: [0, 2, 2] },
  ])
    assert.ok(
      validateRubric(d, [{ ...r, criteria: [{ ...c, ...change }] }]).length,
    );
  const optional = { ...r, optionalGroup: "Choice" };
  const another = {
    ...optional,
    manual: true,
    manualAnswer: true,
    matchingSolutionId: null,
    questionId: uid(),
    criteria: [{ ...c, id: uid() }],
  };
  assert.ok(
    validateRubric(d, [optional, another]).some((i) => i.code === "number"),
  );
  assert.deepEqual(
    validateRubric(d, [optional, { ...another, questionNumber: "2" }]),
    [],
  );
  assert.equal(
    (
      await request({
        ...ref(d),
        action: "rubric",
        rubric: [{ ...r, approved: true }],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request({
        ...ref(d),
        action: "rubric",
        rubric: [
          {
            ...r,
            criteria: Array.from({ length: 40 }, () => ({
              ...c,
              alternatives: Array(12).fill("x".repeat(1500)),
            })),
          },
        ],
      })
    ).status,
    413,
  );
});
test("manual completion after extraction failure, ownership, forged approval, race, version preservation and grading pin", async () => {
  let d = await seed("failed");
  const r = row(d);
  d = await save(d, [r]);
  assert.equal((await request(approve(d))).status, 409);
  d = await check(d);
  assert.deepEqual(d.issues, []);
  const command = approve(d);
  token = null;
  assert.equal((await request(command)).status, 401);
  token = b;
  assert.equal((await request(command)).status, 404);
  token = a;
  for (const extra of [
    { confirm: false },
    { ownerId: "b" },
    { approved: true },
  ])
    assert.equal((await request({ ...command, ...extra })).status, 400);
  assert.equal((await request({ ...command, revision: 0 })).status, 409);
  const results = await Promise.all([request(command), request(command)]);
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  d = await results.find((r) => r.ok).json();
  assert.equal((await request(command)).status, 409);
  assert.equal(
    (await request({ ...ref(d), action: "rubric", rubric: [r] })).status,
    409,
  );
  const exam = await fetchExamByIdFromDb(d.approvedExamId, "a");
  assert.equal(exam.questions[0].sourceNumber[1], "Q1(a)");
  assert.equal(exam.questions[0].mcqOptions.A, "4");
  assert.deepEqual(exam.questions[0].rubricCriteria[0].alternatives, ["four"]);
  const questionId = exam.questions[0].id;
  const grade = (body) => gradeRequest("a", body, Date.now() + 30000);
  const run = await grade({
    examId: exam.id,
    studentName: "Sample",
    rollNumber: "001",
    answers: { [questionId]: { text: "A" } },
  });
  assert.equal(run.rubricVersion, d.approval.digest);
  const done = await grade({
    runId: run.runId,
    mode: "step",
    questionId,
    revision: run.revision,
  });
  assert.equal(done.isComplete, true, done.items[0].reason);
  assert.equal(done.submission.totalAwarded, 2);
  const v2 = await ok({ ...ref(d), action: "revise" });
  const next = await check(await save(v2, [{ ...r, questionText: "Updated" }]));
  const approved = await ok(approve(next));
  assert.equal(approved.approval.version, 2);
  assert.notEqual(approved.approval.digest, d.approval.digest);
  const history = (await ok(undefined, d.examDraftId)).history;
  assert.deepEqual(
    history.map((x) => x.version),
    [2, 1],
  );
  assert.deepEqual((await ok(undefined, d.examDraftId)).rubric, [r]);
  assert.equal(
    (await grade({ mode: "status", runId: run.runId })).rubricVersion,
    d.approval.digest,
  );
  assert.deepEqual(
    (await grade({ mode: "status", runId: run.runId })).submission,
    done.submission,
  );
  await assert.rejects(upsertExamInDb(exam, "a"), /FORBIDDEN/);
  await assert.rejects(
    db.execute(sql`update approved_rubrics set version=99`),
    (e) => e.cause?.code === "55000",
  );
});

// Optional real browser run. The intercepted origin only reaches the local route handlers.
if (process.env.EXAMVISION_TEST_CHROME)
  test("mobile editor adds, removes, persists, rematches and confirms approval", async () => {
    const d = await seed();
    const { chromium } = require("playwright-core");
    const bundle = require("esbuild").buildSync({
      stdin: {
        contents:
          'import {createRoot} from "react-dom/client";import {ExamDraftView} from "./src/components/ExamDraftView";createRoot(document.querySelector("main")).render(<ExamDraftView onClose={()=>{}}/>);',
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
      const tab = await browser.newPage({
        viewport: { width: 390, height: 844 },
      });
      tab.setDefaultTimeout(7000);
      await tab.route("**/*", async (route) => {
        const u = new URL(route.request().url());
        if (u.origin !== base) return route.abort();
        if (u.pathname === "/")
          return route.fulfill({
            contentType: "text/html",
            body: "<main></main><script src='/test.js'></script>",
          });
        if (u.pathname === "/test.js")
          return route.fulfill({
            contentType: "application/javascript",
            body: bundle,
          });
        if (u.pathname !== "/api/drafts") return route.abort();
        const res = await request(
          route.request().postDataJSON() ?? undefined,
          u.searchParams.get("id") ?? "",
        );
        await route.fulfill({
          status: res.status,
          contentType: "application/json",
          body: await res.text(),
        });
      });
      tab.on("dialog", (dialog) => dialog.accept());
      const field = (name) => tab.getByLabel(new RegExp(name));
      const click = (name) =>
        tab.getByRole("button", { name, exact: true }).click();
      const open = async () => {
        await tab.goto(base);
        await tab.locator("select").first().selectOption(d.examDraftId);
        await field("Question text").waitFor();
      };
      await open();
      await field("Match solution").selectOption(d.solutions[0].id);
      await field("Match solution").selectOption(d.solutions[1].id);
      await field("Match solution").selectOption("");
      await field("Match solution").selectOption(d.solutions[0].id);
      await field("Score increment").fill("0.5");
      await click("Add criterion");
      await click("Remove criterion");
      await click("Add criterion");
      await field("Criterion description").fill("Method");
      await field("Full-credit requirement").fill("Correct method");
      await field("Criterion marks").fill("2");
      await tab.getByLabel(/Allowed scores/).fill("0, 0.5, 2");
      await tab.getByLabel(/Partial-credit rule/).fill("Method 0.5");
      await tab.getByLabel(/Required formulas/).fill("2 + 2");
      await tab.getByLabel(/Required units/).fill("m");
      await tab.getByLabel(/Alternatives/).fill("four");
      await tab
        .getByRole("checkbox", { name: "Require exact wording" })
        .check();
      await tab.getByLabel(/I checked this question/).check();
      await tab.getByLabel(/I checked all source/).check();
      await click("Save draft");
      await tab.locator("time").waitFor();
      await open();
      assert.equal(await field("Criterion description").inputValue(), "Method");
      assert.equal(
        await field("Match solution").inputValue(),
        d.solutions[0].id,
      );
      assert.equal(
        await tab
          .getByRole("checkbox", { name: "Require exact wording" })
          .isChecked(),
        true,
      );
      assert.equal(await tab.getByLabel(/Required units/).inputValue(), "m");
      await click("Save and validate marking scheme");
      await click("Approve examination");
      await click("Confirm approval");
      await tab.getByText("Create new revision").waitFor();
      assert.equal((await ok(undefined, d.examDraftId)).lifecycle, "approved");
    } finally {
      await browser.close();
    }
  });
test("Neon HTTP adapter sends one parameterized statement to disposable PostgreSQL", async () => {
  const { drizzle } = require("drizzle-orm/neon-http");
  const { approvalStatement } = require("../src/lib/examDrafts");
  let d = await seed("failed");
  d = await check(await save(d, [row(d)]));
  const calls = [];
  const local = async (query, params, opts) => {
    calls.push(query);
    assert.equal(params.length, 6);
    assert.equal(opts.arrayMode, false);
    assert.equal(opts.fullResults, true);
    assert.equal(query.includes(d.examDraftId), false);
    return db.$client.query(query, params);
  };
  const neon = drizzle(local);
  const exam = uid();
  const result = await neon.execute(
    approvalStatement(
      d.examDraftId,
      "a",
      d.revision,
      exam,
      { questions: d.rubric },
      "synthetic",
    ),
  );
  assert.equal(calls.length, 1);
  assert.equal(result.rows[0].approval.examId, exam);
  assert.equal((await ok(undefined, d.examDraftId)).lifecycle, "approved");
  const log = await db.execute(
    sql`select teacher_id,corrections from rubric_edit_history where draft_id=${d.examDraftId}`,
  );
  assert.equal(log.rows[0].teacher_id, "a");
  assert.deepEqual(log.rows[0].corrections.rubric, d.rubric);
});

test("release journey: login, private sources, optional approval, scan, OCR correction, grade, override, finalize, export and reload",async t=>{
  const previous=global.fetch;
  t.after(()=>{token=a;global.fetch=previous;});
  const call=async(handler,body,method="POST",pageId,expected=200)=>{
    const r=await handler(new NextRequest(base+"/api/test",{method,headers:{origin:base,"content-type":"application/json","idempotency-key":uid()},body:JSON.stringify(body)}),{params:Promise.resolve({pageId})});
    assert.equal(r.status,expected);return r.json();
  };
  t.mock.method(require("node:dns").promises,"resolveMx",async()=>[{exchange:"mail.school.test",priority:10}]);
  const password=uid();
  const hash=await require("bcryptjs").hash(password,4);
  await db.execute(sql`update users set email='a@school.test',password_hash=${hash} where id='a'`);
  token=null;
  const login=await require("../src/app/api/auth/route").POST(new NextRequest(base+"/api/auth",{method:"POST",headers:{origin:base,"content-type":"application/json"},body:JSON.stringify({email:"a@school.test",password,action:"login"})}));
  assert.equal(login.status,200);
  token=login.cookies.get("examvision_session").value;
  let d=await ok({action:"create",details});
  const image=await require("sharp")({create:{width:320,height:420,channels:3,background:"white"}}).png().toBuffer();
  for(const role of ["paper","solution"]){
    const form=new FormData();
    for(const [key,value] of Object.entries({...ref(d),role}))form.set(key,String(value));
    form.set("file",new Blob([image],{type:"image/png"}),role+".png");
    d=await ok(form);
  }
  let reply;
  global.fetch=async url=>{
    if(url==="/fonts/DejaVuSans.ttf")return new Response(require("fs").readFileSync("public/fonts/DejaVuSans.ttf"));
    if(String(url).startsWith("/logo"))return new Response(null,{status:404});
    assert.equal(url,"https://integrate.api.nvidia.com/v1/chat/completions");
    return Response.json({choices:[{message:{content:JSON.stringify(reply)}}]});
  };
  for(const page of d.pages){
    const item=page.role==="paper"?q:sol;
    reply=output(item,{...item,questionNumber:"2"});
    d=await ok({...ref(d),action:"extract",pageId:page.id});
  }
  assert.equal(d.questions.length,2);
  d=await check(await save(d,[0,1].map(i=>({...row(d,i),optionalGroup:"choice"}))));
  assert.deepEqual(d.issues,[]);
  d=await ok(approve(d));
  const exam=await fetchExamByIdFromDb(d.approvedExamId,"a");
  const id=exam.questions[1].id;
  const scan=await call(require("../src/app/api/scan/route").POST,{examId:exam.id,imageBase64:"data:image/png;base64,"+image.toString("base64")});
  const p=scan.pages[0];
  const fixed=await call(require("../src/app/api/scan/pages/[pageId]/process/route").POST,{rotation:90,pageId:p.id},"POST",p.id);
  p.previewDataUrl=p.warpedDataUrl=fixed.correctedDataUrl;
  reply={answers:[{text:"A",questionNumber:"?",uncertain:true,ocrConfidence:0.4}]};
  const result=await call(require("../src/app/api/scan/pages/[pageId]/ocr/route").POST,{examId:exam.id},"POST",p.id);
  const segment={...result.ocr.segments[0],questionId:id,mappingStatus:"mapped",text:"B",uncertain:false};
  const answers=require("../src/app/api/scan/pages/[pageId]/answers/route");
  await call(answers.PUT,{examId:exam.id,revision:0,segments:[segment]},"PUT",p.id);
  assert.equal((await call(answers.GET,undefined,"GET",p.id)).teacher_answers[0].text,"B");
  const grade=require("../src/app/api/grade/route").POST;
  await call(grade,{examId:exam.id,studentName:"Synthetic",rollNumber:"0001",scannedPages:[p],optionalSelections:{choice:[id]},answers:{[id]:{text:"A",sourcePageIds:[p.id],sourceSegmentIds:[segment.segmentId]}}},"POST",null,409);
  const run=await call(grade,{examId:exam.id,studentName:"Synthetic",rollNumber:"0001",scannedPages:[p],optionalSelections:{choice:[id]},answers:{[id]:{text:"B",sourcePageIds:[p.id],sourceSegmentIds:[segment.segmentId]}}},"POST",null,202);
  const {submission}=await call(grade,{mode:"step",runId:run.runId,revision:run.revision,questionId:id});
  assert.equal(submission.totalMax,2);assert.equal(submission.totalAwarded,0);
  const original=submission.questionResults[0].assessment;
  assert.ok(original.deductions.length);
  const patch=(s,status=200)=>call(require("../src/app/api/state/route").PATCH,{action:"update_submission",submission:s},"PATCH",null,status);
  submission.questionResults[0].awardedMarks=0.25;
  await patch(submission,400);
  submission.questionResults[0].awardedMarks=1;
  const saved=(await patch(submission)).submission;
  assert.equal(saved.reviewStatus,"needs_review");assert.equal(saved.totalAwarded,1);
  await patch(submission,409);
  await patch({...saved,reviewStatus:"teacher_approved"});
  const reopened=await require("../src/lib/dbQueries").fetchSubmissionByIdFromDb(saved.id,"a");
  assert.equal(reopened.reviewStatus,"teacher_approved");assert.equal(reopened.percentage,50);
  assert.deepEqual(reopened.questionResults[0].assessment,original);
  const reports=require("../src/lib/exportUtils");
  const detailsOut=reports.questionReport(reopened.questionResults[0],exam);
  assert.ok(detailsOut.evaluation.includes(original.deductions[0].reason));
  assert.match(detailsOut.evaluation,/Teacher override/);
  const book=await reports.classWorkbook([exam],[reopened]);
  assert.ok((await book.toArrayBuffer()).byteLength>1000);
  let bytes;
  await reports.downloadStudentMarksheetPDF(reopened,exam,x=>bytes=x);
  assert.ok((await require("pdf-lib").PDFDocument.load(bytes)).getPageCount()>=1);
  if(process.env.EXAMVISION_TEST_CHROME)await require("./scannerBrowser.cts")(image,id,exam.id);
});

// The browser loads the real compiled UI. API requests go to the isolated
// handlers above, including when checking assets served by the live release.
if (process.env.EXAMVISION_UI_ORIGIN) {
  for (const width of [1280, 390]) {
    test("import workflow at " + width + "px", async t => {
      const previous = global.fetch;
      const priorToken = token;
      token = a;
      t.after(() => { token = priorToken; global.fetch = previous; });
      let reply;
      global.fetch = async url => {
        assert.equal(url,"https://integrate.api.nvidia.com/v1/chat/completions");
        return Response.json({choices:[{message:{content:JSON.stringify(reply)}}]});
      };
      let failFirst=width===390;
      let paperFixture=q;
      if(process.env.EXAMVISION_SAMPLE_DIR){
        // Anchor the mocked evidence to this synthetic input. An unmatched
        // quote correctly prevents automatic matching in the application.
        const bytes = require("node:fs").readFileSync(require("node:path").join(process.env.EXAMVISION_SAMPLE_DIR,"ExamVision_Question_Paper.pdf"));
        const text=(await require("../src/lib/referencePdf").referencePdf(bytes,1)).text;
        const evidence=text.match(/[a-zA-Z]{4,}/)?.[0];
        assert.ok(evidence);
        paperFixture={...q,evidence};
      }
      await require("./importBrowser.cts")({
        request, width, responseFor(role) {
          reply = failFirst ? {invalid:true} : output(role === "paper" ? paperFixture : sol);
          failFirst=false;
        }
      });
    });
  }
}

const { buildExamPrepPipeline, buildGradingRunPipeline, buildScannerPipeline } = require("../src/lib/pipelineState");
test("progress distinguishes interrupted extraction, manual completion and approval", () => {
  const draft = {pages:[{role:"paper",state:"done"},{role:"solution",state:"failed",attempts:1}]};
  const stages = buildExamPrepPipeline({draft,step:4});
  assert.equal(stages[1].action.kind,"retry_extract");
  assert.deepEqual(stages.map(s=>s.status),["completed","failed","pending","pending","pending","pending"]);
  assert.equal(stages[1].progress.current,1);
  assert.equal(buildExamPrepPipeline({draft,step:5,dirty:true})[2].statusText,"Unsaved edits");
  const approved = buildExamPrepPipeline({draft:{...draft,lifecycle:"approved",rubricVersion:3}});
  assert.equal(approved[1].statusText,"Completed manually");
  assert.equal(approved[2].statusText,"Approved v3");
  assert.equal(approved[3].status,"waiting_teacher");
  const existing = buildExamPrepPipeline({exam:{approval:{version:3},questions:[{}]}});
  assert.equal(existing[0].action.kind,"upload_papers");
  assert.equal(existing[1].statusText,"Questions verified");
  assert.equal(existing[3].action.kind,"scan_papers");
});
test("scanner and grading progress require persisted evidence and explicit teacher approval", () => {
  const scan = {scannedPages:[{ocrStatus:"complete"}],unresolved:1,pagesConfirmed:false};
  assert.equal(buildScannerPipeline(scan)[0].status,"waiting_teacher");
  assert.equal(buildScannerPipeline(scan)[1].action.kind,"review_ocr");
  const progress = {scannedPages:[],approval:{version:2},items:[{result:{}},{state:"failed"}]};
  const stages = buildGradingRunPipeline({progress,busy:false});
  assert.equal(stages[2].statusText,"Approved v2");
  assert.equal(stages[3].status,"failed");
  assert.equal(stages[3].progress.current,1);
  assert.equal(stages[4].status,"pending");
  assert.equal(buildGradingRunPipeline({progress,busy:true})[3].status,"processing");
  const submission = {reviewStatus:"needs_review",totalAwarded:5,totalMax:8,percentage:62.5};
  const completed = {progress:{...progress,items:[{result:{}},{result:{}}],isComplete:true,submission},busy:false};
  assert.equal(buildGradingRunPipeline(completed)[5].status,"pending");
  submission.reviewStatus = "teacher_approved";
  assert.equal(buildGradingRunPipeline(completed)[5].statusText,"5/8 (62.5%)");
});
