# Phase 4C — Approved Examination and Grading Integration

## Summary

Connected approved choose-N rubric policies to the grading workflow. Teachers can select the required questions in the scanner, review/correct mapped answers by their original source number, and send the chosen questions for grading. The API independently validates selections and marks totals before it creates a run. Compulsory questions remain included, and unanswered selected questions are retained as blank evidence for grading/review.

## Architecture and files changed

- `src/types/exam.ts`, `src/db/schema.ts`: added typed optional-group and choose-count fields to approved exam questions and their JSONB projection.
- `drizzle/0004_approved_rubrics.sql`: approval projection now carries `optionalGroup` and `choose` into question JSONB.
- `drizzle/0005_approved_optional_policy.sql`: additive compatibility migration backfills policy metadata from frozen approved rubric payloads and refreshes the atomic approval function for future approvals. The approved rubric records themselves are unchanged.
- `src/db/index.ts`: applies migration 0005 to disposable/local PGlite databases.
- `src/lib/dbQueries.ts`: preserves rubric metadata on writes and maps group/choose values on exam reload.
- `src/lib/gradingRuns.ts`: validates groups, required totals, exact selection cardinality, unique/in-group question IDs, and excess answer payloads. Creates resumable runs from compulsory plus explicitly selected questions. Missing answers remain blank rather than failing request validation. Resume validates the exact selected question snapshot and approved digest.
- `src/components/LiveScannerView.tsx`: added “answer any k of n” controls, source-number labels, client-side selection checks, and sends only selected optional answers.
- `tests/gradingIntegration.test.cts`, `tests/approvalAtomic.test.cjs`: synthetic tests cover approved rubric reload, choose 3 of 5 with compulsory questions, invalid/missing selection, excess answered question rejection, rubric digest pinning, and SQL approval projection persistence.

No production database was accessed and no production data was changed. No payment, deployment, or legacy infrastructure changes were made.

## API behavior

Create a grading run with the authenticated teacher's approved exam ID, answers keyed by approved question ID, and one selected ID list per optional group:

```json
{
  "examId": "approved-exam-id",
  "studentName": "Synthetic Candidate",
  "rollNumber": "SYN-001",
  "answers": {
    "exam:question-a": { "text": "student answer" },
    "exam:question-b": { "text": "" },
    "exam:compulsory": { "text": "required answer" }
  },
  "optionalSelections": {
    "Section B": ["exam:question-a", "exam:question-b", "exam:question-c"]
  }
}
```

The run response contains only compulsory and selected optional items, plus the pinned approval version/digest. Selection errors return a client or conflict response; they do not produce a grading run. An excess answer submitted for an unselected optional question is rejected, so a caller must resolve the student's chosen questions before grading.

## Grading, review, and version history

- Runs keep the approved rubric digest and a digest of the exact selected question snapshot. Each AI assessment records that rubric version.
- Existing resumable question-level dispatch, compare-and-set publication, duplicate request protection, retry handling, and preservation of completed question outcomes remain in place.
- Provider/API failures remain failed or review states and do not become zero marks.
- Existing teacher-review update behavior preserves the original AI assessment when teacher marks/feedback are saved; the integration test checks this behavior and teacher finalization.
- Approved rubric rows and exam projections remain immutable after approval. New approval versions create a separate approved exam/version; historical submissions attached to older exams are not rewritten by a new approval.
- Student answers are editable in their source-labeled scanner fields before grading. OCR-to-question mapping is still based on the scan service's question-ID output; the teacher can correct that mapping manually before submitting.

## Database changes and manual action

Migration `0005_approved_optional_policy.sql` is additive. It backfills only the derived question JSONB projection using the immutable approved rubric payload, then restores the question freeze trigger. Local PGlite migration and approval paths were tested. Live Neon was not accessed. A deployment owner must apply migration 0005 to any existing Neon environment before deploying code that reads choose-N policies; deployment itself was not performed.

## Verification results

All automated grading providers were mocked; tests used synthetic records and disposable PGlite.

| Command | Result |
|---|---|
| `npm run test:grader` | Passed, 40 tests |
| `npm run test:security` | Passed, 20 tests |
| `npm run test:integration` | Passed, 13 tests, including choose 3 of 5, compulsory questions, invalid selection and excess answers |
| `npm run test:documents` | Passed, 12 tests |
| `npm run test:approval` | Passed, 5 tests including atomic rollback/ownership/revision and optional-policy SQL projection |
| `npx tsc --noEmit` | Passed after build-generated types were available |
| `npm run build` | Passed; optimized Next.js production build completed |
| `npm audit --json` | Passed; 0 vulnerabilities reported across 321 dependency entries |

One TypeScript invocation overlapped with `next build` regenerating `.next/types` and reported missing generated files. The build completed, and a subsequent standalone TypeScript run passed.

## Live provider and hosting limitations

- No live NVIDIA call was performed. Grading integration tests use the mocked NVIDIA endpoint, so provider credentials, account quota, latency and live model behavior remain unverified.
- The route declares a 60-second serverless maximum and uses a bounded per-question execution deadline. Exams are processed through resumable question-level API calls; a full exam is not assumed to fit in one request.
- Neon HTTP behavior was not tested against a live Neon database. Atomic approval PGlite behavior and the project's single-statement Neon adapter test passed.

## Remaining limitations

- Excess-answer policy is explicit selection: the teacher/scanner must choose exactly the approved number. Extra answers for unselected questions are rejected by the API rather than silently graded or discarded.
- The automated test suite does not include a browser-driven scanner interaction test; scanner UI compilation is covered by the production build, while selection and API behavior are covered by integration tests.
- Migration 0005 must be applied by an authorized deployment operator before rollout to an existing database. No rollout was performed in this phase.
