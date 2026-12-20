# Exam import repair

## Reproduction before editing

At production commit `69ca71d`, Chrome loaded the deployed assets for Exams at 1280 × 900. The browser supplied an isolated synthetic teacher state and intercepted all API calls. The first Import PDF/Image click opened details. The second click removed details. Both clicks produced zero chooser events, zero file inputs, zero page exceptions and zero POSTs.

In `ExamManagerView` the pipeline action only set importing. In `ExamDraftView` it advanced to step two, where the file control required a draft that could only be created on the now hidden step one. No click handler opened an input. This was independent of the first-use guide, which must be dismissed before using the workspace. The pipeline also counted a single paper as a complete upload before a solution existed and truncated stage headings and action labels.

## Fix

Both entry points now call a mounted file input synchronously from the user gesture. The inputs accept PDF, JPEG, PNG and WebP, allow multiple files, omit forced camera capture and reset on each selection. Mobile chooser options depend on the device. Selecting a file opens details with the pending selection attached. The teacher can replace it, remove it or submit it after creating the private draft. The question paper and official solution have separate queues. A pending selection has not been uploaded yet.

The draft list supplies configured limits. File content, dimensions, page counts and authorization remain subject to server checks. Each successful upload advances the draft revision and removes that item from the pending queue. A repeated file with the same bytes and role on a newly hashed draft page cannot append duplicate pages. Cross-tab conflicts still require checking the saved draft. A client-side selection cannot survive closing a tab before upload.

Pipeline cards now distinguish selection, persisted documents, extraction failure, approval, grading and finalization. Status reflects saved data and ongoing requests. Labels wrap, the current card is identified for assistive technology and motion follows the system preference. Workspace loading and unfinished-run failures now offer retries. Failed sign-out no longer shows a false success. The review screen blocks approval while regrading or saving approval.

## Reproduce the verification

Use Node 22, install dependencies with `npm ci`, run `npm run build`, set `EXAMVISION_TEST_CHROME` to a Chrome executable, then run `npm run test:import`. Run `npm run test:approval` with the same browser setting for the separate approval and scanner journeys. The explicit `npm run test:import -- --deployed-assets` mode fetches the published application UI. It intercepts API traffic in the browser and uses isolated handlers, synthetic data and mocked providers. It does not upload to the production backend.

Local checks passed with 129 tests across the 12 existing suites, including new progress assertions, and two additional Chrome import journeys. The journeys covered desktop and mobile viewports, navigation, native chooser events, reselecting a file, validation, recovery from simulated workspace and upload outages, private draft persistence, reload, extraction and matching. Pipeline layout was also checked at 320, 768 and 1440 CSS pixels. TypeScript, the production build, all 19 route trace checks and dependency audit passed. Lint reported eight image-element recommendations and zero errors.

This verifies the workflow using synthetic documents and provider responses. It does not measure handwriting or grading accuracy, prove live account or provider availability, or test hardware camera or OS chooser menus on physical phones.
