# ExamVision Phase 3D grading integration

## Scope and outcome

The starting point was a clean refactor/llm-only-architecture at efc4622. The Phase 3C validation and G2 remediation reports informed this change. The actual grade endpoint now uses the Phase 3C service for new papers and edited answers. The scanner and review controls follow the same resumable contract. Publication remains on hold under G2.

No production records, credentials, payment methods, hosting configuration, branches on the remote or deployed code were changed. All database work ran against disposable PGlite. One synthetic NVIDIA request used the existing local key.

## How a paper is graded

1. The signed-in teacher starts a run. The API reads questions, reference answers, criterion weights and type-specific keys from that teacher's saved exam. It validates private page ownership and captures a versioned snapshot. The exam editor no longer substitutes generic text for empty criteria. The saved rubric is the approval boundary. There is no separate approval workflow.
2. Each subsequent server request can claim one question. The adapter calls gradeSubmissionWithNvidiaLlm with one question and concurrency one. The existing validator, milli-mark arithmetic, evidence checks, bounded structural repair and independent verifier remain in use. Objective MCQs, exact fill matches and explicit blank answers retain the engine's deterministic paths. Submitted code is treated as text.
3. The grading client pins the NVIDIA integration endpoint. The primary default remains nvidia/nemotron-3.5-lightning-30b-a3b. The cross-family verifier remains qwen/qwen4-35b-a3b in balanced mode by default. Requests reject redirects. The abort timer covers reading the response body. The engine masks student text and the adapter scrubs outgoing message content, including repair and verification prompts. Names and rolls are used locally for redaction. Grading sends no page images or file links. Free text may contain other identifiers, so redaction is not a general anonymization guarantee.
4. Invalid or absent criteria, missing references, unclear selections and blank scanned answers require review. Under-specified multi-mark subjective criteria flag provisional scores for a teacher. A failed or unresolved inference has no awarded or deducted score. A teacher can inspect the stored answer and marking guide and explicitly assign marks. Manual scores do not manufacture model evidence.
5. The browser advances pending questions sequentially. A failed item leaves other questions available. The scanner lists incomplete work after navigation or refresh. The review screen displays original criterion evidence and deductions, preserves the assessment during overrides and requires review after regrading. The legacy training callback was also removed from review saves. No new training path was added.

## Persistence and safe recovery

Apply drizzle/0002_grading_runs.sql after the G2 schema. The migration adds grading_runs and its owner/status index. It creates no sample records and rewrites no existing papers. Local PGlite applies it on startup. The run holds a private JSONB snapshot, progress, results, revision and optional submission reference. Treat it as sensitive student data. Existing submissions and graded_answers remain authoritative for completed work. Structured results live in graded_answers.rubric_evidence.assessment. Historical rows can omit this field.

A stable SHA-256 digest of owner, exam and normalized run content collapses identical starts. It is an idempotency key. Authorization still checks the session and ownership. A conditional revision update claims work before inference. Duplicate or stale requests return saved progress. A final SQL statement conditionally publishes the paper, totals and answers together. Regrading updates only the selected answer and recalculates the paper. Version checks before dispatch and completion reject changed questions or a changed regrade target with HTTP 409. Saved outcomes stay available for inspection. Avoid concurrent editing during a run.

Transport retries are disabled for grading. Explicit retry is available for pre-dispatch budget exhaustion or rejected calls such as provider rate limits, configuration, authentication or missing model errors. A timeout, invalid payload or uncertain delivery leaves the item unscored. A claim older than 75 seconds becomes teacher review on the next request. A database cannot guarantee exactly-once settlement with an external provider. The app avoids automatic redispatch of uncertain calls. Approved engine repair and verifier passes can consume additional inference. Changed inputs represent new work. Identical submissions of the exact same content reuse the existing run.

## HTTP contract

Use the normal session cookie and a matching Origin on POST. Examples use synthetic values and abbreviated response fields. GET /api/grade lists only the caller's unfinished runs. POST /api/grade starts a run with a complete answer draft for the saved exam. This example assumes one question.

```json
{"examId":"one","studentName":"Synthetic Candidate","rollNumber":"synthetic-001","scannedPages":[],"answers":{"q1":{"text":"metre","ocrConfidence":0.96}}}
```

HTTP 202 returns the run identifier and revision. The client uses the actual returned values for every subsequent call.

```json
{"runId":"<run>","revision":0,"isComplete":false,"items":[{"state":"pending","question":{"id":"q1"}}]}
```

```json
{"mode":"step","runId":"<run>","revision":0,"questionId":"q1"}
```

HTTP 200 indicates completion. A completed paper can still need human review. The following excerpt shows the assessment at submission.questionResults[0].assessment and items[0].result.assessment.

```json
{
  "questionId":"q1","maxMarks":1,"awardedMarks":1,"deductedMarks":0,
  "criteriaResults":[{"criterionId":"unit","maxMarks":1,"awardedMarks":1,"studentEvidence":"metre","explanation":"Correct SI unit."}],
  "mistakes":[],"deductions":[],"feedback":"Correct.",
  "needsHumanReview":false,"modelId":"nvidia/nemotron-3.5-lightning-30b-a3b",
  "rubricVersion":"<saved-question-digest>"
}
```

Each deduction carries a reason, student evidence, expected answer or step and correction. For an incomplete request the response may instead contain the following fields.

```json
{"runId":"<run>","revision":2,"isComplete":false,"needsHumanReview":true,"items":[{"state":"failed","reason":"PROVIDER_TIMEOUT"}]}
```

| POST mode | Additional fields and behavior |
| --- | --- |
| status | runId retrieves saved progress |
| step | runId, revision and questionId claim pending work |
| retry | Same fields, only for safely retryable rejections |
| manual | Same fields plus numeric marks in range for a failed or review item |
| finish | runId and revision finalize an already scored run after interruption |
| regrade_question | submissionId, questionId and editedOcrText start a one-question run. Advance with step |

HTTP 401 indicates a missing session, 403 an origin violation, 404 an inaccessible record, 409 a changed input and 429 the G2 counter with Retry-After. Scan page quotas remain separate. Grading does not consume the page quota a second time.

## Verification

| Check | Result |
| --- | --- |
| npm run test:grader | 40 passed |
| npm run test:security | 20 passed |
| npm run test:integration | 12 passed |
| npx tsc --noEmit | Passed |
| npm run build | Passed, including the dynamic /api/grade route |
| npm audit | Zero reported vulnerabilities |

The integration suite calls the route handlers with synthetic teachers, mocked cookie access and NVIDIA fetch, real session verification and disposable PostgreSQL-compatible storage. It exercises duplicate claims, successful grading and regrading, ownership, rubric absence and ambiguity, review overrides, strict verification masking, invalid responses, timeouts, stale dispatch, rate limits, partial failure and resume, changed rubrics, protected files, explicit blanks and persistence. CI runs the mocked suite only.

**Controlled live check** on 19 December 2026 used the same route harness and isolated database. The prompt asked for the SI base unit of length. The synthetic answer was metre. One live Nemotron call yielded 1/1, completed successfully and required no review. The test took approximately 6.2 seconds including local setup. Repair and verification were off for this one-call check. It does not establish production latency, verifier availability or broad grading accuracy. Browser, live Neon, private Blob and Vercel behavior were not tested.

## Hosting limits and manual actions

- Keep the G2 release hold, storage migration, separate environment credentials and approval requirements. Review the additive SQL on isolated Neon before any later rollout. Cloud database startup does not install migrations.
- Set NVIDIA_API_KEY server-side for the intended environment and retain AUTH_SECRET and PII_MASK_SALT. No new keys or infrastructure are required. Verify the configured primary and escalation models and existing GRADING_VERIFICATION_MODE, GRADING_MAX_REPAIR_ATTEMPTS and GRADING_MAX_VERIFICATION_ATTEMPTS settings.
- The route declares a 60-second maximum and caps engine time at the smaller of GRADING_TOTAL_DEADLINE_MS (default 40 seconds) and the remaining 45-second handler budget. Check the actual project [function duration](https://vercel.com/docs/functions/configuring-functions/duration) and [payload limits](https://vercel.com/docs/functions/limitations) before Preview. Database latency and cold starts still matter.
- One initial draft is limited to 200 questions, 30,000 characters per answer and a 1,000,000-byte serialized input snapshot. The G2 body limit also applies. Large result sets can still approach response limits. Consider pagination and an explicit retention policy for completed and abandoned runs. No automatic cleanup was run.
- The existing RATE_GRADE limit covers POSTs including starts and status calls. Long papers may pause at the default 30 requests per five minutes. The teacher can resume after Retry-After. Closing the browser stops scheduling new questions. There is no background worker.
- FastAPI, Render, ml_pipeline, scan preprocessing, OCR, warmup and legacy administrative tools remain. The grade endpoint has no Gemini, FastAPI or continual-learning fallback. Scanned image privacy remains a separate G2 rollout concern. No question-paper upload or payment development was performed.

## Files changed

A denotes added files and M denotes modifications relative to efc4622.

~~~text
M	.github/workflows/security.yml
M	.gitignore
M	README.md
A	drizzle/0002_grading_runs.sql
M	package.json
M	src/app/api/grade/route.ts
M	src/app/api/state/route.ts
M	src/components/ExamManagerView.tsx
A	src/components/GradingProgress.tsx
M	src/components/LiveScannerView.tsx
M	src/components/ReviewQueueView.tsx
M	src/components/UserGuideModal.tsx
M	src/context/ExamVisionContext.tsx
M	src/db/index.ts
M	src/db/schema.ts
M	src/lib/dbQueries.ts
A	src/lib/gradeItem.ts
A	src/lib/gradingRuns.ts
M	src/lib/nvidiaClient.ts
M	src/lib/piiMasker.ts
M	src/types/exam.ts
A	tests/gradingIntegration.test.cts
A	PHASE_3D_GRADING_INTEGRATION_REPORT.md
~~~
