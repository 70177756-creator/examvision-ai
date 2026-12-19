import { guarded, positive, limit, RequestError } from "@/lib/security";
import { NextRequest, NextResponse } from "next/server";
import { fetchExamByIdFromDb } from "@/lib/dbQueries";
import { analyzeImageQuality, imageData, validateUpload } from "@/lib/uploads";
import { storeImage, privateOptions } from "@/lib/blobStorage";
import { ScannedPageRecord } from "@/types/exam";
import { referencePdf } from "@/lib/referencePdf";
import { getCurrentSessionUser } from "@/lib/auth";
import { consumeUserPageQuota } from "@/lib/quotaAndSettings";
import { getDbConnection } from "@/db";
import { sql } from "drizzle-orm";
import { persistScanPage } from "@/lib/scanPageStore";

export const maxDuration = 60;

async function handlePOST(
  req: NextRequest,
  user: NonNullable<Awaited<ReturnType<typeof getCurrentSessionUser>>>,
  onCharged = () => {},
) {
  let bytes: Buffer, mime: string, examId: string, source: ScannedPageRecord["source"];
  let start = 1;
  if (req.headers.get("content-type")?.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (
      !(file instanceof File) ||
      [...form.values()].filter((v) => typeof v !== "string").length > positive("UPLOAD_FILES", 1, 1)
    )
      throw new RequestError();
    bytes = Buffer.from(await file.arrayBuffer());
    mime = file.type;
    examId = String(form.get("examId") || "").trim();
    source = mime === "application/pdf" ? "upload-pdf" : "upload-image";
  } else {
    const body = await req.json();
    examId = String(body.examId || "").trim();
    if (examId && !(await fetchExamByIdFromDb(examId, user.id))) throw new RequestError(404);
    ({ bytes, mime } = imageData(body.imageBase64 || ""));
    source = body.source === "camera-manual" ? "camera-manual" : "camera-auto";
    if (Number.isSafeInteger(body.pageNumber) && body.pageNumber > 0) start = body.pageNumber;
  }
  if (source.startsWith("upload") && examId && !(await fetchExamByIdFromDb(examId, user.id)))
    throw new RequestError(404);
  const count = await validateUpload(bytes, mime, source === "upload-pdf");
  const images: Buffer[] = [];
  if (source === "upload-pdf") {
    for (let i = 0; i < count; i++) {
      const { image } = await referencePdf(bytes, i + 1, true);
      if (!image) throw new RequestError();
      const jpeg = Buffer.from(image);
      await validateUpload(jpeg, "image/jpeg");
      images.push(jpeg);
    }
    mime = "image/jpeg";
  } else images.push(bytes);
  const quotaCheck = await charge(user.id, count);
  if (quotaCheck instanceof Response) return quotaCheck;
  onCharged();
  const pages: ScannedPageRecord[] = [];
  for (const image of images) {
    const ref = await storeImage(
      "data:" + mime + ";base64," + image.toString("base64"),
      user.id,
      "scan",
    );
    const page: ScannedPageRecord = {
      id: crypto.randomUUID(),
      pageNumber: start + pages.length,
      capturedAt: new Date().toISOString(),
      source,
      originalDataUrl: ref,
      previewDataUrl: ref,
      warpedDataUrl: ref,
      ...(await analyzeImageQuality(image)),
    };
    await persistScanPage(page, user.id, image);
    pages.push(page);
  }
  return NextResponse.json({ pages, storedInVercelBlob: true, quota: quotaCheck.quota });
}

export const POST = guarded(async (req: NextRequest) => {
  const user = await getCurrentSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  await limit("SCAN", user.id);
  await limit("UPLOAD", user.id);
  const requestId = req.headers.get("idempotency-key");
  if (!requestId) return handlePOST(req, user);
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId)) throw new RequestError();
  const { db } = await getDbConnection();
  await db!.execute(sql`DELETE FROM scan_request_results WHERE created_at < now() - interval '7 days'`);
  const reserved = await db!.execute(
    sql`INSERT INTO scan_request_results(owner_id,request_id) VALUES(${user.id},${requestId}::uuid) ON CONFLICT DO NOTHING RETURNING request_id`,
  );
  if (!reserved.rows.length) {
    const cached = (
      await db!.execute(
        sql`SELECT response_status,response FROM scan_request_results WHERE owner_id=${user.id} AND request_id=${requestId}::uuid`,
      )
    ).rows[0] as
      { response_status: number | null; response: Record<string, unknown> | null } | undefined;
    if (cached?.response)
      return NextResponse.json(cached.response, { status: cached.response_status ?? 200 });
    return NextResponse.json(
      {
        error: "scan_request_in_progress",
        message: "This upload is already processing. Retry the same request shortly.",
      },
      { status: 409, headers: { "Retry-After": "2" } },
    );
  }
  let charged = false;
  const response = await handlePOST(req, user, () => {
    charged = true;
  }).catch(async (error) => {
    if (!charged)
      await db!.execute(
        sql`DELETE FROM scan_request_results WHERE owner_id=${user.id} AND request_id=${requestId}::uuid AND response IS NULL`,
      );
    throw error;
  });
  if (response.status === 402) {
    await db!.execute(
      sql`DELETE FROM scan_request_results WHERE owner_id=${user.id} AND request_id=${requestId}::uuid AND response IS NULL`,
    );
    return response;
  }
  if (response.status < 500) {
    const payload = await response
      .clone()
      .json()
      .catch(() => null);
    if (payload) {
      // Keep only opaque page references and operational metadata; OCR answer text is not part of this retry cache.
      if (typeof payload === "object" && payload !== null)
        delete (payload as Record<string, unknown>).ocr;
      await db!.execute(
        sql`UPDATE scan_request_results SET response_status=${response.status},response=${JSON.stringify(payload)}::jsonb WHERE owner_id=${user.id} AND request_id=${requestId}::uuid AND response IS NULL`,
      );
    }
  }
  return response;
});

async function charge(userId: string, count: number) {
  privateOptions();
  // Enforce daily free scan quota (10 pages/day) or active subscription monthly limit
  const quotaCheck = await consumeUserPageQuota(userId, count);
  if (!quotaCheck.allowed) {
    return NextResponse.json(
      { error: quotaCheck.error, quota: quotaCheck.quota, quotaExceeded: true },
      { status: 402 },
    );
  }

  return quotaCheck;
}
