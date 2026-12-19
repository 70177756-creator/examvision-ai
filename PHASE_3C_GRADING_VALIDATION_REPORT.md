# ExamVision AI — Phase 3C Report: Comprehensive Grading Validation, Evidence Grounding & Independent AI Verification

**Date:** 2026-12-18<br>
**Branch:** `refactor/llm-only-architecture` (not pushed to `main`)<br>
**Phase 3B Baseline:** `af6b22c`<br>
**References:** `PROJECT_AUDIT.md`, `PHASE_2_CLEANUP_REPORT.md`, `PHASE_3A_NVIDIA_API_REPORT.md`, `PHASE_3B_GRADING_ENGINE_REPORT.md`<br>
**Secrets Policy:** Zero API keys, tokens, or credentials are exposed in this report.

---

## 1. Root-Cause Analysis of Phase 3B Grading Discrepancies

| Phase 3B Failure | Expected vs. Phase 3B Actual | Root Cause(s) Identified | Phase 3C Fix |
|---|---|---|---|
| **Photosynthesis (`orig-1`)** | Expected `2/4` (`p1:2, p2:0`) vs. Actual `4/4` (`p1:2, p2:2`) | **Hallucinated evidence / reference leakage**: Model saw `glucose and oxygen` in the official reference answer and awarded `p2=2` despite those concepts being completely absent from the student text. | 6-step evidence-first prompt (`examvision-grader-v1.2.0`) + `src/lib/evidenceGrounding.ts` (`copied_from_reference` / `unverified_fabricated` rejection). **Resolved to exact `2/4` across all 4 live modes.** |
| **Math KE (`orig-2`)** | Expected `2.5/4` (`m1:1, m2:0.5, m3:1`) vs. Actual `3.5/4` (`m1:1, m2:1.5, m3:1`) | **Ambiguous partial-credit rubric**: Criterion `m2` ("Substitutes m=4, v=3 and calculates 18", weight `2`) did not state how much credit substitution alone earns (`0.5` vs `1.0` vs `1.5`). | Flagged automatically via `ambiguous_partial_credit_rubric:m2` + added `allowedScoreLevels` & `partialCreditConditions`. With clarified rubric (`0.5` subst / `1.5` calc), live score hit **exact `2.5/4`**. |
| **Programming `sum_to_n` (`orig-3`)** | Expected `3/4` (`pr1:2, pr2:1`) vs. Actual `3.5/4` (`pr1:2, pr2:1.5`) | **Ambiguous partial-credit rubric**: Criterion `pr2` (weight `2`) did not define the exact penalty for an off-by-one loop bound (`range(1, n)`). | Automatically flagged `ambiguous_partial_credit_rubric:pr1/pr2` for human review rather than silently guessing teacher intent. |
| **Repeated Math Run 1** | Rejected (`INTEGRITY_VIOLATION`) | **Incomplete deduction accounting**: Model deducted marks on a criterion but omitted the matching `deductions[]` entry. | Added **bounded 1-attempt structural repair** (`buildStructuralRepairPrompt`), which lifted completion coverage from `2/4` (Mode A) to **`4/4` (Mode B/C/D)** with `0` invalid outputs accepted. |

---

## 2. New Validation, Evidence Grounding, Verification & Orchestration Architecture

### Files Created & Modified
| Action | Path | Role |
|---|---|---|
| **Created** | `src/lib/evidenceGrounding.ts` | Deterministic answer segmentation (`seg-1`, ...), conservative Unicode/OCR/math normalization, verbatim & paraphrase grounding, official-reference copy-leak detection, and safe zero-`eval` deterministic math/unit hints |
| **Created** | `src/lib/gradingValidator.ts` | Single-source validator using integer milli-mark scaling (`* 1000`) for rubric/policy checks (including rejecting unsupported negative-marking policies), status-to-mark consistency, `allowedScoreLevels`, exact deduction accounting, mistake-to-criterion checks, and evidence grounding — reused by both deterministic and LLM paths |
| **Created** | `src/lib/gradingVerifier.ts` | Blind independent AI verification (`off` / `balanced` + deterministic audit sample / `strict`), criterion-level disagreement resolution (never blindly averages or picks max/min), and bounded 1-attempt structural repair |
| **Created** | `src/lib/submissionGrader.ts` | `gradeSubmissionWithNvidiaLlm()` — exam-level orchestration with bounded concurrency, partial progress preservation, safe retry of failed questions without re-grading succeeded ones, and complete vs. incomplete total distinction |
| **Created** | `tests/gradingPhase3C.test.mjs` | 20 deterministic mocked test suites covering all 22 Phase 3C validation, grounding, verification, repair, deadline, concurrency, multilingual injection, and PII scenarios |
| **Created** | `tests/gradingPhase3C.live.mjs` | Controlled live NVIDIA benchmark (Modes A/B/C/D + 7 extended multi-subject & clarified-rubric examples) |
| **Created** | `PHASE_3C_GRADING_VALIDATION_REPORT.md` | This engineering report |
| **Modified** | `src/types/exam.ts` | Extended `RubricCriterion` with precision fields, added evidence-grounding, verification, lifecycle state, telemetry, and submission orchestration interfaces |
| **Modified** | `src/lib/nvidiaClient.ts` | Added `deadlineAtMs` propagation constraining every underlying fetch timeout & retry backoff sleep; fixed empty-env `parsePositiveInt` guard |
| **Modified** | `src/lib/nvidiaLlmGrader.ts` | Upgraded prompt to `examvision-grader-v1.2.0` (6-step evidence workflow, multilingual Urdu/Arabic + delimiter-breaking injection defense), wired `gradingValidator`, `evidenceGrounding`, `gradingVerifier`, bounded repair, and telemetry |
| **Modified** | `.env.example` | Documented optional Phase 3C env vars (`NVIDIA_GRADING_ESCALATION_MODEL`, `GRADING_VERIFICATION_MODE`, `GRADING_MAX_REPAIR_ATTEMPTS`, `GRADING_MAX_VERIFICATION_ATTEMPTS`, `GRADING_TOTAL_DEADLINE_MS`, `GRADING_MAX_CONCURRENCY`) |
| **Modified** | `package.json` | Updated `test:grader` to run both Phase 3B (20 tests) and Phase 3C (20 tests) = **40 automated tests** |

*(Existing `/api/grade`, `/api/scan`, `ml_pipeline/`, Render, DB tables, auth, payments, and frontend remain completely untouched.)*

---

## 3. Verification Model Comparison & Selection (Empirically Tested)

| Candidate Model | Live Accessibility | Probe Results (Photosynthesis + Math KE) | Selection Verdict |
|---|---|---|---|
| **`nvidia/nemotron-3.5-lightning-30b-a3b`** | **Accessible** (200 OK) | Primary model; `3.8–10.5s` per call; with `v1.2.0` + 1-attempt repair achieved `4/4` coverage and `7/7` exact agreement on extended multi-subject benchmark | **Primary Grading Model (`NVIDIA_GRADING_MODEL`)** |
| **`qwen/qwen4-35b-a3b`** | **Accessible** (200 OK, intermittent 35s timeout under sequential load) | Cross-family verifier; hit **exact `2/4`** on Photosynthesis (`5.6s` probe, `15.8s` Mode D agreement) and `3/4` on Math (`12.6s`), but timed out at `35s` on several back-to-back calls | **Default Escalation Verifier (`NVIDIA_GRADING_ESCALATION_MODEL`)** with graceful human-review fallback on timeout |
| `nvidia/nemotron-3-ultra-550b-a55b` | **Timed out** at `35,000 ms` on both probe calls | Too slow for synchronous web grading JSON generation | **Not recommended for synchronous default** (remains configurable via env var for async jobs) |

---

## 4. Automated Test Results (Mocked — 0 API Calls)

- **Command**: `npm run test:grader`
- **Result**: **40 / 40 PASS** (`20` Phase 3B tests + `20` Phase 3C test suites covering all `22` required scenarios, `1.99s`, `0` failures).
- **TypeScript (`npx tsc --noEmit`)**: **PASS** (`0` errors).
- **Production Build (`npm run build`)**: **PASS** (`0` errors, 15/15 routes compiled in `9.1s`).

---

## 5. Controlled Live NVIDIA Benchmark Results (Before vs. After)

### A. Original 4 Phase 3B Examples (Unchanged Inputs & Unchanged Expected Scores)

| Mode | Coverage | Exact Agreement (Completed) | Criterion Agreement | Within 0.5 | Within 1.0 | MAE | Max Err | Over / Under Graded | Invalid / Failed | Human Review | Unresolved | Avg Latency | Total Tokens | Avg API Calls |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Phase 3B Baseline (`v1.1.0`)** | 4/4 | 1/4 | 5/9 | 2/4 | 3/4 | 0.875 | 2.000 | 3 / 0 | 0 | 1/4 | 0 | 5,369 ms | 6,444 | 1.00 |
| **Mode A**: `v1.2.0` Primary Only (0 repair) | 2/4 | **2/2** | **4/4** | 2/2 | 2/2 | **0.000** | 0.000 | 0 / 0 | 2 | 3/4 | 2 | 9,322 ms | 8,379 | 1.00 |
| **Mode B**: `v1.2.0` + Grounding + 1 Repair | **4/4** | **2/4** | **6/9** | **3/4** | **4/4** | **0.375** | 1.000 | 1 / 1 | **0** | 3/4 | **0** | 8,777 ms | 14,240 | 1.50 |
| **Mode C**: Balanced Verification (`Qwen4-35B`) | **4/4** | **2/4** | **6/9** | 2/4 | **4/4** | **0.500** | 1.000 | 1 / 1 | **0** | 3/4 | **0** | 37,792 ms | 14,191 | 2.25 |
| **Mode D**: Strict Verification (`Qwen4-35B`) | **4/4** | **2/4** | **6/9** | **3/4** | **4/4** | **0.375** | 1.000 | 1 / 1 | **0** | 3/4 | **0** | 42,856 ms | 16,274 | 2.50 |

### B. Extended Multi-Subject & Clarified-Rubric Benchmark (Balanced Mode — 7 Examples)

| Synthetic Example | Subject / Type | Expected | Actual | Criteria Match | State | Latency | API Calls |
|---|---|---:|---:|---:|---|---:|---:|
| Clarified Math KE (`0.5` subst / `1.5` calc) | Mathematics | `2.5 / 4` | **`2.5 / 4`** | 3/3 | `disputed_provisional` *(verifier timeout)* | 49,358 ms | 2 |
| Newton 2nd Law (alternative form) | Physics (Math) | `3 / 3` | **`3 / 3`** | 2/2 | `validated_provisional` | 4,860 ms | 1 |
| Renewable Energy (Long Answer) | English | `4 / 4` | **`4 / 4`** | 2/2 | `validated_provisional` | 3,944 ms | 1 |
| Water Cycle (`آبی چکر` partial credit) | Urdu | `2 / 4` | **`2 / 4`** | 2/2 | `validated_provisional` | 5,155 ms | 1 |
| Closest Planet (`عطارد`) | Arabic | `2 / 2` | **`2 / 2`** | 1/1 | `validated_provisional` | 6,051 ms | 1 |
| Gold Symbol (`Au`) | Objective MCQ | `2 / 2` | **`2 / 2`** | 1/1 | `validated_provisional` | 0 ms | 0 |
| Osmosis (Blank) | Blank Short Answer | `0 / 2` | **`0 / 2`** | 1/1 | `validated_provisional` | 0 ms | 0 |
| **Extended Benchmark Summary** | **7/7 Coverage** | **7/7 Exact** | **12/12 Criteria** | **MAE = `0.000`** | **0 invalid, 0 fabricated** | **9,910 ms avg** | **0.86 avg** |

### C. Provisional Engineering Targets Check
- Zero accepted fabricated evidence in tested cases: **MET** (`0`).
- Zero accepted invalid numerical grading structures: **MET** (`0`).
- Zero API failures converted into student marks: **MET** (`0`).
- Improved exact agreement & MAE vs Phase 3B: **MET** (`MAE` dropped from **`0.875` → `0.375`** on original 4, and **`0.000`** on the 7-example clarified/multi-subject suite).
- Reliable human-review routing for unresolved disagreements/timeouts: **MET**.

---

## 6. Unresolved Limitations, Security & Vercel Hosting Constraints

1. **Verifier Tail Latency (`qwen/qwen4-35b-a3b`)**: Under repeated sequential load, `qwen/qwen4-35b-a3b` hit the 35s per-call timeout on several verification calls. When this happens, the engine never fabricates agreement and routes to human review, **but** average latency jumps to `38–43s` in Modes C/D.
2. **Vercel Serverless Execution Limits**: On Vercel Hobby (`10s` default / `60s` max function duration), synchronous multi-question grading with independent verification can exceed function timeouts. **Do NOT assume a full 10-question exam fits in one synchronous Vercel HTTP request.** Phase 3D/4 should grade **one question per client request (streaming/chunked progress)** or use background jobs for Strict verification, and keep `GRADING_VERIFICATION_MODE="balanced"` with `auditSampleRate` tuned conservatively.
3. **Privacy & Security**: `scrubStudentPiiForExternalAi` strips student names, roll numbers, CNICs, emails, and board IDs before primary, repair, AND verifier calls (verified in `3C-22`). Delimiter-breaking tags and English/Urdu/Arabic prompt injections are detected and sanitized (`3C-21`). Student code is never executed; zero dynamic `eval` is used. No student data is ever sent to Gemini.

---

## 7. Manual Actions Required & Recommended Phase 3D Tasks

- **Manual Actions Required**: None right now (`main` and live production are untouched). Before deploying Phase 3D to Vercel later, add `NVIDIA_GRADING_ESCALATION_MODEL=qwen/qwen4-35b-a3b` and `GRADING_VERIFICATION_MODE=balanced` to Vercel Project Settings if you want non-default overrides.
- **Recommended Phase 3D Tasks** (awaiting your approval):
  1. Wire `gradeSubmissionWithNvidiaLlm` / `gradeQuestionWithNvidiaLlm` into `src/app/api/grade/route.ts` (replacing FastAPI & `continualLearning.ts`).
  2. Add Question Paper & Official Solution Sheet ingestion (`/api/parse-exam`) using `nvidia/nemotron-3.5-super-vl-120b-a12b` + client-side PDF rendering (`pdfjs-dist`) in `LiveScannerView.tsx`.
  3. Upgrade `ReviewQueueView.tsx` & PDF marksheet exports (`exportUtils.ts`) to display evidence quotes, mistakes, exact mark deductions, and disputed-criterion side-by-side reviews.
  4. Remove remaining obsolete `ml_pipeline/` runtime, `continualLearning.ts`, `fastApiUrl.ts`, `/api/warmup`, and `Model Training Mode` tab once end-to-end verification passes.
