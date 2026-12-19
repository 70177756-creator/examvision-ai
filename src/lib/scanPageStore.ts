import { sql } from "drizzle-orm";
import { getDbConnection } from "@/db";
import type { ScannedPageRecord } from "@/types/exam";
import { imageData } from "./uploads";
import { detectPageCorners, imageFingerprints } from "./imageProcessing";

const idFromRef=(ref?:string)=>{
  const id=ref?.startsWith("/api/files/")?ref.slice("/api/files/".length):"";
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))throw new Error("Private image reference required");
  return id;
};

export async function persistScanPage(page:ScannedPageRecord,ownerId:string,originalBytes:Buffer,ocr?:Record<string,unknown>|null){
  const {db}=await getDbConnection();
  const originalId=idFromRef(page.originalDataUrl??page.previewDataUrl);
  const correctedId=idFromRef(page.warpedDataUrl??page.previewDataUrl);
  const fingerprints=await imageFingerprints(originalBytes);
  page.duplicateFingerprint=fingerprints;
  const boundary=await detectPageCorners(originalBytes);
  if(boundary){page.detectedCorners=boundary.corners;page.boundaryConfidence=boundary.confidence;}
  page.processingStatus="original";
  const successfulOcr=Boolean(ocr&&ocr.usedVisionApi===true);
  page.ocrStatus=successfulOcr?"complete":ocr?"failed":"not_run";
  page.ocrVersion=successfulOcr?1:0;
  await db!.execute(sql`INSERT INTO scan_pages(owner_id,page_id,original_document_id,corrected_document_id,transformations,quality,exact_fingerprint,perceptual_fingerprint,ocr_status,ocr_version,ocr_history)
    VALUES(${ownerId},${page.id}::uuid,${originalId}::uuid,${correctedId}::uuid,${JSON.stringify(page.transformations??{})}::jsonb,${JSON.stringify({sharpnessScore:page.sharpnessScore,confidence:page.confidence,passedQualityGate:page.passedQualityGate,needsHumanReview:page.needsHumanReview,issues:page.issues,boundaryConfidence:page.boundaryConfidence})}::jsonb,${fingerprints.sha256},${fingerprints.perceptual},${page.ocrStatus},${page.ocrVersion},${JSON.stringify(ocr?[{version:1,result:ocr,createdAt:new Date().toISOString()}]:[])}::jsonb)
    ON CONFLICT(owner_id,page_id) DO NOTHING`);
}

export { idFromRef };
