export const ocrProblems = {
  provider_unavailable: { status: 503, message: "NVIDIA Vision is temporarily unavailable. Your page is saved.", retryable: true },
  provider_rate_limited: { status: 429, message: "NVIDIA Vision has reached its request limit. Your page is saved.", retryable: true },
  timeout: { status: 504, message: "NVIDIA Vision took too long to respond. Your page is saved.", retryable: true },
  invalid_response: { status: 502, message: "NVIDIA Vision returned unreadable results. No answers were saved.", retryable: true },
  provider_connection: { status: 503, message: "The connection to NVIDIA Vision was interrupted. Your page is saved.", retryable: true },
  provider_auth: { status: 502, message: "NVIDIA Vision rejected the application's credentials. Ask an administrator to check access.", retryable: false },
  provider_model: { status: 502, message: "The configured NVIDIA Vision model is unavailable to this application. Ask an administrator to check access.", retryable: false },
  provider_request: { status: 422, message: "NVIDIA Vision rejected the image request. Check the saved image or enter answers manually.", retryable: false },
  configuration: { status: 503, message: "NVIDIA Vision is not configured. Ask an administrator to check the OCR settings.", retryable: false },
  source_unavailable: { status: 503, message: "The saved private page could not be opened. Try again once storage is available.", retryable: true },
  source_invalid: { status: 422, message: "The saved page could not be read as an image. Check the original or correct the page.", retryable: false },
  service_busy: { status: 429, message: "The scan service reached its request limit. Your page is saved.", retryable: true },
  service_unavailable: { status: 503, message: "The scan service did not confirm the result. Check the saved page before retrying.", retryable: true },
  processing: { status: 409, message: "This page is already processing. Check its saved result shortly.", retryable: true },
  different_exam: { status: 409, message: "This page was read using a different exam. Open that exam to review its answers.", retryable: false },
  access: { status: 403, message: "Access to this page is unavailable. Check your sign-in and selected exam.", retryable: false },
  unknown: { status: 400, message: "This page could not be read. Check the saved page or enter answers manually.", retryable: false },
} as const;

export type OcrCode = keyof typeof ocrProblems;

export interface OcrFailure {
  code: OcrCode;
  retryAt: number;
  automatic: boolean;
}

export const retryWindowMs = 120_000;
export const maxAttempts = 3;
export const maxAutoWaitMs = 12_000;

export interface OcrAttempt extends OcrFailure {
  kind: "ocr_failure";
  attempts: number;
  windowStartedAt: number;
}

export function nextOcrAttempt(
  previous: OcrAttempt | undefined,
  code: OcrCode,
  now: number,
  providerDelayMs = 0,
  allowAutomatic = false,
): OcrAttempt {
  const inWindow = previous && now < previous.windowStartedAt + retryWindowMs;
  const attempts = inWindow ? previous.attempts + 1 : 1;
  const windowStartedAt = inWindow ? previous.windowStartedAt : now;
  const baseDelay = code === "provider_rate_limited" ? 30_000 : code === "timeout" ? 15_000 : 4_000;
  const delay = Math.max(providerDelayMs, baseDelay * 2 ** (attempts - 1));
  const retryAt = Math.min(Number.MAX_SAFE_INTEGER, Math.max(now + delay, attempts >= maxAttempts ? windowStartedAt + retryWindowMs : 0));
  return {
    kind: "ocr_failure", code, attempts, windowStartedAt, retryAt,
    automatic: allowAutomatic && code === "provider_unavailable" && attempts < maxAttempts && delay <= maxAutoWaitMs,
  };
}

export function retrySeconds(retryAt: number, now = Date.now()) {
  return Math.max(0, Math.ceil((retryAt - now) / 1000));
}

export function retryHint(failure: OcrFailure, now = Date.now()) {
  const seconds = retrySeconds(failure.retryAt, now);
  if (!ocrProblems[failure.code].retryable) return "You can review the page and enter answers manually.";
  if (!seconds) return "Retry available. The saved page will be reused.";
  const wait = seconds > 60 ? Math.ceil(seconds / 60) + " min" : seconds + " sec";
  return "Retry available in " + wait + ".";
}
