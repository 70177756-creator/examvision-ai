# ExamVision Phase 4A | Examination document ingestion

Local work on `refactor/llm-only-architecture` from `ece593b`. The teacher can save sources, extract one page at a time, inspect matches and edit draft text. Every draft remains inactive and requires review. The live NVIDIA endpoint returned HTTP 503 on both synthetic attempts. Live transcription quality remains unverified.

## Architecture and file inventory

| Area | Files | Responsibility |
| --- | --- | --- |
| Teacher workflow | Updated `src/components/ExamManagerView.tsx`, added `src/components/ExamDraftView.tsx` | Import documents, resume saved work, enter details, add paper and solution pages, extract, inspect and save text corrections |
| API | Added `src/app/api/drafts/route.ts`, `src/lib/examDrafts.ts` | Signed session, owner-scoped queries, validation, page claims, conditional saves and recovery |
| Contracts and matching | Added `src/lib/draftContracts.ts`, `src/lib/draftMatching.ts` | Strict Zod inputs and model outputs, typed source snapshots and derived review view |
| Parsing and inference | Added `src/lib/referencePdf.ts`, `src/lib/referenceWorker.mjs`, `src/lib/referenceExtraction.ts` | Isolated PDF processing, image normalization, server-only NVIDIA calls |
| Shared safeguards | Updated `src/lib/uploads.ts`, `src/lib/blobStorage.ts`, `src/lib/security.ts`, `.env.example`. Added `src/lib/pdfValidation.mjs` | Shared PDF preflight, private reference ownership and extraction counters |
| Persistence | Added `drizzle/0003_exam_drafts.sql`, updated `src/db/schema.ts`, `src/db/index.ts` | Additive table, schema and local migration startup |
| Packaging | Updated `package.json`, `package-lock.json`, `next.config.mjs` | PDF.js, native canvas, Zod, server tracing and test command |
| Verification | Added `tests/documentIngestion.test.cts`, `tests/mockReferenceBlob.cjs`, this report. Updated `.gitignore`, `.github/workflows/security.yml` | Synthetic tests and mocked CI |

The route reuses the existing session lookup, request guard, database connection, upload controls, private file handler, PII masker and NVIDIA client. The student OCR route has different extraction and fallback behavior. It remains separate. The grading engine, approved rubric path, exam CRUD, submissions, billing, FastAPI, Render and `ml_pipeline/` remain unchanged. There is no training, approval, publishing or automatic conversion into an exam.

## Persistence and API

The additive migration creates `exam_drafts` with a UUID primary key, owner foreign key, revision, JSONB data, timestamp and owner/time index. Local PGlite loads this migration automatically. Tests used disposable memory databases. No production migration or data change was performed.

Use same-origin authenticated requests to `/api/drafts`. GET returns the owner's draft summaries. GET with `?id=<uuid>` returns one draft with progress. Each successful POST returns a fresh view. Use its latest revision for the next step. A create request can precede both documents. Extraction requires at least one page of each role.

```json
{"action":"create","details":{"title":"Quiz 1","subject":"Math","className":"7A","instructions":"Show working","totalMarks":2}}
```

A multipart POST contains exactly `id`, decimal `revision`, `role` (paper or solution) and one `file`. Repeat in reading order. A typed solution appends one page. JSON command examples below use illustrative server IDs and revisions.

```json
{"action":"typed","id":"a53f7ed8-2da2-4f0c-875f-f88a7a557ebc","revision":1,"text":"Q1. 4"}
```
```json
{"action":"extract","id":"a53f7ed8-2da2-4f0c-875f-f88a7a557ebc","revision":2,"pageId":"f653bf64-3a06-44ba-83f2-06f1a436a110"}
```
```json
{"action":"edit","id":"a53f7ed8-2da2-4f0c-875f-f88a7a557ebc","revision":6,"edit":{"questionId":"930c0165-d074-865a-a24a-d7a8ddb6b189","questionText":"What is 2 + 2?","officialAnswer":"4"}}
```

Example response excerpt after both pages succeed

```json
{
  "examDraftId":"a53f7ed8-2da2-4f0c-875f-f88a7a557ebc",
  "revision":6, "active":false, "complete":true, "reviewRequired":true,
  "questions":[{
    "questionId":"930c0165-d074-865a-a24a-d7a8ddb6b189",
    "sectionId":null, "questionNumber":"1", "subQuestionNumber":null,
    "questionText":"What is 2 + 2?", "questionType":"MATH", "maxMarks":2,
    "options":[], "officialAnswer":"4", "solutionSteps":[],
    "proposedCriteria":[{"description":"4","marks":null,"partialRule":null,"origin":"proposed","approved":false}],
    "matchingStatus":"matched", "reviewRequired":true,
    "extractionVersion":"examvision-reference-v1",
    "extractionModelId":"nvidia/nemotron-3.5-super-vl-120b-a12b",
    "sourcePageReferences":[{"role":"paper","page":1},{"role":"solution","page":1}],
    "extractionWarnings":["No allocation supplied. Proposed checklist only.","Confirm partial credit policy"]
  }]
}
```

The full view includes details, original pages, edits, unmatched solutions and overall warnings. Each page has a UUID, role, ordinal, file-relative page, private file ID or typed source, attempts and state. Successful pages preserve the validated transcription, model, method, latency and reported tokens. Teacher corrections are separate records keyed by a stable ID derived from the page UUID and source item position. Only the owner can edit completed drafts. The UI displays original evidence alongside corrections. The combined edit budget is 300,000 bytes.

Invalid requests return 400, missing sessions 401, CSRF failures 403, inaccessible records 404, revision conflicts 409, size violations 413 and throttling 429. An extraction failure can return HTTP 200 with a persisted failed page and a safe reason. Inspect page states before continuing.

## Document processing and privacy

- PDF, JPEG/JPG, PNG and single-frame WebP are accepted subject to content validation. Typed official solutions allow 12,000 characters per page. Multiple files are uploaded sequentially. The browser displays file-level progress.
- Defaults are 3,000,000 bytes per file, six pages per role, 6,000 pixels per side and 64,000,000 decoded bytes. The shared guard caps requests at 4,200,000 bytes. Reduce resolution, compress, or split within the total page allowance. No public or direct upload fallback exists.
- PDF preflight checks signatures, page geometry at 150 dpi, stream filters, inflated data and image dimensions. It rejects active content including parsed action names inside object streams. Encrypted documents, uncommon filters and some valid complex PDFs can be rejected. A Node worker has an empty environment, 192 MiB old-generation limit and 12-second timeout. Native allocations are outside the JS heap limit. The worker uses no viewer, annotation actions, XFA or document scripting.
- For text-only pages with 20 to 12,000 usable characters, PDF.js supplies embedded text. Short, scanned, mixed or graphically complex pages use a rotation-aware raster up to 1,800 pixels on the long edge. Sharp rotates uploaded images using metadata and re-encodes without metadata. Reading order, hidden PDF text, sideways scans without orientation metadata, diagrams, handwriting, tables and equations all require inspection.
- Only the server creates random private Blob keys. The existing protected file route checks owner-linked draft page metadata and sends PDFs as attachments. No reference becomes a student scan or payment receipt. Private storage is mandatory. Blob upload and database save are separate operations. A failed or competing write may leave an unlinked private object. Reconcile these under an authorized retention policy.
- The server uses `NVIDIA_VISION_MODEL` and `NVIDIA_API_KEY` with the existing NVIDIA endpoint for both text and image requests. Text goes through the existing PII scrubber and email masking. Original typed inputs remain in the owner-scoped database. Teachers must remove personal identifiers before upload. Image pixels and unusual identifiers cannot be reliably redacted automatically.
- The system prompt treats all document instructions as untrusted. There are no tool calls or code execution from extracted data. Strict schemas reject missing fields, invalid types, extra keys and malformed JSON. A source mismatch or suspicious text instruction triggers review. These checks cannot guarantee semantic accuracy or defeat every misleading instruction. No raw document logging was added.

## Matching and review

The matcher normalizes section, question and sub-question identifiers including Q1(a). It joins an explicitly continued first item to the preceding page's final item only for the same key. Reordering is safe. Duplicate keys, unresolved continuations, missing answers, absent identifiers, unreadable content and uncertain pages remain visible for review. It never guesses by position or fuzzy text. Verbatim evidence is checked against available source text after whitespace normalization. Image-only evidence needs manual comparison.

Matching waits for both documents to finish. Official marking points keep their printed marks and partial rules. When points are absent, solution steps or the answer become a proposed checklist with unknown marks. No points are allocated automatically. Warnings flag optional groups, missing or conflicting marks, unclear credit rules, unmatched entries and total mismatches. All criteria remain unapproved. A marking scheme containing criteria alone stays in unmatched solutions for teacher reconciliation.

## Reliability and hosting

- One page per extraction POST and one active claim per draft. A revision-checked database update precedes each inference. Concurrent stale commands return current progress or a conflict. Successful pages are reused. The client advances through pending pages only. Source uploads lock after extraction starts.
- The browser drives progress. After closing it, reopen Import documents and select the draft. Check and resume handles an interrupted running page after 75 seconds. A failed page requires explicit retry with `retry: true`, up to three attempts total. A provider may have received a timed-out call. Retrying may consume additional tokens. There is no exactly-once external delivery guarantee. After exhausted attempts, saved page results remain inspectable and a new draft is needed for replacement sources.
- Each instance admits two concurrent draft mutations and one PDF worker. Database counters default to 50 upload/mutation requests and 20 extraction attempts per user per 300 seconds. Workers are local to each instance. No distributed queue is used.
- The Node route declares 60 seconds, with a 45-second overall inference deadline from request entry, 32-second provider timeout, 3,800 output tokens, 48,000 UTF-8 bytes of model JSON per page and no automatic inference retries. Hosting limits and cold starts can interrupt a request. Check [Vercel function limits](https://vercel.com/docs/functions/limitations) and [duration configuration](https://vercel.com/docs/functions/configuring-functions/duration) before hosting.
- Windows Node 22.14.0 production compilation succeeded. The route trace includes the worker, validator, PDF.js worker and fonts, pdf-lib, native canvas and Sharp. Native Linux packaging, real private Blob traffic, deployed execution limits and interactive browser behavior were not verified. The UI uses modern browser File, FormData, fetch and progress controls. A suspended tab may delay further pages.

## Verification

| Command | Local result |
| --- | --- |
| `npm run test:grader` | 40 passed |
| `npm run test:security` | 20 passed |
| `npm run test:integration` | 12 passed |
| `npm run test:documents` | 12 passed, about 17.9 s including local startup |
| `npx tsc --noEmit` | Passed |
| `npm run build` | Passed, dynamic /api/drafts route included |
| `npm audit` | 0 vulnerabilities |

No pre-existing failure appeared in those checks. The document tests use real route handlers, signed synthetic sessions, PGlite migrations, generated images and PDFs, and mocked Blob and NVIDIA transport. Coverage includes single and multiple pages, digital text, scans, rotated mixed pages, solution uploads, typed sources, matching, subparts, reordered entries, duplicate numbers, sections, missing and extra answers, continuations, optional groups, equations, MCQ options, Urdu and Arabic string preservation, unreadable pages, missing marks, uncertain criteria, access isolation, CSRF, invalid and oversized files, malformed and active PDFs, injection, masking, provider timeout, invalid JSON, duplicate dispatch, stale claims, throttling, recovery, edits and existing exam preservation.

### Controlled live probe

Two separate manual runs sent one synthetic English arithmetic image each to `nvidia/nemotron-3.5-super-vl-120b-a12b` using the server client. Both returned HTTP 503 with no usage metadata, after 864 ms and 966 ms respectively including image preparation. Neither returned a transcription. Token usage and charges are unknown. No alternate provider was called. The mocked test results establish code behavior only. They do not establish English, Urdu, Arabic, handwriting or mathematical recognition accuracy.

## Manual actions before rollout

1. Use Node 22.13+ compatible with the locked PDF.js build and install the lockfile with native optional dependencies. Review the additive migration in an isolated test database before any separately authorized rollout.
2. Verify existing session and masking secrets, private Blob configuration, NVIDIA credentials and model availability in the intended environment. Repeat the synthetic probe once the service is healthy. After `npm run test:documents`, `node .draft-test.cjs --live-synthetic` uses the local .env NVIDIA key for one real request with the default vision model.
3. Test the five steps on desktop and mobile, private retrieval across accounts, real hosting timeouts and representative consented or synthetic language, handwriting and layout samples. Review retention and cleanup of unlinked uploads before accepting sensitive content.

### Recommended Phase 4B

Add explicit reconciliation for missing or ambiguous matches, replacement pages with versioned provenance, editable allocations and partial-credit rules, total checks including optional sections, and an auditable teacher approval transition. Require validated approval before creating any gradeable exam. None of these transitions is enabled in Phase 4A.
