# ExamVision Phase G2 security remediation

## Decision

**Keep publication and deployment on hold.** Local changes and synthetic checks are complete. The cloud database migration, private store setup, payment configuration review, legacy document migration and separate Preview verification still require operator action. Existing public objects can still be retrieved by someone with their URLs.

The working tree was clean on refactor/llm-only-architecture at cf9f1e5. Inputs were PROJECT_AUDIT.md, the Phase 2 and 3A through 3C reports and the G1 findings supplied in the G2 request. No separate G1 file was present. There was no push, deployment, history rewrite, cloud migration, secret rotation or production data operation. Main, archives, tags, public branding and examvision.saimsandhu.me are unchanged.

## Findings and local remediation

| Finding | Change and status |
| --- | --- |
| Public scans, inline PDF page copies and receipt URLs | Private writes only. Authenticated file route, server-owned metadata, strict scan references and restricted receipt viewing. Old copies still need migration. |
| Static JWT key and masking salt | Required at runtime. HS256 verification requires expiry, subject and session ID. A live database session and current user record determine access. Logout revokes the session. |
| First registrant, zero-admin claim and signing-key reuse | New accounts are teachers. Separate owner code required even with zero admins. Account edits require an administrator. |
| Wallet details in code and excessive state responses | Blank defaults. Protected app_settings is authoritative. Public state exposes only banner, maintenance and signup flags plus empty user data. Signed-in state adds own records, quota, displayed plan fields and exchange rate. Owner settings and wallet usage stay in the admin API. |
| Client-controlled billing | Authenticated checkout selects one enabled account with headroom. Submission rechecks route and server prices. A dedicated annual flag replaces note interpretation. Approval and activation share one conditional PostgreSQL statement to prevent duplicate renewals. |
| Direct record references | Session-derived ownership for exams, questions, papers, overrides, grading and scan references. Invalid foreign IDs are rejected. Browser exports receive the signed-in teacher's data. Administrators manage records through the role-gated console. |
| Missing shared abuse controls | Atomic PostgreSQL counters, bounded periods, HTTP 429 and Retry-After. Page quota remains separate with HTTP 402. |
| Unbounded or untrusted uploads | Streamed body cap, one-file multipart contract, strict base64, Sharp decoding, PDF parsing and resource checks. Further isolation of PDF processing is recommended. |
| Ephemeral cloud fallback | Production and Vercel require the database. Configured connection failures cannot switch to local storage. Removed automatic cloud DDL and demo record deletion. Generic 503 responses and fixed diagnostic text. GET /api/health checks configuration and table reachability. |
| Vulnerable packages and stale assets | Dependencies patched, obsolete files removed, ignore rules expanded, independent verification workflow prepared. |

## Authentication and operational settings

Set independent random AUTH_SECRET and PII_MASK_SALT values in each environment, preferably at least 32 random bytes each. Use an encrypted secret manager or the Vercel project settings. Blank settings fail closed. The session cookie is HttpOnly, SameSite Lax, Secure in production and expires after seven days. State-changing requests require a matching Origin and reject conflicting Fetch Metadata. OAuth uses state or a managed challenge. Test callback domains, provider email verification and proxy origin behavior in Preview. No dedicated password reset route was found.

The rollout invalidates legacy JWTs without registered sessions. If signing material was exposed or the previous default was used, manually replace it and require fresh sign-in. Replace a compromised masking salt separately and plan for changed pseudonyms. Historical data is unchanged. Set OWNER_ACCESS_CODE only for controlled bootstrap, use a strong independent value, then remove it. Review existing admin assignments. Never enter the signing key into the console.

## Database and limits

1. Use a new isolated Neon test database or branch with synthetic records. Set EXAMVISION_DB_DATABASE_URL or DATABASE_URL to that environment only. Remove competing database aliases. Do not copy production student records into Preview.
2. Take an authorized backup before cloud rollout. In a reviewed transaction apply drizzle/0000_neon_schema.sql for the baseline and drizzle/0001_security.sql for additive legacy columns, security_limits, app_sessions, private_documents, annual_billing and the blank receiving number default. Existing payment rows and saved configuration are preserved. Local PGlite uses these same files. Do not use destructive schema synchronization.
3. Check existing app_settings.global_config receivingAccounts in the owner console. If the site previously depended on code defaults, configure enabled accounts before checkout. Verify any pending annual organization requests manually because existing rows default to monthly. Test approval, cancellation and duplicate decisions. Confirm health before opening traffic.
4. Keep a rollback snapshot and pause writes if checks fail. Do not restore public file delivery. Periodically purge expired security_limits, app_sessions and email_otp_tokens after review. Reconcile orphan uploads without automatic deletion.

RATE_WINDOW_SECONDS defaults to 300. RATE_LOGIN, RATE_OTP_SEND, RATE_OTP_VERIFY, RATE_SCAN, RATE_GRADE, RATE_UPLOAD, RATE_OWNER and RATE_OAUTH default respectively to 12, 4, 10, 40, 30, 50, 5 and 60. An atomic upsert resets expired counters. Rejected attempts do not extend a window. Authentication uses [Vercel client metadata](https://vercel.com/docs/headers/request-headers) only on Vercel, otherwise a shared bucket. OTP also has an email bucket. AI and uploads use the account ID. Tune for shared networks. Distributed attacks, delivery abuse and provider quotas need monitoring.

## Private documents and uploads

The local environment had legacy scans variable names. No live store access mode was established. SDK 3.0.0 supports [private put and get](https://vercel.com/docs/vercel-blob/private-storage). In each Vercel environment verify a separate private store. If needed, go to Storage, Create Database, Blob, Continue, select **Private**, and connect only the correct project environment. Set its server token as EXAMVISION_PRIVATE_READ_WRITE_TOKEN. Avoid conflicting default store bindings. No store was created. Without the private configuration scanning and receipt uploads fail closed.

Only the application constructs documents/{UUID}. The database records owner, purpose and validated media type. GET /api/files/[id] permits the owner and allows admins to review receipts. It streams the SDK response with fixed inline filename, nosniff, same-origin resource policy and private no-store caching. PDF scans store rasterized pages. No independent official-solution file uploader was found. Text references and rubrics remain scoped to their exams. Future solution files must use equivalent authorization.

Vercel documents a [default 4.5 MB function limit](https://vercel.com/docs/functions/limitations). No optional uplift is assumed. The request cap is 4,200,000 bytes including encoding. UPLOAD_BYTES defaults to 3,000,000, UPLOAD_DIMENSION to 6,000, UPLOAD_DECODED_BYTES to 64,000,000, UPLOAD_PAGES to six and UPLOAD_FILES to one. Upload multiple files as separate requests. Camera frames are scaled to at most 1,920 pixels per side. JPEG, PNG and WebP are supported. PDFs are scan-only. Encrypted, active, unsupported or oversized content can be rejected. Large warped results may also exceed limits.

For larger documents, use the [Blob client upload flow](https://vercel.com/docs/vercel-blob/client-upload) in a future change. Authenticate and rate-limit token issuance, reserve a short-lived owner-bound random quarantine path, restrict size and types, and require private access. Verify the signed completion callback against the reservation and store. Validate bytes and resource limits in isolation before marking a file readable. Reject replay and unclaimed paths. This design is not enabled in G2.

### Legacy copy procedure requiring approval

1. Inventory the old store and join submissions.scanned_pages, graded_answers.image_url and subscription_requests.receipt_url to their teacher or payer. Include inline data and any separately managed solutions. Keep a restricted manifest. Quarantine ambiguous ownership.
2. Copy from the verified source store only into fresh private UUID paths. Never fetch arbitrary database URLs. Preserve originals. Use an idempotent mapping and reconcile duplicate references.
3. Compare byte length, SHA-256, format, owner and purpose after reading private copies back. Stop on discrepancies. Handle non-image originals separately before enabling their delivery.
4. In small transactions insert metadata and replace all matching references with protected routes. Retain a restricted rollback mapping. Verify row counts and skip changed rows.
5. Test owner, second teacher, signed-out and admin access, receipt preview, review and direct anonymous Blob denial. Reconcile the manifest and backups. Old links remain exposed until removed.
6. Obtain separate explicit deletion approval before removing any old public copy. Verify old URL and cache invalidation afterward. No step ran against production.

## Dependency and verification evidence

The registry baseline reproduced 12 findings, one critical, six high and five moderate. Upgraded jsPDF to 4.2.1 with AutoTable 5.0.9, Blob to 3.0.0, Next to 15.5.31 and PostCSS to 8.5.35. Kept React and the Next major version. Replaced xlsx with write-excel-file 4.1.18 because the application needs only workbook generation. Added Sharp and pdf-lib. A scoped esbuild 0.25.12 override removed the remaining four Drizzle tooling findings. Drizzle Kit version command and clean installation succeeded. Retest schema generation before future upgrades. Both npm audit and npm audit --omit=dev returned zero findings. Advisory coverage is incomplete by nature.

| Local check | Result |
| --- | --- |
| npm ci in isolated checkout without local dotenv files | Passed on Node 22 |
| npm run test:grader | 40/40 deterministic grading tests passed |
| npm run test:security | 20/20 passed |
| npx tsc --noEmit | Passed |
| npm run build | Passed, 16 static pages generated |
| Gitleaks 8.30.1 | No scanner findings in staged diff, tracked snapshot or all accessible Git refs including archive, remote-tracking branch and tag |

Security tests call route handlers with mock cookie access and synthetic teachers plus an admin. PGlite runs real SQL, repeat migration, counter contention, OTP consumption, session revocation and subscription operations. Tests cover forged IDs and roles, public allowlists, foreign origins, missing secrets, sanitized failures, file access, malformed input, upload limits and privacy options. Blob calls are mocked. Real generated XLSX XML and PDF glyph maps were checked for marks, math, accented text and an Urdu/Arabic-script sample. Visual shaping, physical cameras, browser sessions, provider callbacks, live cloud behavior and actual GitHub Actions execution remain unverified.

Manual inspection identified historical fallback signing material in src/lib/auth.ts and masking material in src/lib/piiMasker.ts at 037b117. Treat both defaults as compromised if ever used. Follow the rotation guidance above. Historical wallet information and internal reports remain accessible in Git. Decide on a separate history and privacy review before making the repository public. Gitleaks did not independently flag those defaults. Its result cannot establish that no credentials exist.

## Publication and Phase 3D

Use Git Credential Manager locally. Keep GitHub tokens out of application dotenv files, Vercel and CI. An ignored local environment contains a Git credential variable name. Relocate it manually and review scope. No value was printed or rotated. Require the security workflow in branch protection. It uses read-only repository permissions, ephemeral test secrets, full-history scanning and no deploy job.

After approval follow local development and testing, GitHub, Vercel Preview, then Production. In Vercel Settings, Environment Variables, scope database, private storage, auth, masking, OAuth, email, NVIDIA and temporary FASTAPI_URL settings separately to Development, Preview and Production. Keep production secrets away from forks and untrusted code. Disable automatic production promotion until review. Preview must use isolated synthetic services and no real student uploads. Confirm existing domain and cookie behavior after an approved rollout.

For Phase 3D, verify legacy FastAPI and external image processing privacy, isolate PDF rendering with strict CPU and memory limits, test direct uploads, add browser and staging coverage, and plan bounded NVIDIA grading integration with cost and deadline measurements. Existing legacy training hooks, FastAPI and Render dependencies remain. No new training, provider or grading integration was introduced. The six protected grading engine files are unchanged.

## File inventory

A indicates added, M modified and D removed relative to cf9f1e5. The three removals had no runtime or deployment references. Historical reports mention the UI artifact. The README now identifies the logo actually used in exports.

~~~text
M	.env.example
A	.github/workflows/security.yml
M	.gitignore
M	README.md
D	code.html
A	drizzle/0001_security.sql
D	logo.png
M	package-lock.json
M	package.json
A	public/fonts/DejaVuSans.ttf
A	public/fonts/LICENSE
M	src/app/api/admin/route.ts
M	src/app/api/auth/oauth/callback/route.ts
M	src/app/api/auth/oauth/route.ts
M	src/app/api/auth/route.ts
A	src/app/api/files/[id]/route.ts
M	src/app/api/grade/route.ts
A	src/app/api/health/route.ts
M	src/app/api/scan/route.ts
M	src/app/api/state/route.ts
M	src/app/api/warmup/route.ts
M	src/components/AuthScreen.tsx
M	src/components/LiveScannerView.tsx
M	src/components/OwnerAdminView.tsx
M	src/components/PricingPlansView.tsx
M	src/components/ReviewQueueView.tsx
M	src/context/ExamVisionContext.tsx
M	src/db/index.ts
M	src/db/schema.ts
M	src/lib/appConfig.ts
M	src/lib/auth.ts
M	src/lib/blobStorage.ts
M	src/lib/dbQueries.ts
M	src/lib/emailOtpService.ts
M	src/lib/exportUtils.ts
M	src/lib/nvidiaVisionOcr.ts
M	src/lib/piiMasker.ts
M	src/lib/quotaAndSettings.ts
A	src/lib/secrets.ts
A	src/lib/security.ts
A	src/lib/uploads.ts
M	src/lib/upsertAuthUser.ts
M	tests/register-ts-loader.mjs
A	tests/security.test.cts
D	verify_postgres_e2e.mjs
A	PHASE_G2_SECURITY_REMEDIATION_REPORT.md
~~~
