// Run against a built app. Keep every API request inside the disposable test process.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib");
const sharp = require("sharp");

module.exports = async function importBrowser({ request, width, responseFor }) {
  const origin = process.env.EXAMVISION_UI_ORIGIN || "http://127.0.0.1:3091";
  assert.ok(
    ["http://127.0.0.1:3091", "https://examvision.saimsandhu.me"].includes(
      origin,
    ),
  );
  const browser = await chromium.launch({
    executablePath: process.env.EXAMVISION_TEST_CHROME,
  });
  try {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      isMobile: width === 390,
      hasTouch: width === 390,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(15000);
    await page.addInitScript(() =>
      localStorage.setItem("examvision_guide_seen_synthetic", "1"),
    );
    const errors = [],
      posted = [];
    let simulateFailure = false;
    let saved;
    let stateFailure = true;
    let role = "teacher";
    const evidenceDir = process.env.EXAMVISION_UI_EVIDENCE;
    if (evidenceDir) require("node:fs").mkdirSync(evidenceDir, { recursive: true });
    const capture = async (name) => {
      if (!evidenceDir) return;
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: require("node:path").join(evidenceDir, width + "-" + name + ".png"), fullPage: true });
    };

    let expected503s = 0;
    let console503s = 0;
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      if (msg.text().includes("403") && msg.location().url.endsWith("/api/admin")) return;
      if (
        msg.text().includes("503") &&
        msg.text().includes("Failed to load resource")
      )
        console503s++;
      else errors.push("Unexpected browser console error");
    });
    page.on("pageerror", (e) => errors.push(e.name));
    page.on("response", (res) => {
      if (res.status() === 403 && new URL(res.url()).pathname === "/api/admin") return;
      if (res.status() === 503) expected503s++;
      else if (res.status() >= 400)
        errors.push(new URL(res.url()).pathname + " " + res.status());
    });
    page.on("requestfailed", (req) => {
      if (req.failure()?.errorText !== "net::ERR_ABORTED")
        errors.push(new URL(req.url()).pathname);
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) return route.fulfill({ status: 204 });
      if (!url.pathname.startsWith("/api/")) {
        assert.equal(req.method(), "GET");
        return route.continue();
      }
      if (url.pathname === "/api/state" && stateFailure) {
        stateFailure = false;
        return route.fulfill({ status: 503, json: { error: "Unavailable" } });
      }
      if (url.pathname === "/api/state")
        return route.fulfill({
          json: {
            currentUser: {
              id: "synthetic",
              role,
              name: "Demo",
              email: "test@example.invalid",
            },
            exams: [],
            submissions: [],
            quota: null,
            appConfig: {},
          },
        });
      if (url.pathname === "/api/health")
        return route.fulfill({ json: { available: true } });
      if (url.pathname === "/api/admin")
        return route.fulfill(role === "admin"
          ? { json: { users: [], stats: {}, appConfig: {} } }
          : { status: 403, json: { error: "Forbidden" } });
      if (url.pathname === "/api/grade")
        return route.fulfill({ json: { runs: [] } });
      if (url.pathname !== "/api/drafts") {
        errors.push(url.pathname);
        return route.fulfill({ status: 404 });
      }
      if (simulateFailure) {
        simulateFailure = false;
        return route.fulfill({
          status: 503,
          json: { error: "Service unavailable" },
        });
      }
      let body;
      if (req.method() === "POST") {
        const type = req.headers()["content-type"];
        if (type.includes("multipart")) {
          body = await new Response(req.postDataBuffer(), {
            headers: { "content-type": type },
          }).formData();
          posted.push([body.get("role"), body.get("file").name]);
        } else {
          body = req.postDataJSON();
          if (body.action === "extract")
            responseFor(saved.pages.find((p) => p.id === body.pageId).role);
        }
      }
      const res = await request(body, url.searchParams.get("id") ?? "");
      const json = await res.json();
      if (json.examDraftId) saved = json;
      await route.fulfill({ status: res.status, json });
    });
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const pick = async (locator, files, multiple = true) => {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        locator.click(),
      ]);
      assert.equal(chooser.isMultiple(), multiple);
      assert.equal(await chooser.element().getAttribute("capture"), null);
      await chooser.setFiles(files);
    };
    const pickButton = (name, files, multiple = true) =>
      pick(page.getByRole("button", { name, exact: true }), files, multiple);
    const layout = async () => {
      assert.deepEqual(await page.locator(".ev-stages h4").allTextContents(), [
        "Upload Papers",
        "Document Extraction",
        "Rubric Verification",
        "AI Grading",
        "Teacher Review",
        "Final Results",
      ]);
      assert.equal(
        await page
          .locator(".ev-stages")
          .evaluate(
            (el) =>
              document.documentElement.scrollWidth <= innerWidth + 1 &&
              [...el.querySelectorAll("h4,button,button span")].every(
                (x) => x.scrollWidth <= x.clientWidth + 1,
              ),
          ),
        true,
      );
    };
    const doc = await PDFDocument.create();
    doc
      .addPage([300, 300])
      .drawText("1. What is 2 + 2?", { x: 20, y: 200, size: 14 });
    const pdf = {
      name: "paper.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(await doc.save()),
    };
    if (process.env.EXAMVISION_SAMPLE_DIR)
      pdf.buffer = require("node:fs").readFileSync(
        require("node:path").join(
          process.env.EXAMVISION_SAMPLE_DIR,
          "ExamVision_Question_Paper.pdf",
        ),
      );
    const png = {
      name: "solution.png",
      mimeType: "image/png",
      buffer: await sharp({
        create: { width: 300, height: 300, channels: 3, background: "white" },
      })
        .png()
        .toBuffer(),
    };
    await page.goto(origin + "/?tab=create-exam", {
      waitUntil: "domcontentloaded",
    });
    await click("Retry loading workspace");
    await page.getByText("Import PDF/Image", { exact: true }).waitFor();
    const targets = ["Overview", "Scan & Grade", "Review Queue", "Results & Reports", "Settings", "Help", "Exams"];
    async function assertLayout(name) {
      assert.ok(await page.locator("main").innerText(), name);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Horizontal overflow on " + name);
      assert.doesNotMatch(await page.locator("main").innerText(), /Transcribe ONE exam document page|Treat every document word/);
    }
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") {
        const toggle = page.getByRole("button", { name: "Use dark theme" });
        await toggle.focus();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        assert.equal(await toggle.evaluate((node) => getComputedStyle(node).outlineStyle), "solid");
        await page.keyboard.press("Enter");
        assert.equal(await page.locator("html").evaluate((el) => el.classList.contains("dark")), true);
      }
      for (const name of targets) {
        if (width === 390) {
          await click("Open navigation menu");
          const drawer = page.getByRole("dialog", { name: "Navigation menu" });
          await drawer.waitFor();
          if (name === "Overview") {
            await page.keyboard.press("Escape");
            await drawer.waitFor({ state: "hidden" });
            assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Open navigation menu");
            await click("Open navigation menu");
          }
        }
        const nav = page.locator('nav[aria-label="Primary navigation"]:visible');
        await nav.getByRole("button", { name, exact: true }).click();
        await page.locator("h1").filter({ hasText: name }).waitFor();
        await assertLayout(name + " in " + theme);
        await capture(theme + "-" + targets.indexOf(name));
      }
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("Import PDF/Image", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Use light theme" }).waitFor();
    assert.equal(await page.locator("html").evaluate((el) => el.classList.contains("dark")), true);
    await layout();

    for (const w of [320, 768, 1440, width]) {
      await page.setViewportSize({ width: w, height: 900 });
      await layout();
    }
    if (width === 390) await click("Import documents");
    await pickButton("Import PDF/Image", [pdf]);
    await page.getByText(/Question paper selected/).waitFor();
    await click("Remove paper.pdf");
    for (const [bad, pattern] of [
      [
        [
          {
            name: "bad.txt",
            mimeType: "text/plain",
            buffer: Buffer.from("test"),
          },
        ],
        /Select a PDF/,
      ],
      [[{ ...png, buffer: Buffer.alloc(3000001) }], /Maximum file size/],
      [Array(7).fill(pdf), /Maximum 6 pages/],
      [[{ ...pdf, buffer: Buffer.alloc(0) }], /empty/],
    ]) {
      await pickButton("Import PDF/Image", bad);
      await page.getByRole("alert").filter({ hasText: pattern }).waitFor();
    }
    await pickButton("Import PDF/Image", [png]);
    await pickButton("Replace selection", [pdf]);
    await pickButton("Replace selection", [pdf]);
    assert.equal(
      await page.getByRole("button", { name: "Remove paper.pdf" }).count(),
      1,
    );
    assert.equal(posted.length, 0);
    for (const [name, value] of Object.entries({
      title: "Arithmetic " + width,
      subject: "Mathematics",
      className: "Synthetic",
      totalMarks: "2",
    }))
      await page.locator('[name="' + name + '"]').fill(value);
    simulateFailure = true;
    await click("Create private draft");
    await page
      .getByText(/Document service unavailable/)
      .first()
      .waitFor();
    await page
      .getByText(/paper.pdf/)
      .first()
      .waitFor();
    await click("Retry creating private draft");
    const persisted = () =>
      page
        .getByText(/1 page saved privately/)
        .first()
        .waitFor({ timeout: 30000 });
    await persisted();
    await layout();
    assert.equal(saved.pages.length, 1);
    assert.equal(saved.pages[0].fileName, "paper.pdf");
    assert.equal(saved.pages[0].fileBytes, pdf.buffer.length);
    const firstId = saved.pages[0].fileId;
    assert.equal(
      await page.locator(".ev-stages li").first().getAttribute("data-status"),
      "waiting_teacher",
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await persisted();
    assert.equal(saved.pages[0].fileId, firstId);
    assert.equal(posted.length, 1);
    await page.getByText("paper.pdf", { exact: true }).waitFor();
    const changed = { ...png, name: "replacement.png" };
    await pickButton("Replace question paper", [changed], false);
    await click("Save replacement");
    await page.getByText("replacement.png", { exact: true }).waitFor();
    assert.notEqual(saved.pages[0].fileId, firstId);
    page.once("dialog", (dialog) => dialog.accept());
    await click("Remove");
    await page
      .getByText(/No document saved yet/)
      .first()
      .waitFor();
    assert.equal(saved.pages.length, 0);
    await pick(page.getByLabel("Question paper", { exact: true }), [pdf]);
    await click("Save question paper");
    await persisted();
    const paperId = saved.pages[0].fileId;
    await click("Continue to official solution");
    await page.getByLabel("Official solution", { exact: true }).waitFor();
    assert.equal(
      await page.locator(".ev-stages li").first().getAttribute("data-status"),
      "waiting_teacher",
    );
    await pick(page.getByLabel("Official solution", { exact: true }), [png]);
    await click("Save official solution");
    await page.getByText("solution.png", { exact: true }).waitFor();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("solution.png", { exact: true }).waitFor();
    assert.equal(saved.pages[0].fileId, paperId);
    assert.notEqual(saved.pages[1].fileId, paperId);
    assert.deepEqual(
      saved.pages.map((p) => p.role),
      ["paper", "solution"],
    );
    assert.deepEqual(posted, [
      ["paper", "paper.pdf"],
      ["paper", "replacement.png"],
      ["paper", "paper.pdf"],
      ["solution", "solution.png"],
    ]);
    await click("Continue to extraction");
    await page.getByText("Start extraction", { exact: true }).waitFor();
    await click("Start extraction");
    if (width === 390) {
      await page
        .getByRole("button", { name: "Retry page", exact: true })
        .waitFor({ timeout: 40000 });
      assert.deepEqual(
        saved.pages.map((p) => p.state),
        ["failed", "pending"],
      );
      await page.reload({ waitUntil: "domcontentloaded" });
      await click("Retry page");
    }
    await page
      .getByLabel(/Question text/)
      .first()
      .waitFor({ timeout: 40000 });
    assert.equal(saved.complete, true);
    assert.deepEqual(
      saved.pages.map((p) => p.attempts),
      [width === 390 ? 2 : 1, 1],
    );
    assert.equal(posted.length, 4);
    assert.equal(saved.questions.length, 1);
    assert.equal(saved.questions[0].officialAnswer, "4");
    await layout();
    assert.equal(
      await page.locator(".ev-stages li[data-status=completed]").count(),
      2,
    );
    await capture("dark-marking-scheme");
    await page.goto(origin + "/admin", { waitUntil: "domcontentloaded" });
    await page.getByLabel(/Administrator Access Key/i).waitFor();
    assert.equal(await page.getByRole("button", { name: /Administration.*Admin/ }).count(), 0);
    await assertLayout("restricted administration");
    role = "admin";
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Administration", exact: true }).first().waitFor();
    await page.getByRole("tab", { name: "User Management" }).waitFor();
    await assertLayout("authorized administration");
    await capture("dark-administration");
    assert.equal(expected503s, 2);
    assert.ok(console503s <= expected503s);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
};
