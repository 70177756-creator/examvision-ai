# Persisted examination imports

## Reproduction and cause

In the preceding release (`0e5f17e`), creating a draft posted only the details. The filename displayed on the next step came from a browser File. Refreshing lost the unsaved selection. The paper upload then returned 400 with a generic rejection before any private storage operation. Reloading the new diagnostic draft confirmed that the server had no saved pages.

The one-page ReportLab paper (69,893 bytes) had an associated C2PA provenance manifest. The raw attachment check rejected its embedded file marker. The object check also rejected the name tree and the allowed filter list did not recognize single-element filter arrays or the ASCII85Decode followed by FlateDecode stream chain. The same structures occurred in the two-page official solution and one-page synthetic answer sheet. The previous fallback message incorrectly suggested malformed fields or an invalid export.

## Current behavior

- Choose a paper, enter the details and select **Create private draft**. The first file and the details use the same multipart request. Each source is parsed and prepared page by page before storage. One database write attaches all of its page descriptors together. The response supplies the page count. A pending selection is never counted.
- The first upload has a stable request ID. Subsequent files are independent bounded requests with revision checks and per-role content hashes. When several files are selected, earlier saved documents survive a later failure. Unsaved local files require reselection after closing the tab.
- Page 2 displays persisted paper metadata. Use **Replace question paper** or **Remove** before review. Page 3 independently saves the solution. The tab remembers only the draft ID and step for the signed-in user. A new tab can resume from the draft list. Prior empty drafts can attach their paper on Page 2. Their original unsaved bytes are unrecoverable.
- PDF.js prepares text or renders the required image before a page can count as saved. OCR and question extraction remain separate, explicit actions. A provider error leaves saved documents and successful page results in place. Teachers can retry failed pages or continue manually.
- Private read access is checked against the owner. Replacement and removal detach only the specified file in that draft. Cleanup checks for other references before deletion. A storage cleanup error leaves retryable metadata and the detached file is no longer retrievable from the draft. The database and Blob service cannot participate in one distributed transaction. A process crash between Blob upload and database commit can leave an unreferenced private object.
- The PDF checks only allow one structurally identified associated C2PA manifest. They do not authenticate its signature. General attachments, script actions and unsupported filters remain blocked. Server errors contain a stable code and a safe message. Diagnostics omit filenames, source text and credentials.
- The existing draft JSON format gained optional metadata. No migration, new credentials or other resources are needed. Existing records are readable without inventing missing sizes or original filenames.

## Verification commands

Use Node 22 and Chrome. Set `EXAMVISION_TEST_CHROME` to the browser executable. For the additional local sample checks, set `EXAMVISION_SAMPLE_DIR` to a folder containing the three synthetic ExamVision PDFs. They are excluded from the repository. The default tests generate their own fixtures.

```sh
npm ci
npx tsc --noEmit
npm run lint
npm run test:documents
npm run test:approval
npm run build
node scripts/check-release-traces.mjs
npm run test:import
npm audit
git diff --check
```

The browser test uses local, isolated request handlers and mocked providers. The deployed-assets mode checks the published UI against those same isolated handlers. A signed-in production smoke check uses the actual production routes separately.

## Summary-only solution pages

A signed-in production check verified storage, private readback and reload, then exposed an extraction edge case. A printed total on its own final page can yield no answer items. A strict item-only response cannot represent that page. The application now checks for exactly two lines on a text-only final page of a multi-page solution. One must be a standalone numeric total. The other must be a page marker that repeats the first page's line apart from the page number. Pages containing additional content, images, changed headers or unexpected layouts stay on the regular extraction path.

This local path preserves the total as a source instruction, flags it for teacher review and records zero provider tokens. It creates no answer or criterion and never updates the approved marks. A saved draft with this specific failure can use **Retry page**. Previously completed pages stay intact.
