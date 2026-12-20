import { maxAutoWaitMs, ocrProblems, type OcrCode, type OcrFailure } from "./ocrRecovery";
import type { VisionOcrResult } from "./nvidiaVisionOcr";
import type { ScannedPageRecord } from "@/types/exam";

export class StudentOcrError extends Error {
  constructor(readonly failure: OcrFailure) {
    super(ocrProblems[failure.code].message);
  }
}

function apiFailure(response: Response, code: unknown, autoRetry: boolean): OcrFailure {
  const fallback = response.status === 429 ? "service_busy" : response.status === 503 ? "service_unavailable"
    : response.status === 409 ? "processing" : [401, 403, 404].includes(response.status) ? "access" : "unknown";
  const known = typeof code === "string" && Object.hasOwn(ocrProblems, code) ? code as OcrCode : fallback;
  const raw = response.headers.get("retry-after");
  const seconds = raw === null ? ([409, 429, 503].includes(response.status) ? 8 : 0) : Number(raw);
  const ms = Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : Math.max(0, (Date.parse(raw ?? "") || Date.now()) - Date.now());
  return { code: known, retryAt: Date.now() + ms, automatic: known === "provider_unavailable" && autoRetry };
}

export interface SavedOcrResult {
  ocr: VisionOcrResult;
  ocrVersion: number;
}

export async function requestStudentOcr(
  page: Pick<ScannedPageRecord, "id" | "pageNumber">,
  examId: string,
  onBackoff: (failure: OcrFailure) => void,
  signal: AbortSignal,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<SavedOcrResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    let response: Response;
    try {
      response = await fetch("/api/scan/pages/" + encodeURIComponent(page.id) + "/ocr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ examId, pageNumber: page.pageNumber }),
        signal,
      });
    } catch {
      signal.throwIfAborted();
      throw new StudentOcrError({ code: "service_unavailable", retryAt: Date.now() + 8000, automatic: false });
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data?.ocr?.usedVisionApi && Number.isSafeInteger(data.ocrVersion)) return data;
    if (response.ok) {
      throw new StudentOcrError({ code: "invalid_response", retryAt: Date.now() + 4000, automatic: false });
    }
    const failure = apiFailure(response, data?.code, data?.autoRetry === true);
    const delay = failure.retryAt - Date.now();
    if (attempt === 0 && failure.automatic && delay > 0 && delay <= maxAutoWaitMs) {
      onBackoff(failure);
      await sleep(delay + 100);
      continue;
    }
    throw new StudentOcrError(failure);
  }
  throw new Error("OCR retry limit reached");
}
