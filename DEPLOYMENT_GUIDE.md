# ExamVision production runbook

Use the existing private GitHub repository, Vercel project `examvision-ai`, Neon database, and private Blob store `unstructured`. Do not provision Preview resources. The feature and release candidate branches are excluded from automatic deployment in vercel.json. Keep main unchanged until the gates below pass.

## 1. Confirm credentials and routing

- In Vercel, open **examvision-ai ? Settings ? Git**. Verify the repository is `70177756-creator/examvision-ai`, production branch is main, and the root contains package.json and vercel.json. Verify Next.js, Node 22, npm ci and npm run build. Confirm the production domain is [examvision.saimsandhu.me](https://examvision.saimsandhu.me). Record the current working deployment ID and commit.
- In **Settings ? Environment Variables**, use Production only. Check inherited and integration settings as well. Never put secrets in NEXT_PUBLIC variables, tickets or logs. Keep production credentials away from non-production branches.
- In **Storage ? unstructured ? Projects**, confirm private access and the Production-only OIDC connection to examvision-ai with prefix EXAMVISION_SCANS. Verify the store ID corresponds to this store. Do not reconnect to a public store or create another one.

| Setting | Production requirement |
| --- | --- |
| EXAMVISION_ENV | Set to production. Leave empty locally. |
| EXAMVISION_DB_DATABASE_URL | Existing Neon pooled TLS connection. Verify the project, branch and database match the intended migration target. Deployed database selection ignores aliases. |
| AUTH_SECRET and PII_MASK_SALT | Generate independent secrets with at least 32 random bytes each in a password manager. Replace historical defaults in local and production configuration and invalidate affected sessions at cutover. Signing rotation requires users to sign in again. Masking rotation changes future pseudonyms. |
| EXAMVISION_SCANS_STORE_ID | Integration-provided ID. The server passes it and the request identity to Blob SDK 3.0.0 for private writes and reads. Vercel supplies OIDC at runtime. Never paste an identity token into configuration. |
| EXAMVISION_SCANS_WEBHOOK_PUBLIC_KEY | Integration-managed. No webhook authentication is used for document access. |
| EXAMVISION_PRIVATE_READ_WRITE_TOKEN | Optional alternate mode only if the store ID is unset. Must belong to the intended private store. Generic or legacy tokens are ignored. |
| NVIDIA_API_KEY | Existing server-only key. Keep live flags off for routine verification. Leave NVIDIA_API_BASE unset. |
| Email OTP | Confirm Neon Auth email OTP and trusted production origin with NEON_AUTH_BASE_URL or EXAMVISION_DB_NEON_AUTH_URL. The app can infer an endpoint from Neon but delivery still needs verification. Alternatively use RESEND_API_KEY with a verified EMAIL_FROM. |
| Optional OAuth | Keep configured GOOGLE, GITHUB or MICROSOFT client ID and secret pairs only for enabled providers. Verify callback URLs under /api/auth/oauth/callback?provider=google, github or microsoft as applicable. |
| OWNER_ACCESS_CODE | Keep unset after owner bootstrap. |

See [.env.example](.env.example) for limits and model settings. No FastAPI or Render dependency is required. Keep Git credentials outside the application environment. The local PAT should move to a credential manager. Rotate it if exposed.

## 2. Protect the database

1. Pause writes during the cutover. Confirm Neon restore history covers the window, record a UTC restore point and create an encrypted backup outside the repository using a trusted backup client with the direct TLS connection. Verify the backup can be read and restored offline. Keep access limited. Stop if recovery is unavailable.
2. From the repository with Node 22 and the authorized dedicated URL, run `node --env-file=.env scripts/check-neon-schema.mjs`. Check the inherited environment first because it overrides dotenv. Only a read-only catalog query goes to Neon. The reference migrations run in memory. Exit 1 means differences, exit 2 means the check failed. Compare with the release report and review any drift. The check compares expected objects, not unrelated extra objects, stored data or migration ledger entries.
3. Run `node scripts/rehearse-release.mjs`. For the exact inspected starting schema, use PowerShell `node scripts/rehearse-release.mjs --print-sql | Set-Clipboard`. Review the entire generated transaction in a secure editor. It creates the missing indexes and security tables, normalizes two future defaults, adds annual_billing and installs the missing grading, approval and scanner objects. It installs the final 0005 writer without a data backfill because approved_rubrics is newly created. It never connects to Neon. Do not use this plan on a partially upgraded database.
4. Only after backup confirmation and migration approval, paste the reviewed transaction into the Neon SQL Editor for the verified database and execute once in the maintenance window. Index creation can block writes. On error roll back the transaction and investigate before retrying. Never run schema push, reset or the full migration chain on this database.
5. Repeat the read-only comparison and require zero differences. Resolve any catalog normalization differences by reviewing definitions. Verify existing row counts and permissions privately. Record the upgrade in the operator log. No migration runs at application startup.

## 3. Release and recovery

- Require successful GitHub checks on the exact reviewed candidate. Confirm Production environment settings and Blob connection permissions. Keep the repository private. Publish only the reviewed tree through main after all gates pass. Verify the resulting commit and deployment in Vercel before accepting traffic.
- Expect HTTP 200 and `{"available":true}` at [/api/health](https://examvision.saimsandhu.me/api/health). This verifies required secret presence, Blob options and schema dependencies. It cannot prove provider permission or upload success. Confirm anonymous access to an existing private file is denied.
- Use approved synthetic accounts for login, paper and solution upload, rubric approval, scan correction, refresh, cross-teacher denial, answer mapping, grading, review and PDF/Excel export. Confirm private retrieval and no public URL. Use mocked NVIDIA locally. Obtain clearance for any live provider exercise or production test writes. Do not repeatedly retry free-tier limits.
- On a failed cutover, stop writes and restore the previous verified Vercel deployment only if compatible with rotated credentials and the upgraded schema. Otherwise keep traffic paused. Retain additive tables and new grades. Do not automatically reverse migrations, reintroduce compromised secrets or restore over production. Require separate approval for point-in-time recovery and reconciliation of later writes.
