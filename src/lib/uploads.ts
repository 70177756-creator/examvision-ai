import sharp from "sharp";
import { validatePdf } from "./pdfValidation.mjs";
import { positive, RequestError } from "./security";

export const pagesLimit = () => positive("UPLOAD_PAGES", 6, 6);
const decodedLimit = () => positive("UPLOAD_DECODED_BYTES", 64000000, 80000000);
function dimensions(width: number, height: number) {
  const side = positive("UPLOAD_DIMENSION", 6000, 8000);
  if (!(width > 0 && height > 0 && width <= side && height <= side &&
      width * height * 4 <= decodedLimit())) throw new RequestError(413);
}

export function imageData(data: string) {
  const parts = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!parts) throw new RequestError();
  const bytes = Buffer.from(parts[2], "base64");
  if (bytes.toString("base64") !== parts[2]) throw new RequestError();
  return { bytes, mime: parts[1] };
}

export async function validateUpload(bytes: Buffer, mime: string, allowPdf = false) {
  if (!bytes.length) throw new RequestError();
  if (bytes.length > positive("UPLOAD_BYTES", 3000000, 3000000)) throw new RequestError(413);
  try {
    if (allowPdf && mime === "application/pdf") {
      try {
        return await validatePdf(bytes,pagesLimit(),decodedLimit(),positive("UPLOAD_DIMENSION",6000,8000));
      } catch (error) {
        throw new RequestError(error instanceof Error && ["limit","pages"].includes(error.message) ? 413 : 400);
      }
    }
    if (!["image/png","image/jpeg","image/webp"].includes(mime)) throw new RequestError();
    const image = sharp(bytes, { limitInputPixels: Math.floor(decodedLimit()/4), failOn: "warning" });
    const meta = await image.metadata();
    if ("image/" + meta.format !== mime || (meta.pages || 1) !== 1 || meta.depth !== "uchar") throw new RequestError();
    dimensions(meta.width, meta.height);
    await image.raw().toBuffer();
    return 1;
  } catch (err) {
    throw err instanceof RequestError ? err : new RequestError();
  }
}

/** Cheap server-side quality analysis of a tiny grayscale preview; client scores are never trusted. */
export async function analyzeImageQuality(bytes: Buffer) {
  const {data,info}=await sharp(bytes,{limitInputPixels:Math.floor(decodedLimit()/4),failOn:"warning"})
    .resize(160,120,{fit:"fill"}).greyscale().raw().toBuffer({resolveWithObject:true});
  const width=info.width,height=info.height;
  let brightness=0,paper=0,sharpness=0,count=0;
  for(let i=0;i<data.length;i++){brightness+=data[i];if(data[i]>=150&&data[i]<=250)paper++;}
  brightness/=data.length;
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){const i=y*width+x;sharpness+=Math.abs(4*data[i]-data[i-1]-data[i+1]-data[i-width]-data[i+width]);count++;}
  sharpness=count?sharpness/count:0;
  const issues:string[]=[];
  if(brightness<48||brightness>220)issues.push("poor_lighting");
  if(paper/data.length<0.12)issues.push("page_not_detected");
  if(sharpness<11.5)issues.push("low_sharpness");
  return {brightness:Number(brightness.toFixed(1)),sharpnessScore:Number(sharpness.toFixed(1)),passedQualityGate:issues.length===0,needsHumanReview:issues.length>0,confidence:issues.length?0.62:0.92,issues};
}
