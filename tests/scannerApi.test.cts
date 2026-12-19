const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");
const { sql } = require("drizzle-orm");
for (const key of Object.keys(process.env))
  if (/EXAMVISION_ENV|STORE_ID|DATABASE_URL|POSTGRES_URL|VERCEL|READ_WRITE_TOKEN|API_KEY|^RATE_|^UPLOAD_|^NVIDIA_/.test(key))
    delete process.env[key];
Object.assign(process.env, {
  NODE_ENV: "test",
  AUTH_SECRET: crypto.randomUUID(),
  PII_MASK_SALT: crypto.randomUUID(),
  EXAMVISION_PRIVATE_READ_WRITE_TOKEN: "fake",
  RATE_SCAN: "100",
  RATE_UPLOAD: "100",
});
let token,
  db,
  fastApiCalls = 0;
require("next/headers").cookies = async () => ({ get: () => (token ? { value: token } : undefined) });
const { getDbConnection } = require("../src/db");
const { signSessionToken } = require("../src/lib/auth");
const { POST } = require("../src/app/api/scan/route");
const sharp = require("sharp");
const realFetch = global.fetch;
global.fetch = async (url) => {
  if (String(url).includes("/scan-page")) {
    fastApiCalls++;
    return new Response("offline", { status: 503 });
  }
  throw Error("Unexpected network request");
};
before(async () => {
  ({ db } = await getDbConnection());
  await db.execute(
    sql`insert into users(id,name,email,password_hash) values ('scanner-teacher','Synthetic','scanner@example.test','disabled')`,
  );
  token = await signSessionToken({
    id: "scanner-teacher",
    name: "Synthetic",
    email: "scanner@example.test",
    role: "teacher",
    department: "",
  });
});
after(async () => {
  global.fetch = realFetch;
  await db?.$client.close();
});
async function request(key) {
  const bytes = await sharp({ create: { width: 128, height: 128, channels: 3, background: "white" } })
    .png()
    .toBuffer();
  return POST(
    new NextRequest("https://example.test/api/scan", {
      method: "POST",
      headers: {
        origin: "https://example.test",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        "idempotency-key": key,
      },
      body: JSON.stringify({
        imageBase64: `data:image/png;base64,${bytes.toString("base64")}`,
        source: "camera-manual",
        pageNumber: 1,
      }),
    }),
  );
}
test("scan retries return the same private page without duplicate quota charge or blob record", async () => {
  const key = crypto.randomUUID();
  const first = await request(key);
  assert.equal(first.status, 200);
  const a = await first.json();
  assert.equal(a.pages[0].ocrStatus, "not_run");
  const before = (await db.execute(sql`select daily_pages_used from users where id='scanner-teacher'`))
    .rows[0].daily_pages_used;
  const retry = await request(key);
  assert.equal(retry.status, 200);
  const b = await retry.json();
  assert.equal(b.pages[0].id, a.pages[0].id);
  assert.equal(b.pages[0].previewDataUrl, a.pages[0].previewDataUrl);
  assert.equal("ocr" in b, false, "retry cache must not retain extracted student answer text");
  assert.equal(
    (
      await db.execute(
        sql`select count(*)::int n from private_documents where owner_id='scanner-teacher'`,
      )
    ).rows[0].n,
    1,
  );
  assert.equal(
    (await db.execute(sql`select daily_pages_used from users where id='scanner-teacher'`)).rows[0]
      .daily_pages_used,
    before,
  );
  assert.equal(fastApiCalls, 0);
});
test("same-key competing scan requests allow only one page creation", async () => {
  const key = crypto.randomUUID();
  const pair = await Promise.all([request(key), request(key)]);
  assert.ok(pair.some((response) => response.status === 200));
  assert.ok(pair.every((response) => [200, 409].includes(response.status)));
  const retry = await request(key);
  assert.equal(retry.status, 200);
  assert.equal((await db.execute(sql`select count(*)::int n from scan_request_results`)).rows[0].n, 2);
});

test("student PDF renders each page privately before explicit OCR", async () => {
  const pdf = await require("pdf-lib").PDFDocument.create();
  for (const n of [1, 2])
    pdf
      .addPage([320, 420])
      .drawText("Synthetic long text answer on page " + n, { x: 20, y: 80, size: 12 });
  const form = new FormData();
  form.append("file", new File([await pdf.save()], "answers.pdf", { type: "application/pdf" }));
  const response = await POST(
    new NextRequest("https://example.test/api/scan", {
      method: "POST",
      headers: { origin: "https://example.test", "sec-fetch-site": "same-origin" },
      body: form,
    }),
  );
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.deepEqual(
    data.pages.map((p) => p.pageNumber),
    [1, 2],
  );
  assert.equal(new Set(data.pages.map((p) => p.originalDataUrl)).size, 2);
  assert.ok(
    data.pages.every((p) => p.ocrStatus === "not_run" && p.originalDataUrl.startsWith("/api/files/")),
  );
  assert.equal(fastApiCalls, 0);
});
