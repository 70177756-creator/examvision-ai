import sharp from "sharp";
import { createHash } from "node:crypto";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { RequestError, positive } from "./security";

export type NormalizedPoint = { x: number; y: number };
export type ImageAdjustments = { brightness?: number; contrast?: number; sharpen?: boolean; grayscale?: boolean };

const MAX_SIDE = () => positive("UPLOAD_DIMENSION", 6000, 8000);
const MAX_PIXELS = () => Math.floor(positive("UPLOAD_DECODED_BYTES", 64_000_000, 80_000_000) / 4);
const MAX_OUTPUT_BYTES = () => positive("UPLOAD_BYTES", 3_000_000, 3_000_000);

export function validateCorners(points: unknown): points is [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint] {
  if (!Array.isArray(points) || points.length !== 4) return false;
  if (!points.every(p => p && typeof p.x === "number" && typeof p.y === "number" && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return false;
  const p = points as NormalizedPoint[];
  const cross = (a: NormalizedPoint, b: NormalizedPoint, c: NormalizedPoint) => (b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
  // TL, TR, BR, BL order; reject folded, tiny, crossed or near-collinear polygons.
  const turns = p.map((v, i) => cross(v, p[(i+1)%4], p[(i+2)%4]));
  if (!turns.every(v => v > 0.0005)) return false;
  const area = Math.abs(p.reduce((sum, v, i) => sum + v.x*p[(i+1)%4].y-p[(i+1)%4].x*v.y, 0) / 2);
  return area >= 0.08;
}

function affine(src: [NormalizedPoint, NormalizedPoint, NormalizedPoint], dst: [NormalizedPoint, NormalizedPoint, NormalizedPoint]) {
  const [p0,p1,p2]=src, [q0,q1,q2]=dst;
  const den=p0.x*(p1.y-p2.y)+p1.x*(p2.y-p0.y)+p2.x*(p0.y-p1.y);
  if (Math.abs(den)<1e-8) throw new RequestError();
  const solve=(v0:number,v1:number,v2:number)=>[
    (v0*(p1.y-p2.y)+v1*(p2.y-p0.y)+v2*(p0.y-p1.y))/den,
    (v0*(p2.x-p1.x)+v1*(p0.x-p2.x)+v2*(p1.x-p0.x))/den,
    (v0*(p1.x*p2.y-p2.x*p1.y)+v1*(p2.x*p0.y-p0.x*p2.y)+v2*(p0.x*p1.y-p1.x*p0.y))/den,
  ];
  const [a,c,e]=solve(q0.x,q1.x,q2.x), [b,d,f]=solve(q0.y,q1.y,q2.y);
  return {a,b,c,d,e,f};
}

function bilinear(c: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint], u:number,v:number):NormalizedPoint {
  const [tl,tr,br,bl]=c;
  return {x:(1-u)*(1-v)*tl.x+u*(1-v)*tr.x+u*v*br.x+(1-u)*v*bl.x,
    y:(1-u)*(1-v)*tl.y+u*(1-v)*tr.y+u*v*br.y+(1-u)*v*bl.y};
}

/** Corrects EXIF orientation, optional quarter turns and a teacher-confirmed quadrilateral.
 * All geometry is applied once to the retained original to avoid cumulative re-encoding loss.
 */
export async function transformImage(input: Buffer, options: { rotation?: 0|90|180|270; corners?: unknown; adjustments?: ImageAdjustments }) {
  const rotation=options.rotation ?? 0;
  if (![0,90,180,270].includes(rotation)) throw new RequestError();
  const source=sharp(input,{limitInputPixels:MAX_PIXELS(),failOn:"warning"}).rotate(rotation||undefined);
  const meta=await source.metadata();
  if (!meta.width || !meta.height || meta.width>MAX_SIDE() || meta.height>MAX_SIDE() || meta.width*meta.height>MAX_PIXELS()) throw new RequestError(413);
  let output: Buffer<ArrayBufferLike>=await source.png().toBuffer();
  if (options.corners !== undefined) {
    if (!validateCorners(options.corners)) throw new RequestError();
    const corners=options.corners as [NormalizedPoint,NormalizedPoint,NormalizedPoint,NormalizedPoint];
    const image=await loadImage(output);
    const width=Math.max(1,Math.round(Math.max(Math.hypot((corners[1].x-corners[0].x)*image.width,(corners[1].y-corners[0].y)*image.height),Math.hypot((corners[2].x-corners[3].x)*image.width,(corners[2].y-corners[3].y)*image.height))));
    const height=Math.max(1,Math.round(Math.max(Math.hypot((corners[3].x-corners[0].x)*image.width,(corners[3].y-corners[0].y)*image.height),Math.hypot((corners[2].x-corners[1].x)*image.width,(corners[2].y-corners[1].y)*image.height))));
    if(width<160||height<160||width>MAX_SIDE()||height>MAX_SIDE()||width*height>MAX_PIXELS())throw new RequestError(413);
    const canvas=createCanvas(width,height),ctx=canvas.getContext("2d");
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
    const divisions=24, srcAt=(u:number,v:number)=>{const p=bilinear(corners,u,v);return{x:p.x*image.width,y:p.y*image.height};};
    for(let y=0;y<divisions;y++)for(let x=0;x<divisions;x++){
      const u0=x/divisions,u1=(x+1)/divisions,v0=y/divisions,v1=(y+1)/divisions;
      const s00=srcAt(u0,v0),s10=srcAt(u1,v0),s11=srcAt(u1,v1),s01=srcAt(u0,v1);
      const dx0=u0*width,dx1=u1*width,dy0=v0*height,dy1=v1*height;
      for(const [s,d] of [
        [[s00,s10,s11],[{x:dx0,y:dy0},{x:dx1,y:dy0},{x:dx1,y:dy1}]],
        [[s00,s11,s01],[{x:dx0,y:dy0},{x:dx1,y:dy1},{x:dx0,y:dy1}]],
      ] as Array<[[NormalizedPoint,NormalizedPoint,NormalizedPoint],[NormalizedPoint,NormalizedPoint,NormalizedPoint]]>){
        const m=affine(s,d);ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.beginPath();ctx.moveTo(d[0].x,d[0].y);ctx.lineTo(d[1].x,d[1].y);ctx.lineTo(d[2].x,d[2].y);ctx.closePath();ctx.clip();ctx.transform(m.a,m.b,m.c,m.d,m.e,m.f);ctx.drawImage(image,0,0);ctx.restore();
      }
    }
    output=canvas.toBuffer("image/png");
  }
  const adjustments=options.adjustments??{};
  const brightness=adjustments.brightness??0,contrast=adjustments.contrast??1;
  if(!Number.isFinite(brightness)||brightness < -0.2||brightness>0.2||!Number.isFinite(contrast)||contrast<0.8||contrast>1.25)throw new RequestError();
  let pipeline=sharp(output,{limitInputPixels:MAX_PIXELS(),failOn:"warning"});
  if(brightness!==0||contrast!==1)pipeline=pipeline.linear(contrast,brightness*255);
  if(adjustments.grayscale)pipeline=pipeline.greyscale();
  if(adjustments.sharpen)pipeline=pipeline.sharpen({sigma:0.7,m1:0.4,m2:0.7});
  let encoded=await pipeline.jpeg({quality:88,mozjpeg:true}).toBuffer();
  if(encoded.length>MAX_OUTPUT_BYTES())encoded=await sharp(output,{limitInputPixels:MAX_PIXELS()}).resize({width:Math.min(2800,MAX_SIDE()),height:Math.min(2800,MAX_SIDE()),fit:"inside",withoutEnlargement:true}).jpeg({quality:78,mozjpeg:true}).toBuffer();
  if(encoded.length>MAX_OUTPUT_BYTES())throw new RequestError(413);
  const dimensions=await sharp(encoded,{limitInputPixels:MAX_PIXELS()}).metadata();
  return {bytes:encoded,mime:"image/jpeg" as const,width:dimensions.width!,height:dimensions.height!,rotation,cropped:Boolean(options.corners),adjustments};
}

export async function imageFingerprints(input:Buffer) {
  const meta=await sharp(input,{limitInputPixels:MAX_PIXELS(),failOn:"warning"}).metadata();
  if(!meta.width||!meta.height||meta.width>MAX_SIDE()||meta.height>MAX_SIDE()||meta.width*meta.height>MAX_PIXELS())throw new RequestError(413);
  const {data}=await sharp(input,{limitInputPixels:MAX_PIXELS(),failOn:"warning"}).rotate().resize(9,8,{fit:"fill"}).greyscale().raw().toBuffer({resolveWithObject:true});
  let hash=0n;for(let y=0;y<8;y++)for(let x=0;x<8;x++){if(data[y*9+x]>data[y*9+x+1])hash|=1n<<BigInt(y*8+x);}
  return {sha256:createHash("sha256").update(input).digest("hex"),perceptual:hash.toString(16).padStart(16,"0")};
}

/** Conservative paper suggestion for high-contrast backgrounds. Never applies a crop by itself. */
export async function detectPageCorners(input:Buffer):Promise<{corners:NormalizedPoint[];confidence:number}|null>{
  const size=192;
  const {data,info}=await sharp(input,{limitInputPixels:MAX_PIXELS(),failOn:"warning"}).rotate().resize(size,size,{fit:"contain",background:"black"}).greyscale().raw().toBuffer({resolveWithObject:true});
  const w=info.width,h=info.height;
  // Resize can preserve aspect ratio; `contain` pads unused pixels. Find the light connected component.
  const mask=new Uint8Array(data.length),seen=new Uint8Array(data.length);
  for(let i=0;i<data.length;i++)mask[i]=data[i]>172?1:0;
  let best:number[]=[];
  for(let i=0;i<mask.length;i++)if(mask[i]&&!seen[i]){
    const queue=[i],component:number[]=[];seen[i]=1;
    for(let n=0;n<queue.length;n++){const at=queue[n];component.push(at);const x=at%w,y=Math.floor(at/w);for(const next of [x?at-1:-1,x+1<w?at+1:-1,y?at-w:-1,y+1<h?at+w:-1])if(next>=0&&mask[next]&&!seen[next]){seen[next]=1;queue.push(next);}}
    if(component.length>best.length)best=component;
  }
  const ratio=best.length/data.length;if(ratio<0.16||ratio>0.92)return null;
  let minX=w,maxX=0,minY=h,maxY=0;
  for(const at of best){const x=at%w,y=Math.floor(at/w);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
  if(minX<3||minY<3||maxX>w-4||maxY>h-4)return null;
  const points=best.map(i=>({x:(i%w)/Math.max(1,w-1),y:Math.floor(i/w)/Math.max(1,h-1)}));
  const select=(score:(p:NormalizedPoint)=>number,low:boolean)=>points.reduce((a,b)=>low?(score(a)<=score(b)?a:b):(score(a)>=score(b)?a:b));
  const corners=[select(p=>p.x+p.y,true),select(p=>p.x-p.y,false),select(p=>p.x+p.y,false),select(p=>p.x-p.y,true)];
  if(!validateCorners(corners))return null;
  const confidence=Math.min(0.89,0.58+Math.min(ratio,1-ratio)*0.7);
  return {corners,confidence};
}
