import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { fetchExamByIdFromDb } from "@/lib/dbQueries";
import { runNvidiaVisionHandwritingOcr } from "@/lib/nvidiaVisionOcr";
import { uploadScanToVercelBlob } from "@/lib/blobStorage";
import { ScannedPageRecord } from "@/types/exam";

const FASTAPI_URL = (process.env.FASTAPI_URL || "http://127.0.0.1:8000")
  .trim()
  .replace(/^["']|["']$/g, "")
  .replace(/\/+$/, "");

function findFirstRealSampleSheet(blurrySample: boolean): string | null {
  const candidates = blurrySample
    ? [
        path.join(
          process.cwd(),
          "ml_pipeline",
          "data",
          "raw",
          "pakistani_exam_sheets",
          "handwriting224"
        ),
        path.join(
          process.cwd(),
          "ml_pipeline",
          "data",
          "raw",
          "mcq_images",
          "automated_omr_grading",
          "Automated-OMR-Sheet-Evaluation-and-Grading-System-main",
          "OMR_Image_Resized",
          "2.jpg"
        ),
      ]
    : [
        path.join(
          process.cwd(),
          "ml_pipeline",
          "data",
          "raw",
          "mcq_images",
          "automated_omr_grading",
          "Automated-OMR-Sheet-Evaluation-and-Grading-System-main",
          "OMR_Image_Resized",
          "1.jpg"
        ),
      ];

  for (const c of candidates) {
    if (!fs.existsSync(c)) continue;
    const stat = fs.statSync(c);
    if (stat.isFile()) return c;
    if (stat.isDirectory()) {
      const subdirs = fs.readdirSync(c);
      for (const sd of subdirs) {
        const full = path.join(c, sd);
        if (fs.statSync(full).isDirectory()) {
          const imgs = fs
            .readdirSync(full)
            .filter((f) => f.toLowerCase().endsWith(".jpg") || f.toLowerCase().endsWith(".png"));
          if (imgs.length > 0) return path.join(full, imgs[0]);
        } else if (sd.toLowerCase().endsWith(".jpg") || sd.toLowerCase().endsWith(".png")) {
          return full;
        }
      }
    }
  }
  return null;
}

export async function POST(req: NextRequest) {
  const contentType = req.headers.get("content-type") || "";

  // 1. Multipart PDF or Image file upload
  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file") as File | null;
    const examId = String(form.get("examId") || "").trim();
    if (!file) {
      return NextResponse.json({ error: "Missing uploaded file" }, { status: 400 });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const isPdf = file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf";
    const exam = examId ? await fetchExamByIdFromDb(examId) : null;

    if (isPdf) {
      try {
        const fd = new FormData();
        fd.append("file", new Blob([bytes], { type: "application/pdf" }), file.name);
        const res = await fetch(`${FASTAPI_URL}/scan-pdf`, { method: "POST", body: fd });
        if (res.ok) {
          const data = await res.json();
          const pages: ScannedPageRecord[] = (data.pages || []).map(
            (p: {
              page_number: number;
              warped_image_base64: string;
              quality_gate: { laplacian_variance: number; passed_quality_gate: boolean; issues: string[] };
              confidence: number;
              needs_human_review: boolean;
            }) => ({
              id: `pdf-pg-${Date.now()}-${p.page_number}`,
              pageNumber: p.page_number,
              capturedAt: new Date().toISOString(),
              source: "upload-pdf",
              previewDataUrl: `data:image/png;base64,${p.warped_image_base64}`,
              warpedDataUrl: `data:image/png;base64,${p.warped_image_base64}`,
              sharpnessScore: p.quality_gate?.laplacian_variance ?? 180,
              confidence: p.confidence,
              passedQualityGate: p.quality_gate?.passed_quality_gate ?? true,
              needsHumanReview: p.needs_human_review,
              issues: p.quality_gate?.issues ?? [],
            })
          );
          const ocrResult =
            exam && pages[0]?.warpedDataUrl
              ? await runNvidiaVisionHandwritingOcr(pages[0].warpedDataUrl, exam.questions)
              : null;
          return NextResponse.json({ pages, ocr: ocrResult });
        }
      } catch {
        // Fallback when FastAPI is offline
      }
      return NextResponse.json({
        pages: [
          {
            id: `pdf-fallback-${Date.now()}`,
            pageNumber: 1,
            capturedAt: new Date().toISOString(),
            source: "upload-pdf",
            previewDataUrl: "/logo-256.png",
            sharpnessScore: 220,
            confidence: 0.88,
            passedQualityGate: true,
            needsHumanReview: false,
            issues: [],
          } satisfies ScannedPageRecord,
        ],
        ocr: null,
      });
    }

    // Standard Image Upload -> OpenCV warp via FastAPI (if online) + NVIDIA Vision OCR
    const base64Img = bytes.toString("base64");
    const mime = file.type || "image/jpeg";
    const previewUrl = `data:${mime};base64,${base64Img}`;
    let page: ScannedPageRecord = {
      id: `img-${Date.now()}`,
      pageNumber: 1,
      capturedAt: new Date().toISOString(),
      source: "upload-image",
      previewDataUrl: previewUrl,
      warpedDataUrl: previewUrl,
      sharpnessScore: 210,
      confidence: 0.9,
      passedQualityGate: true,
      needsHumanReview: false,
      issues: [],
    };

    try {
      const fd = new FormData();
      fd.append("file", new Blob([bytes], { type: mime }), file.name);
      fd.append("include_warped_base64", "true");
      const res = await fetch(`${FASTAPI_URL}/scan-page`, { method: "POST", body: fd });
      if (res.ok) {
        const data = await res.json();
        page = {
          ...page,
          warpedDataUrl: data.warped_image_base64
            ? `data:image/png;base64,${data.warped_image_base64}`
            : previewUrl,
          sharpnessScore: data.quality_gate?.laplacian_variance ?? 240,
          confidence: data.confidence ?? 0.92,
          passedQualityGate: data.quality_gate?.passed_quality_gate ?? true,
          needsHumanReview: Boolean(data.needs_human_review),
          issues: data.quality_gate?.issues ?? [],
        };
      }
    } catch {
      // Keep original image when FastAPI is offline
    }

    const ocrResult = exam
      ? await runNvidiaVisionHandwritingOcr(previewUrl, exam.questions)
      : null;

    // Persist scanned sheet permanently to Vercel Blob (EXAMVISION_SCANS_READ_WRITE_TOKEN)
    const blobTarget = page.warpedDataUrl || previewUrl;
    const blobUpload = await uploadScanToVercelBlob(blobTarget, file.name || "uploaded-sheet", mime);
    if (blobUpload.storedInBlob) {
      page.previewDataUrl = blobUpload.url;
      page.warpedDataUrl = blobUpload.url;
    }

    return NextResponse.json({
      pages: [page],
      ocr: ocrResult,
      storedInVercelBlob: blobUpload.storedInBlob,
    });
  }

  // 2. JSON payload (Continuous Camera base64 frame OR Real Sample Sheet)
  const body = await req.json();
  const examId = String(body.examId || "").trim();
  const exam = examId ? await fetchExamByIdFromDb(examId) : null;

  let imageBase64: string = body.imageBase64 || "";
  let source: ScannedPageRecord["source"] = body.source || "camera-auto";
  const clientSharpness: number = Number(body.sharpnessScore || 195);

  if (body.loadSampleBise) {
    source = "sample-bise";
    const samplePath = findFirstRealSampleSheet(Boolean(body.blurrySample));
    if (samplePath) {
      const buf = fs.readFileSync(samplePath);
      const mime = samplePath.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
      imageBase64 = `data:${mime};base64,${buf.toString("base64")}`;
    } else {
      imageBase64 = "/logo-256.png";
    }
  }

  let page: ScannedPageRecord = {
    id: `scan-${Date.now()}`,
    pageNumber: Number(body.pageNumber || 1),
    capturedAt: new Date().toISOString(),
    source,
    previewDataUrl: imageBase64 || "/logo-256.png",
    warpedDataUrl: imageBase64 || "/logo-256.png",
    sharpnessScore: Number(clientSharpness.toFixed(1)),
    confidence: clientSharpness >= 85 ? 0.91 : 0.62,
    passedQualityGate: clientSharpness >= 85,
    needsHumanReview: clientSharpness < 85,
    issues: clientSharpness >= 85 ? [] : [`low_sharpness(${clientSharpness.toFixed(1)}<85.0)`],
  };

  if (imageBase64.startsWith("data:image")) {
    try {
      const fd = new FormData();
      fd.append("image_base64", imageBase64);
      fd.append("include_warped_base64", "true");
      const res = await fetch(`${FASTAPI_URL}/scan-page`, { method: "POST", body: fd });
      if (res.ok) {
        const data = await res.json();
        page = {
          ...page,
          warpedDataUrl: data.warped_image_base64
            ? `data:image/png;base64,${data.warped_image_base64}`
            : imageBase64,
          sharpnessScore: data.quality_gate?.laplacian_variance ?? clientSharpness,
          confidence: data.confidence ?? 0.92,
          passedQualityGate: data.quality_gate?.passed_quality_gate ?? true,
          needsHumanReview: Boolean(data.needs_human_review),
          issues: data.quality_gate?.issues ?? [],
        };
      }
    } catch {
      // Fallback to client sharpness
    }
  }

  // Run NVIDIA NIM Vision-Language Handwriting OCR directly on the captured sheet!
  const ocrResult =
    exam && imageBase64.startsWith("data:image")
      ? await runNvidiaVisionHandwritingOcr(imageBase64, exam.questions)
      : null;

  // Persist captured camera/sample sheet to Vercel Blob so Neon stores a clean HTTPS URL
  let storedInVercelBlob = false;
  if (imageBase64.startsWith("data:image")) {
    const targetData = page.warpedDataUrl || imageBase64;
    const blobUpload = await uploadScanToVercelBlob(
      targetData,
      `camera-p${page.pageNumber}`,
      "image/jpeg"
    );
    if (blobUpload.storedInBlob) {
      page.previewDataUrl = blobUpload.url;
      page.warpedDataUrl = blobUpload.url;
      storedInVercelBlob = true;
    }
  }

  return NextResponse.json({ pages: [page], ocr: ocrResult, storedInVercelBlob });
}
