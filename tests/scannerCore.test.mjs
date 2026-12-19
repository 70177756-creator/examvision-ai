import test from "node:test";
import assert from "node:assert/strict";
import { cameraErrorMessage, captureGuidance, frameDifference, frameMetrics, mergeOcrAnswers, removePage, reorderPages, replacePage, requestCamera, rotatePage, shouldCapture, postFormWithProgress } from "../src/lib/scannerCore.mjs";

const pages = () => [1,2,3].map(n => ({id:`p${n}`,pageNumber:n,rotation:0}));
test("OCR retry fills blank answers but preserves teacher text and MCQ selections",()=>{
  assert.deepEqual(mergeOcrAnswers({q1:"Teacher correction",q2:""},{q1:{text:"AI replacement"},q2:{selectedOption:"B",text:""}}),{q1:"Teacher correction",q2:"B"});
});
test("camera permissions, unsupported devices and user-facing recovery messages", async () => {
  await assert.rejects(requestCamera({},{}), /Camera unsupported/);
  await assert.rejects(requestCamera({getUserMedia:async()=>{throw Object.assign(Error(),{name:"NotAllowedError"})}},{}), e => cameraErrorMessage(e).includes("denied"));
  assert.equal(await requestCamera({getUserMedia:async()=>"stream"},{}),"stream");
  assert.match(cameraErrorMessage({name:"NotFoundError"}),/No camera/);
});
test("preview analysis identifies poor light, blur, missing page and a ready stable frame", () => {
  const make = (value, edge=false) => { const data=new Uint8ClampedArray(24*24*4); for(let y=0;y<24;y++) for(let x=0;x<24;x++){const v=edge && (x%4<2) ? 240 : value; const p=(y*24+x)*4;data[p]=data[p+1]=data[p+2]=v;data[p+3]=255;} return frameMetrics(data,24,24); };
  assert.match(captureGuidance({metrics:make(120),motion:0}).message,/Position/);
  assert.match(captureGuidance({metrics:make(20),motion:0}).message,/lighting/);
  assert.match(captureGuidance({metrics:make(150),motion:0}).message,/blurry/);
  assert.match(captureGuidance({metrics:make(235),motion:0}).message,/lighting/);
  const ready=make(180,true);
  assert.equal(captureGuidance({metrics:ready,motion:0}).ready,true);
  assert.ok(frameDifference(ready.luma,new Float32Array(ready.luma.length).fill(10))>0);
});
test("stable interval and page-change gate prevent repeated automatic captures", () => {
  assert.equal(shouldCapture({auto:true,waitingForPageChange:true,ready:true,stableForMs:5000}),false);
  assert.equal(shouldCapture({auto:true,waitingForPageChange:false,ready:false,stableForMs:5000}),false);
  assert.equal(shouldCapture({auto:true,waitingForPageChange:false,ready:true,stableForMs:999}),false);
  assert.equal(shouldCapture({auto:true,waitingForPageChange:false,ready:true,stableForMs:1000}),true);
  assert.equal(shouldCapture({auto:false,waitingForPageChange:false,ready:true,stableForMs:5000}),false);
});
test("page reorder, rotation, deletion and replacement preserve stable IDs and sequence", () => {
  let list=pages();
  list=reorderPages(list,"p3",0); assert.deepEqual(list.map(p=>p.id),["p3","p1","p2"]); assert.deepEqual(list.map(p=>p.pageNumber),[1,2,3]);
  list[0]=rotatePage(list[0]); assert.equal(list[0].rotation,90);
  list=replacePage(list,"p1",{id:"replacement",rotation:0}); assert.deepEqual(list.map(p=>p.id),["p3","replacement","p2"]);
  list=removePage(list,"p3"); assert.deepEqual(list.map(p=>[p.id,p.pageNumber]),[["replacement",1],["p2",2]]);
});
test("upload progress is reported and failed uploads can be retried", async()=>{
  const progress=[];
  class MockRequest {upload={};status=200;responseText='{"pages":[]}';open(){}send(){this.upload.onprogress({lengthComputable:true,loaded:3,total:4});this.onload();}}
  const result=await postFormWithProgress({},v=>progress.push(v),()=>new MockRequest());
  assert.equal(result.ok,true);assert.deepEqual(progress,[75]);
  class FailedRequest {upload={};open(){}send(){this.onerror();}}
  await assert.rejects(postFormWithProgress({},()=>{},()=>new FailedRequest()),/network error/);
});
