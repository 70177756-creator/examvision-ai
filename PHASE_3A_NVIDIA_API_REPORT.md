# ExamVision AI — Phase 3A Report: NVIDIA NIM API Verification & Provider Architecture

**Date:** 2026-12-18<br>
**Branch:** `refactor/llm-only-architecture` (not pushed to `main`)<br>
**References:** `PROJECT_AUDIT.md`, `PHASE_2_CLEANUP_REPORT.md`<br>
**Secrets Policy:** Zero API keys, tokens, or credentials are exposed anywhere in this report.

---

## 1. Existing NVIDIA Integration Findings

Inspection of `src/lib/nvidiaVisionOcr.ts`, `src/app/api/grade/route.ts`, `src/app/api/scan/route.ts`, `src/lib/appConfig.ts`, `src/types/exam.ts`, `.env`, `.env.local`, and `.env.example` revealed:

1. **Fragmented Key & Provider Resolution**:
   - `nvidiaVisionOcr.ts` checked `NVIDIA_API_KEY`, then `AI_API_KEY`, then `VLM_API_KEY`, and fell back silently to Google Gemini if a non-`nvapi-` key was resolved.
   - `src/app/api/grade/route.ts` checked `AI_API_KEY || VLM_API_KEY || GEMINI_API_KEY || NVIDIA_API_KEY` (meaning `GEMINI_API_KEY` took priority over `NVIDIA_API_KEY` if `VLM_API_KEY` was unset!), and was **disabled by default** because `appConfig.preferSelfTrainedModelOnly` defaulted to `true`.
2. **No Shared Retry / Backoff / Timeout / Error Classification Layer**:
   - Vision OCR used a hardcoded 35s `AbortController` with zero retry/backoff on HTTP 429 or 5xx, and grading had no timeout at all.
3. **Environment Variable Mismatch**:
   - Root `.env` contained `NVIDIA_API_KEY` and `GEMINI_API_KEY`, but did **not** define `NVIDIA_API_BASE`, `NVIDIA_VISION_MODEL`, `NVIDIA_GRADING_MODEL`, `NVIDIA_REQUEST_TIMEOUT_MS`, or `NVIDIA_MAX_RETRIES`.
   - `.env.local` and `.env.example` still referenced legacy `VLM_PROVIDER`, `VLM_MODEL`, and `VLM_API_KEY`.

---

## 2. Verified NVIDIA NIM API Connectivity

Tested directly against `https://integrate.api.nvidia.com/v1` using the existing `NVIDIA_API_KEY`:

- **Authentication**: **PASS** (`NVIDIA_API_KEY` present with valid `nvapi-` prefix; `GET /v1/models` returned **HTTP 200**).
- **Endpoint Latency**: `270 ms` – `468 ms` for catalog discovery (`x-request-id` header returned).
- **Catalog Size**: **33 models** listed on this NVIDIA NIM account.
- **Rate-Limit Headers**: `GET /v1/models` and `POST /v1/chat/completions` did not return explicit `x-ratelimit-*` headers on HTTP 200 responses; `NvidiaClient` handles HTTP `429` dynamically via `Retry-After` header + exponential backoff.

---

## 3. Accessible Models Tested & Comparison

### A. Vision / Multimodal Models (Live Benchmarks)

| Model ID | HTTP Status | Printed Exam Sheet Latency | Handwritten Photo Latency | Accuracy & JSON Quality | Verdict |
|---|---:|---:|---:|---|---|
| **`nvidia/nemotron-3.5-super-vl-120b-a12b`** | **200 OK** | **748 ms – 1,199 ms** | **1,615 ms – 3,415 ms** | Exact MCQ (`B`, `C`), exact math (`5`, `12x^2 - 2`), clean cursive transcription, strict valid JSON | **RECOMMENDED PRIMARY VISION MODEL** |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | **200 OK** | **1,145 ms** | *(not benchmarked separately)* | Accurate printed extraction (returned `"Newton"` text rather than letter `"B"` on Q1), strict valid JSON | Good secondary/backup vision model |
| `google/gemma-3-12b-it` | **404 Not Found** | 248 ms (err) | 328 ms (err) | Listed in `/v1/models` but **inaccessible** for this account (`Function not found for account`) | **REJECT (Inaccessible)** |

### B. Grading & Reasoning Models (Live Benchmarks)

Tested on a 5-mark quadratic factoring problem (`2x^2 - 8x + 6 = 0`) with a 3-part marking rubric where the student factored out `2` correctly (`+1`), made a sign error `(x-1)(x+3)=0`, and found one correct root `x=1` (`+1`) and one wrong root `x=-3` (`0`) — expected partial score `~2/5` (or `1/5` strict):

| Model ID | HTTP Status | Latency | Valid JSON? | Partial-Credit Score & Details | Tokens (Prompt / Comp / Total) | Verdict |
|---|---:|---:|---|---|---:|---|
| **`nvidia/nemotron-3.5-lightning-30b-a3b`** | **200 OK** | **672 ms – 2,764 ms** | **Yes** | **`2/5`**, 1 mistake, 1 deduction, `conf=0.95`; fast & consistent | 252 / 184 / 436 | **RECOMMENDED PRIMARY GRADING MODEL** |
| `qwen/qwen4-35b-a3b` | **200 OK** | **2,992 ms** | **Yes** | `3/5` (slightly generous), 2 mistakes, 1 deduction, `conf=0.97` | 261 / 318 / 579 | Strong configurable alternative |
| `nvidia/nemotron-3-ultra-550b-a55b` | **200 OK** | **9,554 ms** | **Yes** | `1/5` (strictest), 2 mistakes, 2 deductions, `conf=1.0` | 252 / 276 / 528 | Strong high-rigor option (3.5x slower) |
| `moonshotai/kimi-k3.1-pro` | **Timeout** | **45,164 ms** | **No** | Read timeout at 45s | — | **REJECT (Too slow for live web grading)** |

### Final Model Recommendations
- **Primary Vision Model (`NVIDIA_VISION_MODEL`)**: `nvidia/nemotron-3.5-super-vl-120b-a12b`
  - Fast (~0.75–1.6s), NVIDIA-native, handles printed equations, MCQs, and real cursive handwriting in strict JSON.
- **Primary Grading & Reasoning Model (`NVIDIA_GRADING_MODEL`)**: `nvidia/nemotron-3.5-lightning-30b-a3b`
  - Fast (~0.7–2.8s), accurate partial-credit math & rubric grading, strict JSON adherence, fits comfortably inside Vercel serverless execution limits even for multi-question exams. (Easily switchable to `nvidia/nemotron-3-ultra-550b-a55b` or `qwen/qwen4-35b-a3b` via `NVIDIA_GRADING_MODEL` with zero code changes.)

---

## 4. Standardized Environment Configuration

Added to local `.env` (preserving all existing DB, Blob, Auth, PII, `NVIDIA_API_KEY`, `GEMINI_API_KEY`, `FASTAPI_URL`, and Git keys) and documented with placeholders in `.env.example`:

- `NVIDIA_API_KEY` *(existing, preserved)*
- `NVIDIA_API_BASE="https://integrate.api.nvidia.com/v1"`
- `NVIDIA_VISION_MODEL="nvidia/nemotron-3.5-super-vl-120b-a12b"`
- `NVIDIA_GRADING_MODEL="nvidia/nemotron-3.5-lightning-30b-a3b"`
- `NVIDIA_REQUEST_TIMEOUT_MS="45000"`
- `NVIDIA_MAX_RETRIES="2"`

**Data Privacy Guarantee**: `src/lib/nvidiaClient.ts` does **not** require `VLM_API_KEY`, `VLM_MODEL`, or `VLM_PROVIDER`, and **never** transmits student documents to Gemini or any other third-party provider automatically.

---

## 5. Reusable NVIDIA API Client (`src/lib/nvidiaClient.ts`)

Implemented a centralized, server-side-only provider module with:
- Browser-execution guard (`CLIENT_SIDE_FORBIDDEN`) ensuring credentials can never leak into client bundles.
- Typed `NvidiaApiError` separating **permanent errors** (`CONFIG_ERROR`, `AUTH_ERROR` 401/403, `MODEL_NOT_FOUND` 404, `BAD_REQUEST` 400, `PARSE_ERROR`) from **retryable errors** (`RATE_LIMITED` 429, `SERVER_ERROR` 5xx, `TIMEOUT`, `NETWORK_ERROR`).
- Methods: `checkHealth()`, `inferText()`, `inferJson<T>()`, `inferVision()`, `inferVisionJson<T>()`, `getSafeNvidiaConfigSnapshot()`, `parseStructuredJson<T>()`.
- Request timeouts (`AbortController`), bounded retries (`NVIDIA_MAX_RETRIES`), exponential backoff with jitter, HTTP `429 Retry-After` header parsing, token usage & latency reporting, injectable `fetchImpl`/`sleepImpl` for deterministic testing, and safe structured logs (never logging API keys or student content).

---

## 6. Verification Results (Live vs. Mocked)

### Live API Tests (Executed Against Real NVIDIA NIM)
| # | Test Case | Model Used | Observed Latency | Tokens | Result |
|---|---|---|---:|---:|---|
| 0 | Health & Catalog Check (`checkHealth`) | `/v1/models` | 270 ms | — | **PASS** (33 models; both primary models listed) |
| 1 | Basic Text Reasoning (`180 km / 3 h`) | `nvidia/nemotron-3.5-lightning-30b-a3b` | 672 ms | 61 | **PASS** (`"The train's average speed is 60 km/h."`) |
| 2 | Mathematical Calculation (`(15*4)+(84/7)-9`) | `nvidia/nemotron-3.5-lightning-30b-a3b` | 1,523 ms | 183 | **PASS** (`63` with step-by-step PEMDAS) |
| 3 | Structured JSON Grading Response | `nvidia/nemotron-3.5-lightning-30b-a3b` | 731 ms | 121 | **PASS** (`{"awardedMarks":2,"maxMarks":2,"mistakes":[],"confidence":0.98}`) |
| 4 | Printed Document Image Understanding | `nvidia/nemotron-3.5-super-vl-120b-a12b` | 748 ms | 359 | **PASS** (`{"q1_answer":"12x^2 - 2","q2_option":"C"}`) |
| 5 | Handwritten Notebook Image Understanding | `nvidia/nemotron-3.5-super-vl-120b-a12b` | 1,615 ms | 473 | **PASS** (`{"lines":["27-11-16","Implementation","Friday"],"confidence":0.95}`) |

### Mocked / Deterministic Unit Tests (Zero API Calls)
| # | Test Case | Verified Behavior | Result |
|---|---|---|---|
| 6 | Invalid Config & Permanent Auth Failure | Missing key → `CONFIG_ERROR`; non-`nvapi-` prefix → `CONFIG_ERROR`; HTTP 401 → `AUTH_ERROR` with `retryable: false` and `attempts === 1` | **PASS** |
| 7 | Rate-Limit (429), Timeout & JSON Fences | HTTP 429 with `Retry-After: 1` sleeps `1000ms` and succeeds on attempt 2; `AbortError` retries `maxRetries + 1` times then throws retryable `TIMEOUT`; fenced markdown JSON parses cleanly | **PASS** |

### TypeScript & Production Build Verification
- `npx tsc --noEmit`: **PASS** (`TSC_EXIT=0`, 0 errors)
- `npm run build`: **PASS** (`BUILD_EXIT=0`, 15/15 routes compiled cleanly)
- Existing `/api/grade`, `/api/scan`, `ml_pipeline/`, DB, auth, payments, and frontend remain **untouched**.

---

## 7. Observed Limitations & Operational Notes

1. **Catalog vs. Account Entitlement**: Some models listed in `/v1/models` (e.g., `google/gemma-3-12b-it`) return HTTP 404 on inference for this account. Always verify any new model ID before changing `NVIDIA_VISION_MODEL` or `NVIDIA_GRADING_MODEL`.
2. **Token Budget for Step-by-Step Math**: During testing, `maxTokens: 80` truncated a verbose PEMDAS math explanation before the final answer; grading prompts in Phase 3B should allocate `maxTokens >= 800` for multi-step math/rubric JSON responses.
3. **Thinking Mode Toggle**: Passing `chat_template_kwargs: { enable_thinking: false }` keeps Nemotron/Qwen latency low (~0.7–2.8s) and avoids burning tokens on hidden chain-of-thought when structured JSON is requested. `NvidiaClient` sets this automatically when `disableThinking: true` (default).
4. **Multilingual Urdu/Arabic Handwriting**: `nvidia/nemotron-3.5-super-vl-120b-a12b` handled English/math/cursive cleanly; dedicated Urdu/Arabic handwritten board sheets should be spot-tested in Phase 3B when real sample sheets are uploaded.

---

## 8. Files Created / Modified

- **Created**: `src/lib/nvidiaClient.ts`
- **Created**: `PHASE_3A_NVIDIA_API_REPORT.md`
- **Modified**: `.env.example` (documented NVIDIA NIM placeholders only)
- **Modified (Local Only, Gitignored)**: `.env` (appended `NVIDIA_API_BASE`, `NVIDIA_VISION_MODEL`, `NVIDIA_GRADING_MODEL`, `NVIDIA_REQUEST_TIMEOUT_MS`, `NVIDIA_MAX_RETRIES`)

---

## 9. Manual Actions Required From You

- **No urgent action required right now** (production on `main` is untouched).
- **Before deploying Phase 3B/3C to Vercel later**: Ensure `NVIDIA_API_KEY` is present in Vercel Project Settings → Environment Variables, and optionally add `NVIDIA_VISION_MODEL` (`nvidia/nemotron-3.5-super-vl-120b-a12b`) and `NVIDIA_GRADING_MODEL` (`nvidia/nemotron-3.5-lightning-30b-a3b`) (both also default cleanly in `src/lib/nvidiaClient.ts`).
