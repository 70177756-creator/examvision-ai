# Phase 4B diagnostic and recovery

The baseline was `0a0faa6` on `refactor/llm-only-architecture`. This records the causes and recovery of the twelve original findings. All database execution used synthetic fixtures and in-memory PGlite.

| ID | Problem | File/function | Root cause | Solution | Priority | Status |
|---|---|---|---|---|---|---|
| D1 | Neon HTTP approval | `src/lib/examDrafts.ts` approvalStatement and changeDraft | The interactive callback assumed a connected SQL session | One parameterized SELECT calls the PostgreSQL function with the signed-in owner | P0 | Passed Drizzle Neon HTTP adapter with local query transport. Live Neon unverified |
| D2 | Driver portability | `drizzle/0004_approved_rubrics.sql` approve_exam_draft, `src/db/index.ts` openLocal | The original code assumed identical raw client APIs | Both drivers use the same statement transaction. The server locks the draft and checks owner, revision, state and snapshot | P0 | Passed PGlite |
| D3 | Criterion edits lost | `src/components/ExamDraftView.tsx`, `src/components/RubricEditor.tsx` persist | Legacy form posted two text fields | Controlled complete array including other questions and stable UUIDs. Reopen from the saved revision | P0 | Passed browser and API round trips |
| D4 | Missing policy fields | `src/lib/draftContracts.ts` rubricQuestionSchema, migration 0004 | Allowed scores were absent and SQL copied selected fields | Keep full policies in the snapshot and criterion JSON, add grading weight | P0 | Passed deep equality test including alternatives, levels, formulas, units and exact wording |
| D5 | Reassignment and clear | `src/lib/draftMatching.ts` assembleDraft, `src/lib/examDrafts.ts` changeDraft, RubricEditor match | Page identifiers differed from item identifiers. Deleting an override revived automatic matching | Reserve solution item IDs first. Save explicit nulls and displace previous assignments. Reject duplicate or foreign IDs | P1 | Passed persisted match, rematch, automatic clear and displacement |
| D6 | Permanent warning blockers | `src/lib/rubricValidation.ts` validateRubric | Original extraction warnings always blocked approval | Preserve source warnings and require explicit question and document review. Corrections reset confirmation | P1 | Passed blocked and resolved review |
| D7 | Validation ignored edits | `src/lib/rubricValidation.ts`, changeDraft | Stale extracted fields and floating point sums | Validate saved corrections, source coverage, optional totals, partial rules and integer thousandths | P0 | Passed positive and negative cases |
| D8 | Premature approval | `src/components/RubricEditor.tsx`, changeDraft | No save before validation and no server readiness gate | Save all, validate latest revision, require confirmation and recheck on approval | P0 | Passed Chrome confirmation, stale and forged requests |
| D9 | Fixed version and missing pin | `src/lib/dbQueries.ts`, `src/lib/gradingRuns.ts` begin and assertCurrent, migration 0004 | Every approval was version 1 | Append versions under a series with separate exam IDs. Store approved digest and version alongside the existing question hash | P0 | Graded v1 and approved v2. Original grade and snapshot preserved |
| D10 | Number conversion and type loss | Migration 0004, `src/types/exam.ts`, `src/lib/labels.ts`, `src/lib/gradeItem.ts` | Casting Q1(a) to integer failed. MCQ options were arrays | Assign sequential database positions, preserve source identifiers, project option letters, preserve question type and increment | P1 | Q1(a) MCQ graded successfully |
| D11 | Race and rollback | `tests/approvalAtomic.test.cjs`, `tests/approval.test.cts` | Reused fixture primary key and invalid rollback setup | Isolate draft and exam IDs, force a late CHECK violation, assert one winner | P0 | Passed SQL and route tests in PGlite. Independent server sessions unverified |
| D12 | Manual recovery and navigation | ExamDraftView and RubricEditor | Review required all page extractions to succeed | Expose manual entry, question navigation, private image and text inspection, PDF downloads, warning review and explicit retry | P1 | Manual failed-page route and mobile browser editor passed |

## Reproduction and recovery details

Two original competing attempts both returned PostgreSQL `23505` with `duplicate key value violates unique constraint "questions_pkey"`. The earlier draft had already inserted the fixture's question ID. The second draft retained owner teacher, revision 2 and state needs_review. The repaired tests use distinct fixture identities. Versioned exam question rows now use exam-specific storage IDs, with logical IDs preserved across versions. No constraint was relaxed.

Changing a text exam ID to "bad-id" did not cause a SQL failure. Editing only the input payload also left the persisted rubric unchanged. The rollback test now forces SQLSTATE `23514` on the last insert and checks all three tables and the draft revision. A stale replay returns a revision conflict. A duplicate using the new revision reaches the already-approved check. The API returns 409 for both conflicts. The original generic success-count failure is resolved.

The first end-to-end grade assertion read the storage field totalMarks instead of the response field totalAwarded. It now checks the returned two marks. Browser test label lookups were adjusted for nested textarea values and the accessible checkbox name. Both checks passed on rerun.

## Recovery checklist

- [x] Use one statement with row locking and test forced rollback.
- [x] Round trip the complete rubric and correction provenance.
- [x] Add typed editor controls and manual recovery.
- [x] Reconcile solution item IDs and persist clearing.
- [x] Require confirmation and pin immutable versions.
- [x] Exercise security, ownership, conflicts, concurrent requests, grading and Chrome.
- [x] Run the full regression and build checks.
- [x] Write the final report.
- [x] Commit locally.

Verification commands and environment limitations are recorded in `PHASE_4B_RUBRIC_APPROVAL_REPORT.md`.

Local verification passed with 40 grader, 20 security, 12 integration, 12 document and 6 approval tests, including Chrome. TypeScript, build and audit exited 0. The separate live Vision probe returned HTTP 503 after 873 ms. Manual recovery passed.
