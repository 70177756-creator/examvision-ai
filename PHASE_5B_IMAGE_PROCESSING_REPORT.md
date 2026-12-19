# Phase 5B — Image Processing and Scanner Reliability

## Summary

Implemented server-side page rotation, bounded quadrilateral perspective correction, optional mild image adjustments, private corrected-image persistence, conservative boundary suggestions, owner-scoped OCR reprocessing and duplicate warnings. Original images remain separate from corrected images. Automated verification used synthetic pages, disposable PGlite, a private Blob mock and mocked NVIDIA responses. No live NVIDIA request was made, respecting the configured free-tier usage limits.

## Architecture and files

- `src/lib/imageProcessing.ts`: Sharp validation/EXIF handling, actual quarter-turn rotation, bounded 24×24 triangle-mesh perspective warp, brightness/contrast/grayscale/mild sharpen, output size enforcement, dHash/SHA-256 fingerprints and conservative high-contrast page-boundary suggestions.
- `src/lib/scanPageStore.ts`, `drizzle/0007_scan_image_processing.sql`, `src/db/schema.ts`, `src/db/index.ts`: additive owner/page metadata for original/corrected document IDs, transformations, quality, duplicate fingerprints, OCR version/history and processing state.
- `src/app/api/scan/route.ts`: stores original and any prior warp independently, sends the corrected variant to initial NVIDIA OCR, and persists page metadata.
- `src/app/api/scan/pages/[pageId]/process/route.ts`: authenticated, rate-limited, owner-checked transform endpoint. Uses the preserved original as input for each edit and request IDs to replay completed work without another private upload.
- `src/app/api/scan/pages/[pageId]/ocr/route.ts`: owner-scoped NVIDIA OCR from the saved corrected private image; compare-and-set prevents concurrent duplicate OCR and failures remain retryable.
- `src/components/LiveScannerView.tsx`, `src/lib/scannerCore.mjs`: image correction controls, original/corrected comparison, duplicate flagging, corrected-page OCR retry, and answer merge that fills blanks without overwriting teacher text.
- `tests/imageProcessing.test.cts`, `tests/scanProcessingApi.test.cts`, `tests/mockVisionOcr.cjs`, `tests/scannerCore.test.mjs`: synthetic pixel, route, storage, authorization, retry and teacher-text tests. New commands: `npm.cmd run test:image`, `npm.cmd run test:scan-processing`.

## Verification

| Command | Result |
|---|---|
| `npm.cmd run test:grader` | Passed, 40 tests |
| `npm.cmd run test:security` | Passed, 20 tests |
| `npm.cmd run test:integration` | Passed, 13 tests |
| `npm.cmd run test:documents` | Passed, 12 tests |
| `npm.cmd run test:approval` | Passed, 5 tests |
| `npm.cmd run test:scanner` | Passed, 8 tests (6 core, 2 API) |
| `npm.cmd run test:image` | Passed, 3 synthetic image tests |
| `npm.cmd run test:scan-processing` | Passed, 4 API tests |
| `npx.cmd tsc --noEmit` | Passed |
| `npm.cmd run build` | Passed; optimized Next.js build completed |
| `npm.cmd audit` | Passed; 0 vulnerabilities |
| `git diff --check` | Passed |

The image tests check pixel orientation/dimensions after rotation, unchanged source bytes, perspective crop dimensions, invalid geometry, decoded image limits, brightness changes, exact fingerprint equality and altered-content fingerprint behavior. API tests cover synthetic owner authorization, cross-teacher rejection, invalid crop/oversized image rejection, private original/corrected references, persisted correction reload, idempotent correction replay without duplicate storage, OCR failure/retry and corrected-reference version persistence. OCR is mocked; no provider quota was consumed.

## Limitations

- Automatic page-boundary detection is intentionally conservative and only suggests a high-contrast quadrilateral. It never crops automatically. Manual corner selection and teacher confirmation remain necessary when confidence is low or the background is light/complex.
- Perspective correction is a bounded triangle-mesh approximation, not a CV model. Inspect handwriting near edges and verify difficult pages manually.
- Enhancement is optional and mild. Original images are retained; repeated edits are recomputed from the original.
- OCR history is stored in page metadata; teacher-entered answer corrections remain in the scanner UI state and are not replaced when OCR is retried.
- Browser automation and physical-device testing were not available. Mobile camera behavior, visual corner selection on target browsers, focus/lighting, and torch behavior still need manual testing.
- Live NVIDIA availability, quota, latency and recognition quality were not tested. Failures are provider errors; the saved page remains available for retry or manual answer entry.
- Existing FastAPI/Render paths remain for ingestion and legacy page handling; they were not removed.

No production database was accessed or modified. No push, deployment, payment change or Phase 5C work was performed.
