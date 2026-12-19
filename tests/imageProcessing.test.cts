import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { transformImage, validateCorners, imageFingerprints } from "../src/lib/imageProcessing";

test("rotation changes stored pixel orientation and swaps output dimensions without changing source bytes",async()=>{
  const source=await sharp({create:{width:320,height:180,channels:3,background:{r:230,g:230,b:230}}}).composite([{input:await sharp({create:{width:70,height:40,channels:3,background:{r:220,g:20,b:20}}}).png().toBuffer(),left:0,top:0}]).png().toBuffer();
  const before=Buffer.from(source);const result=await transformImage(source,{rotation:90});
  const meta=await sharp(result.bytes).metadata();assert.equal(meta.width,180);assert.equal(meta.height,320);assert.deepEqual(source,before);
  const {data,info}=await sharp(result.bytes).raw().toBuffer({resolveWithObject:true});assert.equal(info.width,180);
  const pixel=(x:number,y:number)=>{const i=(y*info.width+x)*info.channels;return data[i]>100&&data[i]>data[i+1]*1.6;};
  assert.equal(pixel(179,0),true,"clockwise rotation moves the original top-left marker to top-right");
});

test("manual quadrilateral crop applies perspective transform and produces bounded dimensions",async()=>{
  const source=await sharp({create:{width:500,height:400,channels:3,background:"#222"}}).composite([{input:await sharp({create:{width:350,height:290,channels:3,background:"#f5f5f5"}}).png().toBuffer(),left:75,top:55}]).png().toBuffer();
  const corners=[{x:.15,y:.15},{x:.85,y:.1},{x:.8,y:.88},{x:.18,y:.9}];
  assert.equal(validateCorners(corners),true);const result=await transformImage(source,{corners});const meta=await sharp(result.bytes).metadata();
  assert.ok(meta.width!<500&&meta.height!<400);assert.ok(meta.width!>250&&meta.height!>250);assert.equal(result.cropped,true);
  await assert.rejects(transformImage(source,{corners:[{x:0,y:0},{x:1,y:1},{x:0,y:1},{x:1,y:0}]}));
});

test("rejects oversized decoded images and fingerprints exact and near-identical content safely",async()=>{
  const image=await sharp({create:{width:300,height:300,channels:3,background:"white"}}).composite([{input:await sharp({create:{width:80,height:100,channels:3,background:"black"}}).png().toBuffer(),left:40,top:50}]).png().toBuffer();
  const altered=await sharp(image).linear(1,20).png().toBuffer();
  const before=await sharp(image).raw().toBuffer(),after=await sharp(altered).raw().toBuffer();assert.notDeepEqual(before,after,"brightness adjustment must change actual pixels");
  const a=await imageFingerprints(image),b=await imageFingerprints(image),c=await imageFingerprints(altered);
  assert.equal(a.sha256,b.sha256);assert.equal(a.perceptual,b.perceptual);assert.ok(a.sha256!==c.sha256);
  process.env.UPLOAD_DIMENSION="100";await assert.rejects(transformImage(image,{rotation:180}));delete process.env.UPLOAD_DIMENSION;
});
