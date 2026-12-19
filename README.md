# ExamVision

Teachers can turn question papers and official solutions into versioned marking schemes, review scanned student answers and publish marksheets. The application uses Next.js, TypeScript, PostgreSQL, private Blob storage and NVIDIA. No Python service or training job is required.

## Start locally

Use Node.js 22 and npm. Run npm.cmd ci in the directory containing package.json. Copy .env.example to .env.local only if you have no existing local settings. Supply independent AUTH_SECRET and PII_MASK_SALT values, then run npm.cmd run dev.

Leave all database URLs unset to use local PGlite. Check inherited variables and .env too. A configured database URL takes precedence. For offline development use the storage doubles in the test suites. Never point local upload tests at production. Automated tests use disposable databases, synthetic inputs and mocked providers.

## Production

The existing project is `examvision-ai` at [examvision.saimsandhu.me](https://examvision.saimsandhu.me). Keep `EXAMVISION_ENV=production`, the dedicated Neon URL and the private `unstructured` store connection scoped to Production. Use `EXAMVISION_SCANS_STORE_ID` with Vercel runtime OIDC. The store ID selects the store. It grants no access by itself. A dedicated private token is supported only with the store ID unset.

The production schema already includes migrations 0000 through 0009. Verify it with the read-only catalog check in the [production runbook](DEPLOYMENT_GUIDE.md). Protect the existing backup branch and all unrelated tables in this shared database.

The private Vercel schedule `cleanup-expired-auth` runs daily at 03:00 UTC. It removes expired ExamVision sessions and email OTPs in a single transaction.

## Teacher workspace & navigation

ExamVision AI uses a modern SaaS workspace with a deep-navy sidebar and seven primary teacher sections:

1. **Overview** — Real-time workspace counts (exams, papers graded, pending review, grading progress), quick actions, recent exams, and recent grading activity.
2. **Exams** — Create exams, upload question papers and official teacher solutions, inspect extraction/matching, and approve versioned rubrics.
3. **Scan & Grade** — Capture student answer sheets via camera or image/PDF upload, crop/rotate pages, verify mapped answers, and run NVIDIA LLM grading.
4. **Review Queue** — Inspect criterion-level evidence, deduction explanations, and flagged items; override marks and explicitly approve final scores.
5. **Results & Reports** — View class analytics and download individual PDF marksheets or class Excel workbooks.
6. **Settings** — Educator account profile, AI grading & privacy safeguards summary, and session controls.
7. **Help** — Step-by-step workflow documentation, scanning best practices, FAQ, and interactive tour.

Administrator tools (**System Overview**, **User Management**, **Service Health**, **Application Settings**) live in a separate restricted **Administration** area visible only to admin accounts.

## Teacher workflow

1. Import a question paper and an official solution. Review each page. Complete missing questions and criteria manually if extraction fails.
2. Match solutions, assign marks and increments, set optional groups, resolve warnings, save and validate. Approve explicitly. Make subsequent changes in a new version.
3. Select an approved exam, identify the student and capture or upload pages. Review duplicate warnings and page order. Save rotation before choosing crop corners.
4. Crop visible identifiers out before using **Read with NVIDIA OCR**. Confirm corrected transcriptions and mappings or enter answers manually. Manual overrides take precedence until restored. Save mappings before leaving the scanner.
5. Select required optional answers. Check blanks and confirm grading. Resume interrupted runs and use teacher marks when provider dispatch is uncertain.
6. Review deductions, save overrides and explicitly approve the paper. Download a student PDF from review or use analytics for class PDF and Excel exports.

## Verify in PowerShell

```powershell
foreach ($suite in 'grader','security','deployment-config','cleanup','integration','documents','approval','scanner','image','scan-processing','answer-mapping','vision-mapping') {
  npm.cmd run "test:$suite"
  if ($LASTEXITCODE) { throw "Failed $suite" }
}
npx.cmd tsc --noEmit
npm.cmd run build
node scripts/check-release-traces.mjs
node scripts/rehearse-release.mjs
npm.cmd audit
git diff --check
```

Keep live-test flags unset. For browser coverage install playwright-core in a temporary directory, set NODE_PATH to its node_modules and EXAMVISION_TEST_CHROME to the Chrome executable before test:approval. The browser routes use local handlers.

See the [deployment guide](DEPLOYMENT_GUIDE.md) and [release report](FINAL_RELEASE_READINESS_REPORT.md). Keep the repository private pending historical security review.
