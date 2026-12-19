import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const directory = ".next/server/app";
const manifests = readdirSync(directory, { recursive: true }).filter((name) =>
  name.endsWith(".nft.json"),
);
const pdfRoutes = new Set([
  "api/scan/route.js.nft.json",
  "api/drafts/route.js.nft.json",
]);
assert.ok(manifests.length, "Build the application before checking traces");
for (const manifest of manifests) {
  const key = manifest.replaceAll("\\", "/");
  const paths = JSON.parse(
    readFileSync(join(directory, manifest), "utf8"),
  ).files.map((f) => f.replaceAll("\\", "/"));
  assert.ok(
    !paths.some((f) =>
      /(^|\/)(\.pgdata-neon-local|\.env[^/]*|ml_pipeline|backups|uploads|student-uploads|receipts)(\/|$)/.test(
        f,
      ),
    ),
    "Private or obsolete path in " + key,
  );
  if (pdfRoutes.delete(key)) {
    for (const suffix of [
      "src/lib/referenceWorker.mjs",
      "src/lib/pdfValidation.mjs",
      "pdfjs-dist/legacy/build/pdf.mjs",
    ]) {
      assert.ok(
        paths.some((f) => f.endsWith(suffix)),
        key + " missing " + suffix,
      );
    }
    assert.ok(
      paths.some((f) => f.includes("@napi-rs/canvas") && f.endsWith(".node")),
      key + " missing native canvas",
    );
  }
}
assert.equal(pdfRoutes.size, 0, "PDF route manifests missing");
console.log("Checked", manifests.length, "App Router build manifests");
