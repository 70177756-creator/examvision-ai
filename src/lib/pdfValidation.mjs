import { inflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream, PDFDict, PDFArray } from "pdf-lib";
export async function validatePdf(bytes, pages, decoded, side) {
  function dimensions(w, h) {
    if (!(w > 0 && h > 0 && w <= side && h <= side && w * h * 4 <= decoded))
      throw new Error("limit");
  }
  const raw = bytes.toString("latin1");
  if (
    !raw.startsWith("%PDF-") ||
    !/%%EOF\s*$/.test(raw) ||
    /\/(?:JavaScript|JS|Launch|EmbeddedFile|OpenAction|Encrypt|XFA|UserUnit)\b/.test(
      raw,
    )
  )
    throw new Error("invalid");
  // Bound compressed object streams before the parser can inflate them.
  let budget = decoded;
  for (const match of raw.matchAll(/\bstream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < start || budget <= 0) throw new Error("invalid");
    const stream = bytes.subarray(start, end);
    if (stream[0] === 120)
      budget -= inflateSync(stream, { maxOutputLength: budget }).length;
  }
  const pdf = await PDFDocument.load(bytes, {
    throwOnInvalidObject: true,
    updateMetadata: false,
  });
  const count = pdf.getPageCount();
  if (!count || count > pages) throw new Error("limit");
  for (const page of pdf.getPages())
    dimensions(
      Math.ceil((page.getWidth() * 150) / 72),
      Math.ceil((page.getHeight() * 150) / 72),
    );
  // Object streams and escaped PDF names can hide actions from the raw preflight.
  function checkObject(obj, depth = 0) {
    if (depth > 60) throw new Error("limit");
    if (obj instanceof PDFRawStream) checkObject(obj.dict, depth + 1);
    if (obj instanceof PDFDict) {
      for (const [key, value] of obj.entries()) {
        if (
          /^(JavaScript|JS|Launch|EmbeddedFile|EmbeddedFiles|OpenAction|Encrypt|XFA|UserUnit|AA)$/.test(
            key.decodeText(),
          )
        )
          throw new Error("invalid");
        checkObject(value, depth + 1);
      }
    }
    if (obj instanceof PDFArray)
      for (const value of obj.asArray()) checkObject(value, depth + 1);
    if (
      obj instanceof PDFName &&
      /^(JavaScript|Launch|EmbeddedFile)$/.test(obj.decodeText())
    )
      throw new Error("invalid");
  }
  let pixels = 0;
  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    checkObject(obj);
    if (!(obj instanceof PDFRawStream)) continue;
    const filter = obj.dict.get(PDFName.of("Filter"))?.toString();
    if (filter && !["/FlateDecode", "/DCTDecode"].includes(filter))
      throw new Error("invalid");
    if (obj.dict.get(PDFName.of("Subtype"))?.toString() === "/Image") {
      const w = Number(obj.dict.get(PDFName.of("Width")));
      const h = Number(obj.dict.get(PDFName.of("Height")));
      dimensions(w, h);
      pixels += w * h;
      if (pixels * 4 > decoded) throw new Error("limit");
    }
  }
  return count;
}
