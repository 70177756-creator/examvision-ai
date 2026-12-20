import { parentPort, workerData } from "node:worker_threads";
import { join } from "node:path";
import { validatePdf } from "./pdfValidation.mjs";

// No viewer, annotation actions, embedded scripts, links or external resources.
async function processPdf() {
  const { bytes, page, pages, decoded, side } = workerData;
  const count = await validatePdf(Buffer.from(bytes), pages, decoded, side);

  const { getDocument, OPS, AnnotationMode } =
    await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { createCanvas } = await import("@napi-rs/canvas");
  const pdf = await getDocument({
    data: bytes,
    verbosity: 0,
    stopAtErrors: true,
    enableXfa: false,
    useWasm: false,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    maxImageSize: Math.floor(decoded / 4),
    canvasMaxAreaInBytes: decoded,
    standardFontDataUrl:
      join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts") + "/",
  }).promise;
  if (pdf.numPages !== count) throw Error("invalid");
  try {
    if (page) return await processPage(page);
    // Prepare every page before the original or any page metadata can be saved.
    for (let i = 1; i <= count; i++) await processPage(i);
    return { count };
  } finally {
    await pdf.destroy?.();
  }
  async function pageText(p) {
    return (await p.getTextContent()).items
      .map((i) => i.str + (i.hasEOL ? "\n" : " "))
      .join("")
      .trim();
  }

  // A page break can leave only a running header/footer and the printed
  // total. Require the same pagination line on page one and no other text.
  async function printedTotal(index, text) {
    if (index !== count || index < 2 || text.length > 180) return;
    const lines = text
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (lines.length !== 2) return;
    const total = lines.find((s) =>
      /^(?:grand\s+)?total\s*:?\s*\d+(?:\.\d+)?\.?$/i.test(s),
    );
    const marker = lines.find((s) => s !== total);
    const number = marker?.match(/\bpage\s*(\d+)\b/i);
    if (!total || !marker || !number || Number(number[1]) !== index) return;
    const expected = marker.replace(number[0], number[0].replace(/\d+$/, "1"));
    const first = await pageText(await pdf.getPage(1));
    if (first.split("\n").some((s) => s.trim() === expected)) return total;
  }

  async function processPage(index) {
    const p = await pdf.getPage(index);
    const ops = await p.getOperatorList({
      annotationMode: AnnotationMode.DISABLE,
    });
    const visual = new Set(
      Object.entries(OPS)
        .filter(([name]) =>
          /image|constructPath|paintForm|shading|setTextRenderingMode/i.test(
            name,
          ),
        )
        .map(([, value]) => value),
    );
    const text = await pageText(p);
    if (
      !workerData.forceImage &&
      text.length >= 20 &&
      text.length <= 12000 &&
      !/[\u0000-\u0008\ufffd]/.test(text) &&
      /[\p{L}\p{N}]/u.test(text) &&
      !ops.fnArray.some((code) => visual.has(code))
    )
      return { count, text, printedTotal: await printedTotal(index, text) };
    const unit = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({
      scale: Math.min(2, 1800 / Math.max(unit.width, unit.height)),
    });
    const w = Math.ceil(viewport.width),
      h = Math.ceil(viewport.height);
    if (!(w > 0 && h > 0 && w <= side && h <= side && w * h * 4 <= decoded))
      throw Error("limit");
    const canvas = createCanvas(w, h);
    await p.render({
      canvas,
      canvasContext: canvas.getContext("2d"),
      viewport,
      annotationMode: AnnotationMode.DISABLE,
    }).promise;
    return { count, image: canvas.toBuffer("image/jpeg", 88) };
  }
}
try {
  parentPort.postMessage(await processPdf());
} catch (error) {
  const kind = ["pages", "attachment", "limit", "filter"].includes(
    error.message,
  )
    ? error.message
    : "pdf";
  parentPort.postMessage({
    error: ["pages", "limit"].includes(kind) ? 413 : 400,
    kind,
  });
}
