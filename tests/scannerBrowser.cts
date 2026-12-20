// Playwright intercepts the entire test origin and passes same-origin requests to the real handlers.
module.exports = async function scannerBrowser(image, questionId, examId) {
  const assert = require("node:assert/strict");
  const { NextRequest } = require("next/server");
  const base = "https://example.test";
  const bundle = require("esbuild").buildSync({
    stdin: {
      contents: `
      import {createRoot} from "react-dom/client";
      import {ExamVisionProvider,useExamVision} from "./src/context/ExamVisionContext";
      import {LiveScannerView} from "./src/components/LiveScannerView";
      import {ReviewQueueView} from "./src/components/ReviewQueueView";
      function App(){
        const {activeSection,toastMessage}=useExamVision();
        return <><p>{toastMessage}</p>{activeSection==="grading-review"?<ReviewQueueView/>:<LiveScannerView/>}</>;
      }
      createRoot(document.querySelector("main")).render(<ExamVisionProvider><App/></ExamVisionProvider>);
    `,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    platform: "browser",
  }).outputFiles[0].text;
  const browser = await require("playwright-core").chromium.launch({
    executablePath: process.env.EXAMVISION_TEST_CHROME,
    headless: true,
  });
  try {
    const tab = await browser.newPage({ viewport: { width: 390, height: 844 } });
    tab.setDefaultTimeout(8500);
    const errors = [];
    tab.on("pageerror", (e) => errors.push(e.message));
    tab.on("dialog", (d) => d.accept());
    await tab.route("**/*", async (route) => {
      const req = route.request(),
        u = new URL(req.url()),
        path = u.pathname;
      if (u.origin !== base) return route.abort();
      if (path === "/")
        return route.fulfill({
          contentType: "text/html",
          body: '<main></main><script src="/app.js"></script>',
        });
      if (path === "/app.js")
        return route.fulfill({ contentType: "application/javascript", body: bundle });
      const routes = {
        "/api/state": require("../src/app/api/state/route"),
        "/api/scan": require("../src/app/api/scan/route"),
        "/api/grade": require("../src/app/api/grade/route"),
        answers: require("../src/app/api/scan/pages/[pageId]/answers/route"),
        ocr: require("../src/app/api/scan/pages/[pageId]/ocr/route"),
        process: require("../src/app/api/scan/pages/[pageId]/process/route"),
      };
      const handler = path.startsWith("/api/files/")
        ? require("../src/app/api/files/[id]/route").GET
        : (routes[path] || routes[path.split("/").pop()])?.[req.method()];
      if (!handler) return route.abort();
      const res = await handler(
        new NextRequest(req.url(), {
          method: req.method(),
          headers: req.headers(),
          body: req.postDataBuffer() ?? undefined,
        }),
        { params: Promise.resolve({ pageId: path.split("/").at(-2), id: path.split("/").pop() }) },
      );
      if (!res.ok) errors.push(path + " " + res.status);
      await route.fulfill({
        status: res.status,
        body: Buffer.from(await res.arrayBuffer()),
        contentType: res.headers.get("content-type"),
      });
    });
    const click = (name) => tab.getByRole("button", { name, exact: true }).click();
    try {
      await tab.goto(base + "/?tab=live-scanner");
      await tab.locator("select").first().selectOption(examId);
      await tab.getByPlaceholder("e.g. Ali Hassan").fill("Browser Candidate");
      await tab.getByPlaceholder("e.g. R-1042").fill("B-001");
      await tab
        .locator("#scanner-file-input")
        .setInputFiles({ name: "test.png", mimeType: "image/png", buffer: image });
      await click("Crop / rotate / enhance");
      await click("Rotate clockwise");
      await click("Save corrected image");
      await click("Retry extraction");
      await tab.getByLabel("Assign approved question").selectOption(questionId);
      await tab.getByLabel("Edit OCR transcription").fill("B");
      await click("Confirm transcription");
      await tab.getByRole("checkbox", { name: /Q2/ }).check();
      await click("Save mappings");
      await tab.getByText("Answer mappings saved securely.").waitFor();
      await tab.reload();
      await tab.getByLabel("Edit OCR transcription").waitFor();
      assert.equal(await tab.getByLabel("Edit OCR transcription").inputValue(), "B");
      await tab.getByLabel(/I confirm this page sequence/).check();
      await click("Grade Paper");
      await tab.getByText("Official answer", { exact: true }).waitFor();
      await tab.setViewportSize({ width: 1280, height: 900 });
      await tab.getByRole("spinbutton").fill("1");
      await click("Save Marks");
      await tab.getByText(/Saved 1\/2 marks/).waitFor();
      await click("Approve Paper");
      await tab.getByText(/Approved marksheet for Browser Candidate/).waitFor();
      assert.deepEqual(errors, []);
    } catch (e) {
      console.log(errors, (await tab.locator("main").innerText()).slice(0, 450));
      throw e;
    }
  } finally {
    await browser.close();
  }
};
