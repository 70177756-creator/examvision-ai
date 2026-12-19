# ExamVision AI release readiness • 19 December 2026

## Release decision

**GO for the requested release and public demonstration.** [ExamVision AI](https://examvision.saimsandhu.me) was serving the verified merge on 19 December 2026 at 22:44 Pakistan time. The owner selected automated teacher testing and anonymous live checks. Authenticated production operations and physical camera capture remain unverified.

| Release evidence | Verified result |
| --- | --- |
| Private repository | [ExamVision PR #1](https://github.com/70177756-creator/examvision-ai/pull/1) merged from `release/production-candidate` to `main` |
| Release head | `d663c3cae74615fa705fae727762cab32bb11f0f` |
| Production source | [`3e1a7c5fa965fdb0019981dd2f6954c5bf4de4f4`](https://github.com/70177756-creator/examvision-ai/commit/3e1a7c5fa965fdb0019981dd2f6954c5bf4de4f4) |
| Tested tree | `e16fee3323dd5384edf22f5a903f1b5ad98c31f2` on the release head, the merge and local development commit `9b6083acb22e37ac3ec233f58fa1a79684cc535e` |
| GitHub Actions | Security and grading passed on [branch](https://github.com/70177756-creator/examvision-ai/actions/runs/50518112549), [PR](https://github.com/70177756-creator/examvision-ai/actions/runs/50518116450) and [main](https://github.com/70177756-creator/examvision-ai/actions/runs/50518497181). The separate Checks endpoint was restricted. Actions job steps and the PR's clean merge status were directly accessible. |
| Production project | Existing `saimsandhu132-9136/examvision-ai`, GitHub production branch `main`. No new hosting, database, storage or Preview resources. |

## Production checks

The first Git-triggered deployment was blocked because Vercel had paused the project. The owner approved a temporary project-only firewall rule denying all paths. No other custom rules or pending changes existed. After activation and unpause, the custom domain and production alias returned 403 for both the root and health routes. A new production build used the linked GitHub repository and exact merge SHA.

Vercel marked production deployment `dpl_G7KTTsvZCJRGrtsBhrBPYm2y3qJB` READY and assigned both domains to the verified SHA. The approved temporary rule was then removed. Live firewall inspection found no custom rules and no pending changes, matching the pre-cutover state.

| Live check | Observed |
| --- | --- |
| [Custom domain](https://examvision.saimsandhu.me) and [Vercel alias](https://examvision-ai.vercel.app) | Root and health returned HTTP 200 on both. |
| [Health](https://examvision.saimsandhu.me/api/health) | Only `available: true`. This exercises the configured DB objects, secret presence and request-time OIDC identity. |
| Chrome at 1366 and 390 pixels wide | Rendered branded sign-in, email and password fields, no horizontal overflow or uncaught page errors during observation. |
| Anonymous auth and state | 200, no user, empty exam and submission lists, null quota. |
| Unauthorized requests | 401 on admin, drafts, grade GET/POST, scan POST, synthetic file and scan answer GETs. API responses tested above disabled caching. |
| Vercel Schedules | One active static entry `cleanup-expired-auth` in `default`. Daily `0 3 * * *` UTC (08:00 Pakistan time), private function `api/schedules/cleanup`. Public GET and empty JSON POST returned 404. No live invocation was forced. Check the first natural run in Vercel Schedules for delivery and aggregate counts. |

## Configuration and safety

- Vercel confirmed `EXAMVISION_ENV=production`. The dedicated `EXAMVISION_DB_DATABASE_URL`, `AUTH_SECRET`, `PII_MASK_SALT`, `NVIDIA_API_KEY` and `EXAMVISION_SCANS_STORE_ID` were present in Production. The owner confirmed rotation of the signing and masking secrets. Local signing and masking values no longer matched the old defaults. Sensitive Vercel values cannot be compared directly. No further rotation was performed in this release pass.
- Existing store `unstructured` was private and connected to Production with prefix `EXAMVISION_SCANS`. Its ID matched the configured ID and the project's OIDC setting was enabled. Anonymous access to a synthetic private path returned 403. The server uses request-time OIDC with that store ID. Authenticated production uploads and downloads were excluded by the owner's test scope.
- One synthetic NVIDIA grading request from the local application returned HTTP 200 using `nvidia/nemotron-3.5-lightning-30b-a3b`. The validated provisional result awarded 1 of 2 with a reason for the one-mark deduction. No student material, repair requests or repeated live model tests. The Production key itself was checked for configuration only.
- The release extends Neon email configuration to recognize `EXAMVISION_DB_NEON_AUTH_BASE_URL`. It retains the existing direct and legacy aliases. Tests verify the prefixed integration setting. No production email was sent.
- Preserved the existing schedule and dependency work, including `@vercel/schedules` and the Zod override. The private handler checks production, dispatch source, namespace and job name. One SQL statement deletes only expired ExamVision sessions and OTPs up to the earlier of the scheduled time and database time. Synthetic tests cover rejected dispatch, forced rollback, repeat invocation and preservation of unrelated records including rate-limit buckets. Added `test:cleanup` to package scripts and CI. Updated the environment template, README and deployment guide.
- Git history scans used Gitleaks 8.30.1 with redaction, including the fetched release history in CI. No detector findings. Historical default credentials and personal wallet details in older history remain sensitive. Keep the repository private and do not publish the development history. This release used the sanitized branch without rewriting history.

## Database and recovery

The operator record below documents the earlier migration. This release did not repeat it. The local SQL generator reproduced the locked SHA-256 recorded below without sending SQL to production. The read-only live comparison against migrations 0000–0009 matched all 239 expected signatures. The ready backup branch remains a child of main. Local encrypted archive verification passed SHA-256, Windows DPAPI unwrap, AES-GCM authentication and PostgreSQL archive listing. Before reopening traffic, the ordered digest of the 21 original table names and counts matched the encrypted backup's sidecar. This comparison does not check row contents. The count digest also matched after traffic reopened. No new restore or restore drill was run during this release.

Read-only checks confirmed four enabled ExamVision protection triggers, three validated internal Paddlecourt foreign keys and no orphan bookings. Paddlecourt table counts matched the earlier operator record. No production migrations, manual cleanups, Paddlecourt writes or shared-database restores were issued.

### Earlier operator record from 19 December 2026

- **Target:** Neon project `neon-yellow-flame`, branch `main`, database `neondb` (PostgreSQL 18.7).
- **Pre-migration Backup Checkpoint:** Recoverable Neon branch `backup-pre-examvision-migration-20261219` (state `ready`).
- **Pre-lock generator SQL SHA-256 (UTF-8 LF):** `9a33601f443507c4a13acb8199fb0057eecf6fc06016d1b10d422a396bb3f786`
- **Final Locked SQL SHA-256 (UTF-8 LF):** `ea3c9f94731887d660a7c78f640e0b7929e88df22164bc010652469b055de296`
- **Exact Diff from Previous SQL:** Added minimum transaction-level ExamVision-only locks immediately after the schema guard (`DO $$ ... END $$;`) and inside `SET LOCAL lock_timeout = '5s'`:
  - `LOCK TABLE public.exams, public.users IN SHARE ROW EXCLUSIVE MODE;`
  - `LOCK TABLE public.graded_answers, public.questions IN SHARE MODE;`
  - `LOCK TABLE public.submissions, public.subscription_requests IN ACCESS EXCLUSIVE MODE;`
  - Zero locks on Paddlecourt tables (`bookings`, `courts`, `time_slots`), which have zero foreign keys to `users` or any ExamVision table.
- **3-Session Concurrent Rehearsal (`scripts/rehearse-concurrent-migration.mjs` on disposable Neon branch `rehearsal-examvision-migration`, deleted after pass):**
  - Lock timeout & rollback: Session A timed out cleanly with `55P03` (`lock_not_available`) when `submissions` was locked, leaving zero partial tables.
  - Concurrent Session B (Paddlecourt): Row-lock/write on `public.courts` completed unblocked (`847ms`) while Session A held ExamVision locks.
  - Concurrent Session C (ExamVision): Conflicting writes on `public.submissions` and `public.users` blocked and failed with `55P03` as expected, then succeeded immediately post-commit.
  - All 239 expected schema signatures matched and 36 additional existing objects (Paddlecourt + extra) were preserved.
- **Production Execution:** Committed once in `786ms`.
- **Production Verification:** All 239 expected ExamVision schema signatures verified (`0` missing, `0` mismatched); 36 additional existing objects preserved; read-only counts verified.

## Verification

Windows used Node 22.14.0 and npm 10.9.2 through `npm.cmd` and `npx.cmd`. The 12 local suites used synthetic inputs, disposable storage and mocked model responses. The Chrome-enabled approval suite includes one browser-only test. The Linux main job reported 126 passing tests, zero failures and zero skips across the same scripts with that optional browser case disabled. All 26 main job steps passed.

| npm script | Local passed |
| --- | ---: |
| test:grader | 40 |
| test:security | 22 |
| test:deployment-config | 6 |
| test:cleanup | 1 |
| test:integration | 13 |
| test:documents | 12 |
| test:approval | 7 |
| test:scanner | 9 |
| test:image | 3 |
| test:scan-processing | 5 |
| test:answer-mapping | 5 |
| test:vision-mapping | 4 |
| **Total** | **127** |

- TypeScript, Next.js production build, 19 deployment trace manifests, `git diff --check` and both full and production dependency audits passed. Both audits found zero vulnerabilities. A separate Windows Vercel CLI packaging attempt hit a symlink permission error (`EPERM`). The hosted Linux production build and alias assignment succeeded.
- The automated journey exercised sign-in, owner checks, private paper and solution fixtures, extraction and rematching, approval, version pinning, optional selection, scan correction, grading, teacher override, finalization, reopening and generation of PDF and Excel output. Other tests cover timeouts, retries, duplicates and rollback. The Chrome scanner test uses synthetic pages. These tests do not exercise a live teacher account, a real device camera, real student data or production storage writes.
- Seven Neon skill directories and the Vercel Schedules skill were present. The Neon plugin was referenced in Codex configuration. No live Neon MCP tool was available in this session. Database checks used Neon CLI and the read-only database interface.
- GitHub permissions and Vercel sign-in were resolved before merging. The sanitized branch contains 158 changed files versus the previous main. The final release adjustment changed 12 files. See [the release change](https://github.com/70177756-creator/examvision-ai/commit/d663c3cae74615fa705fae727762cab32bb11f0f) for code, CI, dependency and documentation details. This post-deployment record is local to avoid triggering a second production rollout.

## If a critical issue appears

Pause only `examvision-ai`, retain deployment logs without private data and confirm both public aliases stop serving traffic. Inspect the failed deployment, installed schema, OIDC identity and schedule state before choosing a compatible application fix. Do not automatically serve the older application against the migrated database. Keep the recovery branch and encrypted backup. A database repair requires a separate, reviewed plan that preserves intervening Paddlecourt and ExamVision activity. Never restore the entire shared database in place as an application rollback.

## Earlier security and storage work

- The security fixture restored an unsupported literal local environment and previously lacked the private credential required by health. A shared mock could also leave the negative token test authenticated. The fixture now clears inherited deployment selectors, uses synthetic credentials and resets environment and cookie state per test. Production validation remains strict. Local PGlite imports are excluded from production bundles.
- Blob SDK 3.0.0 receives private access, EXAMVISION_SCANS_STORE_ID and a per-request Vercel identity. A missing identity fails closed even with unrelated tokens present. Dedicated token mode remains available when the store ID is absent. Health verifies configuration, required secret presence and schema objects without reading documents. It cannot validate cloud permissions.
- The first SDK retrieval test intercepted global fetch, while the SDK used Undici. A synthetic request returned HTTP 400. The corrected test mocks the actual SDK transport, verifies the private hostname and identity and proves ownership is checked before download.
- Removed two ignored, unreferenced legacy project files, dtbfb0244-promo-video.webm and stitch_examvision_ai_grading_platform.zip (31,460,248 bytes total). The ZIP contained only code.html. Preserved required assets, local databases and reports. Redacted a personal filesystem path in PROJECT_AUDIT.md and preserved Markdown line breaks in historical report headers.
- A separate release/production-candidate snapshot based on upstream main allows publication of the verified tree without publishing intermediate local commits containing personal paths. The original development branch remains intact. vercel.json disables automatic deployment of both non-production branches. Keep the repository private.

## Teacher workflow and changed files

- ExamDraftView, ExamManagerView and RubricEditor now refresh approved data and offer direct scanning of that version. AuthScreen and UserGuideModal describe explicit OCR. Manual editing remains available for failed extractions.
- LiveScannerView, ExamVisionContext and the scan routes handle ordered private pages, per-page NVIDIA consent, cumulative corrections, replacement IDs, duplicate warnings, retry and saved mappings. referencePdf.ts and referenceWorker.mjs rasterize student PDFs even when embedded text exists. Original images remain separate from corrected derivatives. PDF capture stores rendered pages.
- answerMapping.ts and nvidiaVisionOcr.ts use section, number and subpart data, page-scoped IDs and a single configured vision model. Unreadable or uncertain regions require teacher action. Explicit manual overrides win. gradingRuns.ts verifies cited segments against saved teacher answers and corrected pages. Approved choose-N totals and version pins are retained.
- ReviewQueueView, GradingProgress, AnalyticsExportView and exportUtils.ts surface official and student answers, criterion evidence, mistakes, deductions, feedback, marks, status and overrides. Class PDFs require a selected exam. Student PDF and workbook share the evaluation formatter. A teacher score can differ from the original AI allocation.
- dbQueries.ts, gradingRuns.ts, db/schema.ts and types/exam.ts implement revision-checked review. One SQL statement writes the paper and answer decisions. Totals are recalculated from owner-scoped answers. Saving marks leaves the paper pending until explicit approval. The server retains AI evidence and confidence. Completed grading runs keep their original assessments. Regrading updates the current projection. This release provides no separate timeline of every teacher edit.
- Removed tracked ml_pipeline runtime, Docker and Render definitions, continualLearning.ts, fastApiUrl.ts, warmup, admin training actions, training UI and fabricated metrics. Historical database tables remain intact. appConfig.ts and quotaAndSettings.ts no longer supply model-training defaults. No changes to payment flows. No npm package was needed solely by the removed service.
- The auth route and emailOtpService.ts pass the request origin for Neon OTP. The health route checks schema dependencies. db/index.ts separates production Neon from db/local.ts. next.config.mjs traces worker dependencies. scripts/check-release-traces.mjs checks for sensitive paths and missing PDF dependencies. README, environment template, ignore rules and GitHub CI cover the new workflow.
- Tests changed in tests/approval.test.cts, scannerBrowser.cts, scannerApi.test.cts, security.test.cts and answerMapping.test.cts. Use `git diff --stat b0f7998 3e1a7c5` for the full manifest.

## UI/UX Redesign & Production Release (19 December 2026)

- **Branch:** `ui/modern-teacher-workspace` (cleanly based on `origin/main` `3e1a7c5` to preserve production history and exclude private local commits).
- **Design System & Navigation:**
  - Upgraded design tokens (`tailwind.config.ts`, `src/app/globals.css`) and added reusable SaaS UI primitives (`src/components/ui/Primitives.tsx`) with deep-navy sidebar (`#0B1221`), crisp slate/white surfaces (`#F8FAFC` / `#FFFFFF`), refined blue/indigo accents (`#2563EB` / `#4F46E5`), `Plus Jakarta Sans` + `Inter` typography, accessible focus rings, and collapsible mobile drawer.
  - Reorganized main teacher sidebar into 7 sections: **Overview**, **Exams**, **Scan & Grade**, **Review Queue**, **Results & Reports**, **Settings**, and **Help**.
  - Added dedicated `SettingsView.tsx` and `HelpView.tsx`, redesigned `DashboardView.tsx` with real metrics and 5 primary actions, and redesigned restricted `OwnerAdminView.tsx` into **System Overview**, **User Management** (masked emails), **Service Health** (live `/api/health`), and **Application Settings**.
  - Removed legacy `Plans & Quota`, receiving wallets, wallet failover, personal payment numbers, deferred payment controls, obsolete pricing, raw database explorer/editor, and ML training UI from ordinary teacher navigation and Administration.
- **Verification Results:**
  - **129/129** automated tests passed (`0` failed): 11 existing suites (`125/125`) + new `tests/redesignNavigation.test.mjs` (`4/4`).
  - `tsc --noEmit`: PASS (`0` errors).
  - `npm run build` (Next.js 15.5.31): PASS (`16/16` static pages; First Load JS reduced to `166 kB`).
  - `scripts/check-release-traces.mjs`: PASS (`19` App Router build manifests checked).
  - `npm audit --omit=dev`: `0` vulnerabilities.

## Operating limitations

- Crop or redact identifiers before OCR. The provider receives image pixels. Text masking cannot remove identifiers in an image. Use manual entry if safe cropping is impossible.
- A scanner draft is tab-local. Save mappings before navigation. Clearing the working scan does not remove underlying private records. Define retention and deletion procedures before real student use.
- Storage and SQL are separate services. A hard termination after charging quota but before caching the upload result may need operator reconciliation. Preserve the same retry key and investigate repeated in-progress responses. Do not repeatedly submit fresh uploads. Large PDFs may require splitting.
