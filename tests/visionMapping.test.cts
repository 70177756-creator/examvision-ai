const test=require('node:test');const assert=require('node:assert/strict');
for(const key of Object.keys(process.env))if(/NVIDIA_API_KEY|NVIDIA_API_BASE/.test(key))delete process.env[key];process.env.NVIDIA_API_KEY='nvapi-synthetic';
const {runNvidiaVisionHandwritingOcr}=require('../src/lib/nvidiaVisionOcr');const realFetch=global.fetch;
const q=[{id:'q1',number:1,type:'LONG_ANSWER',prompt:'synthetic',maxMarks:4,referenceAnswer:'',rubricCriteria:[]}];
test.afterEach(()=>{global.fetch=realFetch;});
test('preserves Urdu Arabic math and MCQ choices without inventing text',async()=>{global.fetch=async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({rawTranscript:'اردو العربية x² = 4',answers:[{questionNumber:'1',text:'اردو جواب العربية x² = 4',selectedOption:'B',ocrConfidence:.93}]})}}]}),{status:200});const r=await runNvidiaVisionHandwritingOcr('data:image/png;base64,AA==',q);assert.equal(r.usedVisionApi,true);assert.equal(r.segments[0].text,'اردو جواب العربية x² = 4');assert.equal(r.segments[0].questionId,'q1');assert.equal(r.segments[0].selectedOption,'B');});
test('invalid provider JSON is distinct and does not fabricate a blank answer',async()=>{global.fetch=async()=>new Response(JSON.stringify({choices:[{message:{content:'not json'}}]}),{status:200});const r=await runNvidiaVisionHandwritingOcr('data:image/png;base64,AA==',q);assert.equal(r.usedVisionApi,false);assert.equal(r.errorCode,'invalid_response');assert.deepEqual(r.answersByQuestionId,{});});
test('provider 429 and 503 stop immediately without retrying a second model',async()=>{for(const status of [429,503]){let calls=0;global.fetch=async()=>{calls++;return new Response('',{status,headers:{"Retry-After":"75"}})};const r=await runNvidiaVisionHandwritingOcr('data:image/png;base64,AA==',q);assert.equal(calls,1);assert.equal(r.retryAfterMs,75000);assert.equal(r.errorCode,status===429?'provider_rate_limited':'provider_unavailable');}});
test('abort timeout is returned as a retryable timeout without provider switching',async()=>{let calls=0;global.fetch=async()=>{calls++;throw Object.assign(Error('timeout'),{name:'AbortError'});};const r=await runNvidiaVisionHandwritingOcr('data:image/png;base64,AA==',q);assert.equal(calls,1);assert.equal(r.errorCode,'timeout');});

const { nextOcrAttempt, retryWindowMs } = require("../src/lib/ocrRecovery");
const { requestStudentOcr, StudentOcrError } = require("../src/lib/studentOcrRequest");
const { approvedMcqParts, selectedMcqParts } = require("../src/lib/studentQuestion");
test("maps provider auth, unsupported models and bad requests without exposing response text", async () => {
  global.fetch = async () => new Response("not a JSON envelope", {status:200});
  const malformed=await runNvidiaVisionHandwritingOcr("data:image/png;base64,AA==", q);
  assert.equal(malformed.errorCode,"invalid_response");
  for (const [status, code] of [[401,"provider_auth"], [404,"provider_model"], [400,"provider_request"]]) {
    global.fetch = async () => new Response("synthetic private upstream body", { status });
    const outcome = await runNvidiaVisionHandwritingOcr("data:image/png;base64,AA==", q);
    assert.equal(outcome.errorCode, code);
    assert.equal(outcome.providerStatus, status);
    assert.doesNotMatch(JSON.stringify(outcome), /private upstream body/);
    assert.deepEqual(outcome.answersByQuestionId, {});
  }
});
test("confirmed temporary failures back off and stop at a persistent safe limit", () => {
  const first=nextOcrAttempt(undefined,"provider_unavailable",1_000,0,true);
  const second=nextOcrAttempt(first,"provider_unavailable",5_100,0,true);
  const third=nextOcrAttempt(second,"provider_unavailable",13_200,0,true);
  assert.equal(first.retryAt,5_000);
  assert.equal(second.retryAt,13_100);
  assert.equal(third.retryAt,1_000+retryWindowMs);
  assert.equal(third.automatic,false);
  assert.equal(nextOcrAttempt(third,"provider_unavailable",121_001,0,true).attempts,1);
  const throttled=nextOcrAttempt(undefined,"provider_rate_limited",1_000,65_000);
  assert.equal(throttled.retryAt,66_000);
  assert.equal(throttled.automatic,false);
});
test("browser retries exactly one confirmed 503 for the same page and respects Retry-After", async () => {
  const urls=[];
  let waiting=0;
  global.fetch=async (url, request)=>{
    urls.push([url,request.body]);
    return new Response(JSON.stringify({code:"provider_unavailable",autoRetry:true}),{status:503,headers:{"Retry-After": "4"}});
  };
  await assert.rejects(
    requestStudentOcr({id:"saved",pageNumber:2},"same-exam",failure=>assert.equal(failure.code,"provider_unavailable"),new AbortController().signal,
      async ms=>{waiting=ms;}),
    error=>error instanceof StudentOcrError && error.failure.code==="provider_unavailable",
  );
  assert.deepEqual(urls,[urls[0],urls[0]]);
  assert.ok(waiting >= 3900 && waiting <= 4100);
});
test("unknown delivery, rate limit and timeouts do not trigger another paid attempt", async () => {
  for (const [status, code] of [[503,"service_unavailable"],[429,"provider_rate_limited"],[504,"timeout"]]) {
    let count=0;
    global.fetch=async ()=>{count++;return new Response(JSON.stringify({code}),{status});};
    await assert.rejects(requestStudentOcr({id:"saved",pageNumber:1},"e",()=>assert.fail(),new AbortController().signal),
      error=>error instanceof StudentOcrError && error.failure.code===code);
    assert.equal(count,1);
  }
});
test("approved grouped objective questions retain labelled choices and explicit subpart marks", () => {
  const question={type:"SHORT_ANSWER",prompt:"(a) 2 + 2? A. 3 B. 4 C. 5\n(b) 3 + 3? A. 5 B. 6 C. 7",
    rubricCriteria:[{description:"(a) B",weight:1},{description:"(b) B",weight:2}]};
  const parts=approvedMcqParts(question);
  assert.deepEqual(parts.map(p=>[p.label,p.maxMarks,p.options[1].text]),[["a",1,"4"],["b",2,"6"]]);
  assert.deepEqual(approvedMcqParts({...question,prompt:"(a) Explain why.\n(b) Give an example."}),[]);
  const selection=selectedMcqParts("(a) B\nExtra comment",["a","b"]);
  assert.equal(selection.selected.get("a"),"B");
  assert.deepEqual(selection.unknown,["Extra comment"]);
});
