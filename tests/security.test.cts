const { test, before, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { sql } = require("drizzle-orm");
const { NextRequest } = require("next/server");
const sharp = require("sharp");
const { PDFDocument } = require("pdf-lib");
const { unzipSync } = require("fflate");

const originalEnv = { ...process.env };
for (const key of Object.keys(process.env)) {
  if (/EXAMVISION_ENV|STORE_ID|DATABASE_URL|POSTGRES_URL|VERCEL|READ_WRITE_TOKEN|API_KEY|OWNER_ACCESS_CODE|^RATE_|^UPLOAD_/.test(key)) delete process.env[key];
}
Object.assign(process.env, {
  NODE_ENV: "test",
  EXAMVISION_PRIVATE_READ_WRITE_TOKEN: "synthetic-private-test-token",
  AUTH_SECRET: crypto.randomUUID(),
  PII_MASK_SALT: crypto.randomUUID(),
});
const fixtureEnv = { ...process.env };
function restoreEnvironment(snapshot) {
  for (const key of Object.keys(process.env)) if (!(key in snapshot)) delete process.env[key];
  Object.assign(process.env, snapshot);
}
let token;
afterEach(() => {
  token = undefined;
  restoreEnvironment(fixtureEnv);
});
after(() => restoreEnvironment(originalEnv));
require("next/headers").cookies = async () => ({ get: () => token ? {value:token} : undefined });
global.fetch = async path => {
  if (path === "/fonts/DejaVuSans.ttf") return new Response(fs.readFileSync("public"+path));
  throw new Error("Network disabled");
};
const { getDbConnection } = require("../src/db");
const auth = require("../src/lib/auth");
const { limit, guarded, clientKey } = require("../src/lib/security");
const files = require("../src/lib/blobStorage");
const { validateUpload } = require("../src/lib/uploads");
const { saveGlobalAppConfig } = require("../src/lib/quotaAndSettings");
const { DEFAULT_APP_CONFIG } = require("../src/lib/appConfig");
const { classWorkbook, downloadStudentMarksheetPDF, downloadClassSummaryPDF } = require("../src/lib/exportUtils");
const state = require("../src/app/api/state/route");
const admin = require("../src/app/api/admin/route");
const login = require("../src/app/api/auth/route");
const grade = require("../src/app/api/grade/route");
const scan = require("../src/app/api/scan/route");
const fileRoute = require("../src/app/api/files/[id]/route");
const health = require("../src/app/api/health/route");
const site = "https://example.test";
function req(body, method = body ? "POST" : "GET", origin=site) {
  return new NextRequest(site+"/api/test", {method, headers:{origin,cookie:token ? "examvision_session="+token : "","content-type":"application/json"},body:JSON.stringify(body)});
}
let db, a, b, owner, jwtA, jwtB, jwtOwner;
const id = crypto.randomUUID();
const receipt = crypto.randomUUID();
before(async () => {
  ({ db } = await getDbConnection());
  await db.$client.exec(fs.readFileSync("drizzle/0001_security.sql","utf8"));
  for (const name of ["a","b","admin"]) await db.execute(sql`insert into users(id,name,email,role,password_hash)
    values (${name},${name},${name+"@school.test"},${name==="admin"?"admin":"teacher"},'disabled')`);
  [a,b,owner] = (await db.execute(sql`select * from users order by case id when 'a' then 1 when 'b' then 2 else 3 end`)).rows;
  [jwtA,jwtB,jwtOwner] = await Promise.all([a,b,owner].map(auth.signSessionToken));
  await db.execute(sql`insert into exams(id,title,subject,total_marks,created_by) values ('B','Private','math',10,'b')`);
  await db.execute(sql`insert into submissions(id,exam_id,student_roll_no) values ('paper','B','student-b')`);
  await db.execute(sql`insert into private_documents(id,owner_id,purpose,mime) values
    (${id},'b','scan','image/png'),(${receipt},'b','receipt','image/png')`);
  await saveGlobalAppConfig({...DEFAULT_APP_CONFIG, receivingAccounts:[{
    id:"test",enabled:true,accountNumber:"synthetic-wallet",accountName:"test",provider:"test",
    priority:1,dailyLimitPkr:100000,monthlyLimitPkr:200000
  }]});
});

for (const key of ["AUTH_SECRET","PII_MASK_SALT"]) test("missing production "+key,async()=>{
  const saved=process.env[key];
  try {
    process.env.NODE_ENV="production";
    delete process.env[key];
    assert.equal((await login.POST(req({action:"login"}))).status,503);
    await assert.rejects(auth.signSessionToken(a));
    process.env.NODE_ENV="test";
    assert.equal((await health.GET(req())).status,503);
  } finally {process.env[key]=saved;process.env.NODE_ENV="test";}
});
test("production without database and sanitized failure",async()=>{
  const names=["EXAMVISION_ENV","NODE_ENV","VERCEL","VERCEL_ENV","EXAMVISION_DB_DATABASE_URL","EXAMVISION_DB_POSTGRES_URL","DATABASE_URL","POSTGRES_URL","EXAMVISION_PRIVATE_READ_WRITE_TOKEN"];
  const saved=Object.fromEntries(names.map(name=>[name,process.env[name]]));
  for(const name of names)delete process.env[name];
  Object.assign(process.env,{EXAMVISION_ENV:"production",NODE_ENV:"production"});
  try {
    const res=await health.GET(req());
    assert.equal(res.status,503);
    assert.deepEqual(await res.json(),{error:"Service unavailable"});
  } finally {
    for(const name of names)if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name];
  }
  const error=await guarded(async()=>{throw Error("sensitive fixture")})(req());
  assert.doesNotMatch(await error.text(),/sensitive/);
  assert.equal((await health.GET(req())).status,200);
});
test("health requires a runtime identity for the selected store and sanitizes failures",async()=>{
  process.env.EXAMVISION_SCANS_STORE_ID="store_scans";
  process.env.BLOB_READ_WRITE_TOKEN="unrelated";
  const missing=await health.GET(req());
  assert.equal(missing.status,503);
  assert.deepEqual(await missing.json(),{error:"Service unavailable"});
  process.env.VERCEL_OIDC_TOKEN="synthetic-identity";
  const ready=await health.GET(req());
  assert.equal(ready.status,200);
  assert.deepEqual(await ready.json(),{available:true});
});
test("invalid JWT and server-side logout",async()=>{
  token="invalid";
  assert.equal((await admin.GET(req())).status,401);
  token=await auth.signSessionToken(a);
  await login.POST(req({action:"logout"},"POST"));
  assert.equal(await auth.verifySessionToken(token),null);
});
test("reject foreign origin, forged role and owner claim",async()=>{
  token=jwtA;
  assert.equal((await state.POST(req({},"POST","https://evil.test"))).status,403);
  for (const action of ["update_user","delete_row","claim_owner","update_question"])
    assert.equal((await admin.POST(req({action,id:"b",role:"admin",accessCode:process.env.AUTH_SECRET}))).status,403);
});
test("public allowlist and teacher export inputs",async()=>{
  token=undefined;
  const data=await (await state.GET(req())).json();
  assert.deepEqual(Object.keys(data.appConfig).sort(),["announcementBanner","maintenanceMode","signupsEnabled"]);
  for (token of [undefined,jwtA]) {
    const view=await (await state.GET(req())).json();
    assert.deepEqual(view.exams,[]);
    assert.deepEqual(view.submissions,[]);
    assert.doesNotMatch(JSON.stringify(view),/synthetic-wallet|receivedToday|receivedMonth|student-b|confidenceThreshold/);
  }
});
test("cross-teacher exam, rubric, submission, override, grading and scanning IDs",async()=>{
  token=jwtA;
  assert.equal((await state.POST(req({action:"save_exam",exam:{id:"B",questions:[]}}))).status,403);
  assert.equal((await state.POST(req({action:"delete_exam",examId:"B"}))).status,404);
  assert.equal((await state.PATCH(req({action:"update_submission",submission:{id:"paper"}},"PATCH"))).status,404);
  for(const body of [{examId:"B"},{mode:"regrade_question",submissionId:"paper"}])
    assert.equal((await grade.POST(req(body))).status,404);
  assert.equal((await scan.POST(req({examId:"B"}))).status,404);
  token=jwtB;
  const data=await (await state.GET(req())).json();
  assert.equal(data.exams[0].title,"Private");
  assert.equal(data.submissions[0].rollNumber,"student-b");
});
test("private store required, no legacy token fallback",()=>{
  delete process.env.EXAMVISION_PRIVATE_READ_WRITE_TOKEN;
  process.env.EXAMVISION_SCANS_READ_WRITE_TOKEN="synthetic";
  assert.throws(files.privateOptions);
  process.env.EXAMVISION_PRIVATE_READ_WRITE_TOKEN="synthetic";
  assert.equal(files.privateOptions().access,"private");
});
test("file route enforces ownership, purpose and opaque IDs before SDK",async()=>{
  const context=id=>({params:Promise.resolve({id})});
  token=undefined;
  assert.equal((await fileRoute.GET(req(),context(id))).status,401);
  token=jwtA;
  for(const path of [id,"../x","https://example.test","documents/"+id])
    assert.equal((await fileRoute.GET(req(),context(path))).status,404);
  await assert.rejects(files.validatePages([{previewDataUrl:"/api/files/"+id}],a.id));
  await files.validatePages([{previewDataUrl:"/api/files/"+id}],b.id);
  await assert.rejects(files.readFile(id,owner));
  const mock=async(path,options)=>{
    assert.equal(options.access,"private");
    assert.match(path,/^documents\/[a-f0-9-]+$/);
    return {statusCode:200,stream:new Response("fixture").body};
  };
  for(const res of [await files.readFile(id,b,mock),await files.readFile(receipt,owner,mock)]) {
    assert.equal(res.headers.get("content-type"),"image/png");
    assert.match(res.headers.get("cache-control"),/no-store/);
    assert.match(res.headers.get("content-disposition"),/document.png/);
  }
});
test("SDK uses the selected private OIDC store only after ownership checks",async()=>{
  process.env.EXAMVISION_SCANS_STORE_ID="store_scans";
  process.env.VERCEL_OIDC_TOKEN="synthetic-identity";
  process.env.BLOB_STORE_ID="store_wrong";
  process.env.BLOB_READ_WRITE_TOKEN="other";
  const transport=require("undici");
  const previous=transport.fetch;
  let calls=0;
  try {
    transport.fetch=async(url,init)=>{
      calls++;
      const target=new URL(url);
      assert.equal(target.host,"scans.private.blob.vercel-storage.com");
      assert.equal(target.pathname,"/documents/"+id);
      assert.equal(target.searchParams.get("cache"),"0");
      assert.equal(new Headers(init.headers).get("authorization"),"Bearer synthetic-identity");
      return new Response("fixture",{headers:{"content-type":"image/png"}});
    };
    await assert.rejects(files.readFile(id,a));
    assert.equal(calls,0);
    assert.equal(await (await files.readFile(id,b)).text(),"fixture");
    assert.equal(calls,1);
    await files.storeReference(Buffer.from("fixture"),"application/pdf",async(path,bytes,options)=>{
      assert.equal(options.access,"private");
      assert.equal(options.storeId,"store_scans");
      assert.equal(options.oidcToken,"synthetic-identity");
      assert.equal(options.token,undefined);
      return {url:"https://scans.private.blob.vercel-storage.com/"+path,pathname:path};
    });
  } finally {transport.fetch=previous;}
});
test("signatures, malformed images, dimensions, decoded bytes and upload cap",async()=>{
  const png=await sharp({create:{width:16,height:16,channels:3,background:"white"}}).png().toBuffer();
  assert.equal(await validateUpload(png,"image/png"),1);
  for(const [bytes,mime] of [[png,"image/jpeg"],[png,"text/html"],[png.subarray(0,27),"image/png"],[Buffer.alloc(3000001),"image/png"]])
    await assert.rejects(validateUpload(bytes,mime));
  for(const key of ["UPLOAD_DIMENSION","UPLOAD_DECODED_BYTES"]) {
    process.env[key]="10";
    await assert.rejects(validateUpload(png,"image/png"));
    delete process.env[key];
  }
});
test("PDF parser and page limit",async()=>{
  await assert.rejects(validateUpload(Buffer.from("%PDF-invalid%%EOF"),"application/pdf",true));
  const pdf=await PDFDocument.create();
  pdf.addPage();
  assert.equal(await validateUpload(Buffer.from(await pdf.save()),"application/pdf",true),1);
  for(let i=0;i<6;i++) pdf.addPage();
  await assert.rejects(validateUpload(Buffer.from(await pdf.save()),"application/pdf",true));
});
test("persistent atomic concurrency and spoofed IP",async()=>{
  assert.equal(clientKey(new Request(site,{headers:{"x-forwarded-for":"1.2.3.4"}})),"shared");
  process.env.RATE_UPLOAD="3";
  const result=await Promise.allSettled(Array.from({length:15},()=>limit("UPLOAD","race")));
  assert.equal(result.filter(r=>r.status==="fulfilled").length,3);
  for(const r of result) if(r.status==="rejected") assert.equal(r.reason.status,429);
  delete process.env.RATE_UPLOAD;
});
test("login, OTP send/verify and AI limits return Retry-After",async()=>{
  token=jwtA;
  for(const [key,route,body] of [["LOGIN",login,{action:"login"}],["OTP_SEND",login,{action:"send_verification_code"}],
    ["OTP_VERIFY",login,{action:"login_otp"}],["SCAN",scan,{examId:"B"}],["GRADE",grade,{examId:"B"}]]) {
    process.env["RATE_"+key]="1";
    await route.POST(req(body));
    const res=await route.POST(req(body));
    assert.equal(res.status,429,key);
    assert.ok(Number(res.headers.get("retry-after"))>0);
    delete process.env["RATE_"+key];
  }
});
test("checkout, price tampering, approval and cancellation",async()=>{
  token=jwtA;
  const plan={requestedPlan:"pro_monthly"};
  const quote=await (await state.POST(req({...plan,action:"checkout"}))).json();
  assert.equal(quote.accountNumber,"synthetic-wallet");
  assert.equal(quote.dailyLimitPkr,undefined);
  const post={...plan,action:"request_plan_upgrade",transactionId:"test",amountPkr:quote.pkr,
    amountUsd:quote.usd,receivingAccountId:quote.id,notes:"yearly"};
  assert.equal((await state.POST(req({...post,amountUsd:1}))).status,409);
  const {requestId}=await (await state.POST(req(post))).json();
  assert.ok(requestId);
  token=jwtOwner;
  const approve={action:"handle_subscription_request",id:requestId,decision:"approved"};
  assert.equal((await admin.POST(req(approve))).status,200);
  assert.equal((await admin.POST(req(approve))).status,409);
  token=jwtA;
  assert.equal((await (await state.GET(req())).json()).quota.plan,"pro_monthly");
  assert.equal((await state.POST(req({action:"cancel_subscription",immediate:true}))).status,200);
});

const exam={id:"exam",title:"Café x² + √9",subject:"Math",gradeLevel:"10"};
const student={examId:"exam",studentName:"اردو عربی",rollNumber:"001",percentage:82.5,
  submittedAt:"2026-01-01",totalAwarded:8.25,totalMax:10,reviewStatus:"teacher_approved",
  questionResults:[{questionNumber:1,questionType:"math",awardedMarks:8.25,maxMarks:10,
    extractedText:"x² + √9 = 7",feedback:"صحیح",criteriaResults:[]}]};
test("real XLSX ZIP, both sheets, numeric marks, Unicode and math",async()=>{
  const workbook=await classWorkbook([exam],[student]);
  const zip=unzipSync(new Uint8Array(await workbook.toArrayBuffer()));
  const xml=Object.values(zip).map(bytes=>Buffer.from(bytes).toString()).join("");
  for(const expected of ["Class_Results","Per_Question_Rubrics",student.studentName,exam.title,"x² + √9 = 7","<v>8.25</v>"])
    assert.ok(xml.includes(expected),expected);
});
test("real student and class PDFs embed glyph maps and exact marks",async()=>{
  for(const generate of [out=>downloadStudentMarksheetPDF(student,exam,out),out=>downloadClassSummaryPDF(exam,[student],out)]) {
    let bytes;
    await generate(output=>{bytes=output});
    assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
    const raw=Buffer.from(bytes).toString("latin1");
    assert.match(raw,/DejaVu/);
    const map=new Map();
    for(const block of raw.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
      for(const m of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi))
        map.set(parseInt(m[1],16),String.fromCharCode(parseInt(m[2],16)));
    const text=[...raw.matchAll(/<([a-f0-9]+)>\s*Tj/gi)].map(m=>m[1].match(/.{4}/g).map(n=>map.get(parseInt(n,16))).join("")).join("\n").normalize("NFKC");
    assert.ok(text.includes("8.25"));
    assert.ok(text.includes("Café x2 + √9"));
    for(const ch of student.studentName) assert.ok(text.includes(ch),ch.codePointAt(0).toString(16));
  }
});

require("node:test").after(async()=>{await db.$client.close()});

test("private upload saves only the document ID and enforces receipt type",async()=>{
  const bytes=await sharp({create:{width:10,height:10,channels:3,background:"white"}}).jpeg().toBuffer();
  const data="data:image/jpeg;base64,"+bytes.toString("base64");
  const url=await files.storeImage(data,a.id,"scan",async(path,content,options)=>{
    assert.equal(options.access,"private");
    assert.deepEqual(content,bytes);
    return {url:"https://test.private.blob.vercel-storage.com/"+path,pathname:path};
  });
  assert.match(url,/^\/api\/files\/[a-f0-9-]+$/);
  await files.validatePages([{previewDataUrl:url}],a.id);
  await assert.rejects(files.validatePages([{previewDataUrl:url}],b.id));
  await assert.rejects(files.storeImage("https://example.test",a.id,"receipt"));
});
test("question ID cannot move between teachers and OTP is consumed once",async()=>{
  await db.execute(sql`insert into questions(id,exam_id,question_number,type,prompt,max_marks,rubric_criteria,reference_answer)
    values('Q','B',1,'math','private',1,'{}','private')`);
  token=jwtA;
  const res=await state.POST(req({action:"save_exam",exam:{id:"A",questions:[{id:"Q"}]}}));
  assert.equal(res.status,403);
  const { verifyEmailOtpCode }=require("../src/lib/emailOtpService");
  const code="123456";
  const hash=require("node:crypto").createHash("sha256").update(code).digest("base64url");
  await db.execute(sql`insert into email_otp_tokens(id,email,otp_hash,expires_at) values ('one',${a.email},${hash},now()+interval '1 minute')`);
  const checks=await Promise.all([verifyEmailOtpCode(a.email,code,"https://example.test"),verifyEmailOtpCode(a.email,code,"https://example.test")]);
  assert.equal(checks.filter(c=>c.ok).length,1);
});
test("one request cannot smuggle multiple uploads or an oversized body",async()=>{
  token=jwtB;
  const form=new FormData();
  for(let i=0;i<2;i++) form.append("file",new Blob(["test"]),"a.jpg");
  assert.equal((await scan.POST(new NextRequest(site,{method:"POST",headers:{origin:site},body:form}))).status,400);
  assert.equal((await scan.POST(req({imageBase64:"x".repeat(4200001)}))).status,413);
});

test("page quota is independent of security counters",async()=>{
  const { consumeUserPageQuota }=require("../src/lib/quotaAndSettings");
  const accepted=await consumeUserPageQuota(b.id,2);
  assert.equal(accepted.allowed,true);
  assert.equal(accepted.quota.used,2);
  assert.equal((await consumeUserPageQuota(b.id,accepted.quota.limit)).allowed,false);
});
