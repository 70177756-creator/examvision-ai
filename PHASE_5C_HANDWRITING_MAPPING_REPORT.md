# Phase 5C — Handwriting Recognition and Answer Mapping

## Implementation

Connected NVIDIA vision OCR output to page-aware answer segments and the scanner correction workflow. The service now asks for visible question/sub-question labels, section, selected option, continuation, unreadable/crossed-out and uncertainty information. Provider JSON is validated; invalid output, timeout, 429 and 503 remain errors and do not create blank answer results. 429/503 stop model attempts immediately; retries remain teacher initiated. OCR history is versioned separately from teacher answer corrections.

`src/lib/answerMapping.ts` maps only using explicit approved question IDs or uniquely matching visible question, sub-question and section labels from the approved question source numbering. Repeated labels without enough disambiguation remain ambiguous; unnumbered content remains unmapped. Each segment retains its page ID/order, original text, confidence and uncertainty flags. Segments from different pages can be combined for a question in page order; source page and segment IDs are included in the grading answer payload.

The scanner displays original OCR text and editable text, allows question reassignment, merge, split, intentional blank and unreadable actions, then saves with optimistic revision checks. Teacher corrections live in `scan_pages.teacher_answers`; OCR versions remain in `ocr_history`. The owner-scoped answer API validates the teacher’s exam and all question IDs, rejects cross-teacher access and stale revisions. OCR retries replace only unedited local segments; edited segments stay intact. Grading blocks nonempty unresolved or uncertain segments and submits only mapped, confirmed segment text while preserving optional selections and the approved exam/rubric metadata in the existing grading workflow.

## Files and database changes

- `src/lib/nvidiaVisionOcr.ts`, `src/lib/answerMapping.ts`: validated OCR contract and deterministic mapping.
- `src/components/LiveScannerView.tsx`: segment correction, merge/split, blank/unreadable, persistence, retry protection and grading integration.
- `src/app/api/scan/pages/[pageId]/ocr/route.ts`, `src/app/api/scan/pages/[pageId]/answers/route.ts`: owner-scoped OCR retry and correction persistence APIs.
- `src/db/schema.ts`, `src/db/index.ts`, `drizzle/0008_scan_teacher_answers.sql`: additive teacher-answer JSON and revision fields.
- `src/types/exam.ts`, `src/lib/gradingRuns.ts`: preserve source page/segment IDs through grading validation and run state.
- `tests/answerMapping.test.cts`, `tests/visionMapping.test.cts`, `tests/scanProcessingApi.test.cts`, `package.json`: mapping/provider/API coverage and test commands.

## Verification results

All NVIDIA responses were mocked. No live NVIDIA requests were made and no free-tier quota was consumed.

| Command | Result |
|---|---|
| `npm.cmd run test:grader` | Passed: 40 |
| `npm.cmd run test:security` | Passed: 20 |
| `npm.cmd run test:integration` | Passed: 13 |
| `npm.cmd run test:documents` | Passed: 12 |
| `npm.cmd run test:approval` | Passed: 5 |
| `npm.cmd run test:scanner` | Passed: 8 (6 core, 2 API) |
| `npm.cmd run test:image` | Passed: 3 |
| `npm.cmd run test:scan-processing` | Passed: 5 |
| `npm.cmd run test:answer-mapping` | Passed: 4 |
| `npm.cmd run test:vision-mapping` | Passed: 4 |
| `npx.cmd tsc --noEmit` | Passed |
| `npm.cmd run build` | Passed; production build completed |
| `npm.cmd audit` | Passed; 0 vulnerabilities |
| `git diff --check` | Passed |

Automated coverage verifies section/sub-question and out-of-order matching, repeated-number ambiguity, unnumbered mappings, uncertainty gates, Urdu/Arabic/math text preservation, MCQ selection parsing, malformed JSON, 429/503/timeout handling, correction save/reload and revision conflicts, cross-teacher rejection, OCR retry, and segment source references. These tests verify contract behavior and text preservation, not measured handwriting recognition accuracy.

## Limitations

- Recognition quality for English, Urdu, Arabic, handwriting styles and mathematical notation has not been measured against a human-labeled corpus. No live provider verification was performed.
- The deterministic mapper relies on OCR-provided labels and the approved source numbering. Ambiguous, missing and unnumbered labels require teacher correction; it does not infer answers from visual position.
- Manual UI interaction was verified through TypeScript/build and API/unit tests; browser automation and physical device tests were not available.
- The teacher correction migration is additive and must be applied by the deployment owner before rollout. No production database was accessed or modified.
- Existing FastAPI/Render legacy paths remain untouched.

No push, deployment, production access, payment work, model training or Phase 5D work was performed.
