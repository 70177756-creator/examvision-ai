# ExamVision Phase 4B | Teacher rubric editor and examination approval

Local implementation on `refactor/llm-only-architecture` from Phase 4A commit `0a0faa6`. All 90 local tests passed. The separate synthetic NVIDIA Vision request returned HTTP 503. Manual entry works with failed or pending extractions.

## Teacher workflow

1. Open **Examinations > Import documents**. Upload the paper and solution or enter a typed solution. Select a saved draft to resume.
2. Run extraction or choose **Review or enter manually**. After an interrupted call, use the existing recovery and retry controls. Inspect the protected originals, extracted evidence, solution steps and warnings. PDFs download privately. Images and typed pages can be inspected inside the editor.
3. Navigate by question, correct its text, section, number, subpart, type and allocation, and set the answer and policies. Add a manual question when extraction missed one. Select a solution, reassign it, or select **No match**. Reassigning prompts before replacing answer text and steps. Review existing criteria after a rematch.
4. Add or remove criteria, specify full credit, optional partial credit, allowed scores, alternatives, formulas, units, keywords, exact wording and carried-forward errors. Proposed criteria remain unapproved until explicit approval. Unknown allocations are blank.
5. **Save draft** writes all questions. **Reload saved draft** retrieves the saved revision. Browser unload and editor exit prompt when there are unsaved changes. Confirm each question and the overall review, including unused solutions and any manual transcription.
6. **Save and validate marking scheme** writes corrections first. Correct the displayed issues if needed. **Approve examination** requires an unchanged validated revision and explicit confirmation. Return to examinations to refresh the exam list. Reopen the approved draft for its history and use **Create new revision** for changes.

## API and validation

The existing guarded `/api/drafts` route uses the signed session, same-origin protection, request limits, private sources and persistent per-user limits. GET with an owner-scoped draft ID returns source pages, derived questions, solutions, unused entries, saved rubric and version history. POST includes the draft ID and expected revision. Cross-owner reads or writes return 404. Invalid commands return 400. Conflicts return 409 and require reloading the saved revision. The rubric edit budget is 500,000 bytes.

| Action | Effect |
| --- | --- |
| `rubric` | Save the complete teacher array, reviewed flags, total and one-to-one item mappings. Explicit null suppresses automatic matching. Source extractions remain separate. |
| `match` | Reassign a solution item or clear it. A displaced question loses its previous answer link and requires review. |
| `validate` | Run the shared validator against persisted corrections and record needs_review or ready_for_approval. |
| `approve` | Require literal confirm=true and revalidate the saved version before calling PostgreSQL. |
| `revise` | Copy the approved content to an editable draft in the same series. The original stays approved. |
| `archive` | Lock an unapproved draft. |

The validator checks complete question coverage, unique section/number/subpart combinations, usable answers, manual-answer confirmation, solution ownership, distinct assignments and explicit review. The teacher can resolve historical warnings without changing source data. MCQs use two to four options and a matching letter key. Each criterion requires a unique ID, description, positive mark allocation and full-credit requirement. Totals and increments use integer thousandths. Explicit score sets must include zero and full credit, stay within bounds and follow the increment. Intermediate scores require partial-credit instructions for subjective criteria. Strict schemas reject unsupported fields such as negative marking. Equal-weight optional groups use the specified number to answer when calculating the total.

## Database and version history

`drizzle/0004_approved_rubrics.sql` adds approved snapshots, an edit history and protection triggers. Rubric corrections record the owner, revision, time and edited data. No student data or credentials are needed in edit history. The SQL function locks the owned draft, checks revision, readiness and rubric equality, then writes exam, questions, snapshot and approved state in one statement transaction. A failed insert rolls everything back.

Each approval creates a distinct exam ID and a unique series/version pair. This preserves existing submission foreign keys. Question rows use exam-specific IDs and integer positions. Full original labels, logical question IDs, type, policies, source references, teacher, timestamp and digest remain available in the snapshot. Database triggers block changes to the approved snapshot and exam projections. The legacy editor disables edits on approved exams.

New runs pin the snapshot digest, version and draft ID, with a separate question hash for change detection. Existing manual exams keep their original question hash behavior. The regression test graded a synthetic Q1(a) MCQ against v1, approved an edited v2, then verified the original run, submission and v1 rubric were unchanged. No historical data was backfilled.

## Files

- Teacher controls and workflow are in `src/components/ExamDraftView.tsx`, `src/components/RubricEditor.tsx` and `src/components/ExamManagerView.tsx`.
- Contracts, effective matches, validation and commands are in `src/lib/draftContracts.ts`, `src/lib/draftMatching.ts`, `src/lib/rubricValidation.ts` and `src/lib/examDrafts.ts`.
- Storage and authorization changes are in migration 0004, `src/db/index.ts`, `src/db/schema.ts`, `src/lib/dbQueries.ts` and `src/app/api/state/route.ts`.
- Version references, question types and marking increments are in `src/lib/gradingRuns.ts`, `src/lib/gradeItem.ts`, `src/lib/labels.ts` and `src/types/exam.ts`.
- Tests and automation are in `tests/approval.test.cts`, `tests/approvalAtomic.test.cjs`, `package.json`, `.github/workflows/security.yml` and `.gitignore`. See `PHASE_4B_DIAGNOSTICS.md` for D1 through D12.

## Verification

| Command | Result |
| --- | --- |
| `npm run test:grader` | 40 passed |
| `npm run test:security` | 20 passed |
| `npm run test:integration` | 12 passed |
| `npm run test:documents` | 12 passed |
| `npm run test:approval` with local Chrome enabled | 6 passed |
| `npx tsc --noEmit` | Exit 0 |
| `npm run build` | Exit 0, 17 static pages generated |
| `npm audit` | Exit 0, zero vulnerabilities |

The approval suite used disposable PGlite, synthetic signed sessions and local route handlers. It covered forged fields, unowned drafts, stale and duplicate requests, missing and inconsistent criteria, unmatched IDs, warning resolution, partial-credit allocation, manual recovery, full-field round trips, version preservation and rollback. A forced CHECK constraint failure on the last insert left no exam, questions or rubric and preserved the draft revision. Competing requests produced one approval and one conflict.

The mobile Chrome run used a 390 by 844 viewport with the real React editor bundled by esbuild and requests intercepted locally. It exercised add/remove, match/rematch/clear, save, reopen, validate and confirmation. To include it locally, make `playwright-core` resolvable by Node and set `EXAMVISION_TEST_CHROME` to the browser executable before running the approval suite. This run used playwright-core 1.66.1 in a separate local tools directory. CI runs the five non-browser tests without those optional tools.

## Limits and manual actions

- The Drizzle Neon HTTP adapter sent one parameterized statement through a local transport into PGlite. PGlite serializes requests on one embedded engine. Live Neon, independent PostgreSQL sessions, deployment permissions and real Blob traffic remain unverified.
- Review migration 0004 before applying it to a separately authorized environment. Local PGlite loads it automatically. Any disposable database built from the earlier unfinished migration should be recreated or explicitly upgraded first. Verify function and trigger permissions and two-session approval races in staging. No production database was accessed.
- The separate `node .draft-test.cjs --live-synthetic` probe sent one synthetic image. NVIDIA returned HTTP 503 (SERVER_ERROR) after 873 ms without usage metadata. Live OCR quality remains unverified. Use manual entry during outages. No automatic provider fallback was added.
- Optional groups can be validated and approved. The existing grading path rejects a run if counting every question would inflate the approved maximum. Phase 4C should implement explicit optional question selection, exercise enforcement of the additional marking policies against a live provider, and verify end-to-end scoring across every supported language and question type.
