# Phase 5A — Intelligent Camera Scanning

## Summary

Expanded the existing scanner for one-student, multi-page answer-sheet capture. It supports a rear-camera preference, choosing available cameras, torch when exposed by the browser, live low-resolution quality guidance, automatic or manual capture, page review and editing, upload progress/retry, and a manual upload fallback. Captured pages remain in the current browser tab's session and are restored only for the same signed-in owner.

The scan endpoint continues to use the existing NVIDIA OCR and optional FastAPI perspective correction paths. It does not change the grading engine or introduce a Gemini/ML fallback.

## Architecture and files

- `src/components/LiveScannerView.tsx`: camera lifecycle, camera selection, torch, page capture, scan status, choose-exam/student locking while pages exist, upload progress and retry, private page thumbnails, sequence confirmation, replacement/deletion/reordering/rotation preview, and session recovery.
- `src/lib/scannerCore.mjs` and `src/lib/scannerCore.d.mts`: pure preview analysis, stable-capture gate, camera error messages, page sequence operations, and XHR upload progress transport.
- `src/app/api/scan/route.ts`: authenticates and limits scans, applies request idempotency, validates image bytes, computes server-side quality, stores source and corrected camera/image uploads separately, and retains the existing OCR/warp integrations.
- `src/lib/uploads.ts`: bounded Sharp-based server quality analysis on a 160×120 grayscale preview.
- `src/lib/blobStorage.ts`: validates ownership of both source and corrected private image references when grading starts.
- `src/types/exam.ts`: page rotation metadata for the scanner preview.
- `src/db/schema.ts`, `drizzle/0006_scan_request_idempotency.sql`, `src/db/index.ts`: owner-scoped scan response cache and local migration setup.
- `tests/scannerCore.test.mjs`, `tests/scannerApi.test.cts`, `package.json`: pure scanner behavior and PGlite/API idempotency coverage; added `npm run test:scanner`.

## Capture behavior

The preview is resized to 160×120 and sampled about every 110 ms. It calculates average luminance, the share of pixels that look like a light page, Laplacian edge sharpness, and average frame-to-frame luminance difference. The UI displays position, lighting, blur, and stability guidance. Automatic capture requires the page to pass those checks and remain stable for one second. After a capture, it requires a visibly different, stable preview for three samples before starting the next capture window. Manual capture remains available if automatic capture cannot proceed.

The captured image is separately scaled to a maximum 1,920 pixels on its longest side. The server revalidates format, dimensions, bytes and image decoding, then computes quality again; client-supplied sharpness is not trusted. Poor quality is retained with a review flag rather than rejected as a security decision.

The page-change detector is a lightweight visual difference heuristic, not document recognition. Three stable changed frames reduce accidental recapture during a brief hand movement. It cannot reliably distinguish two visually identical pages or every lighting/background change.

## Page management and uploads

Page IDs remain stable while pages are reordered, rotated in preview, or replaced. Page numbers are resequenced after reorder/delete. Teachers can add image/PDF pages, capture manually, retry failed file uploads, replace a page with one image, delete a page, reorder pages, rotate the preview, and explicitly confirm that the sequence is complete before grading. Exam and student identity inputs are locked once pages have been captured, preventing accidental mixing; clearing pages starts a fresh sequence.

XHR reports per-file byte progress. Each upload receives a random idempotency key; retries reuse that key. The server reserves it per owner, returns the same completed page response on replay, rejects simultaneous in-progress duplicates, and avoids repeat quota charges/blob creation. Cached responses retain opaque page references and operational metadata for seven days; OCR answer text is deliberately omitted from the retry cache. If the original response was lost, a replay restores the page but the teacher may need to re-enter answers. A server interruption while a request remains reserved fails closed with an in-progress response rather than risking an automatic duplicate. The cache cleanup runs during later keyed requests.

Camera frames and individual images retain the uploaded source in private storage and store a distinct corrected image when FastAPI returns one. Both references are owner/purpose checked before grading. PDF scanning currently stores the processed page images returned by the existing FastAPI endpoint; it does not separately retain the uploaded source PDF as a scan-page image.

The browser session stores only page references and current student/exam metadata, not page bytes. It is scoped to the signed-in owner and tab session. Clearing the page list or finishing grading removes the saved page draft. Deleted/replaced private blobs are not automatically removed, so an operator may need a reviewed orphan-file cleanup process.

## Security and privacy

- Scan requests still require the signed-in session, same-origin checks, SCAN/UPLOAD rate limits and page quota.
- Uploaded image/PDF byte validation remains server-side. Quality values supplied by the browser do not affect server validation.
- Blob references remain private `/api/files/{id}` identifiers; retrieval checks owner and purpose. Idempotency results are owner-scoped.
- The retry cache does not retain OCR answer text or student identifiers.
- No student code is executed, no keys are sent to the browser, and no payment or production database work was performed.

## Verification results

Tests used synthetic images, mocked camera/media objects, mocked FastAPI, mocked private Blob storage and disposable PGlite. No physical camera or live NVIDIA service was used.

| Command | Result |
|---|---|
| `npm run test:scanner` | Passed: 5 scanner-core tests and 2 scanner API/PGlite tests |
| `npm run test:grader` | Passed: 40 tests |
| `npm run test:security` | Passed: 20 tests |
| `npm run test:integration` | Passed: 13 tests |
| `npm run test:documents` | Passed: 12 tests |
| `npm run test:approval` | Passed: 5 tests |
| `npx tsc --noEmit` | Passed after build-generated types were available |
| `npm run build` | Passed; optimized Next.js production build completed |
| `npm audit --json` | Passed; 0 vulnerabilities across 321 dependency entries |

The synthetic tests cover permission denial/unavailable camera messaging, preview brightness/sharpness/page presence, stability and page-change gating, page rotation/reorder/replace/delete logic, upload progress and retry error paths, private stored pages, idempotent retries and simultaneous same-key requests. Existing security tests cover private-file ownership and cross-teacher rejection. Browser-driven tests and physical-device behavior were not available in this repository/environment.

## Compatibility and remaining limitations

- Camera APIs require a secure browser context and user permission. Device enumeration and torch support differ by browser; torch is shown only when the active track reports support. Upload fallback remains available.
- Rotation is a review preview transform; the underlying stored image is unchanged. It does not rerun OCR or rotate the image sent to later review. Teachers can correct extracted answers in the existing answer fields.
- No manual crop editor or explicit quadrilateral page-boundary detector was added. Existing FastAPI correction remains best-effort; the original camera/image file is preserved when a corrected variant is returned.
- No browser automation package was present, and no physical iOS/Android/webcam verification was run. Recheck camera permission, device switching, torch, focus, lighting, and page-turn behavior on target devices.
- A request left reserved by a server interruption is intentionally not auto-reclaimed because it may already have stored private pages. Inspect the scanner/page records before starting a fresh upload key. Expired completed/pending keys are removed after seven days when subsequent keyed scans arrive.
- Existing FastAPI/Render integration and fallback behavior remain. Render was not removed or modified.

## Recommended Phase 5B

1. Add browser-driven tests with mocked `getUserMedia`, media tracks, camera switching and scanner navigation.
2. Verify physical mobile rear cameras, desktop webcams, torch, page-turn detection, and upload interruption recovery.
3. Add a private corrected-image pipeline for persisted rotation and OCR reruns, plus a cautious manual crop editor that preserves the source image.
4. Add an operator-reviewed retention/cleanup process for abandoned scan blobs and interrupted idempotency reservations.
5. Improve page-boundary and duplicate-page checks using tested document geometry, with manual review whenever detection is uncertain.
