import { inflateSync } from "node:zlib";
import {
  PDFDocument,
  decodePDFRawStream,
  PDFName,
  PDFRawStream,
  PDFDict,
  PDFArray,
} from "pdf-lib";
// A PDF provenance manifest is data, never an input to rendering or extraction.
// Accept one associated, unfiltered JUMBF stream only. This checks structure,
// not signature validity. Other attachments and file specifications stay blocked.
function provenance(pdf) {
  const get = (d, key) =>
    d instanceof PDFDict ? d.get(PDFName.of(key)) : undefined;
  const catalog = pdf.catalog;
  const names = get(catalog, "Names");
  const associated = get(catalog, "AF");
  const entries = get(get(names, "EmbeddedFiles"), "Names");
  if (!associated && !entries) return {};
  if (
    !(associated instanceof PDFArray) ||
    associated.size() !== 1 ||
    !(entries instanceof PDFArray) ||
    entries.size() !== 2 ||
    entries.get(1) !== associated.get(0)
  )
    throw Error("attachment");
  const spec = pdf.context.lookup(associated.get(0));
  const file = pdf.context.lookup(get(get(spec, "EF"), "F"));
  if (
    !(file instanceof PDFRawStream) ||
    String(get(spec, "Type")) !== "/Filespec" ||
    String(get(spec, "AFRelationship")) !== "/C2PA_Manifest" ||
    get(spec, "EF").keys().length !== 1 ||
    String(get(file.dict, "Type")) !== "/EmbeddedFile" ||
    get(file.dict, "Subtype")?.decodeText?.() !== "application/c2pa" ||
    get(file.dict, "Filter")
  )
    throw Error("attachment");
  const bytes = Buffer.from(file.contents);
  if (
    bytes.length < 32 ||
    bytes.readUInt32BE(0) !== bytes.length ||
    bytes.toString("latin1", 4, 8) !== "jumb" ||
    bytes.toString("latin1", 12, 20) !== "jumdc2pa"
  )
    throw Error("attachment");
  return { names, spec, stream: file.dict };
}

export async function validatePdf(bytes, pages, decoded, side) {
  function dimensions(w, h) {
    if (!(w > 0 && h > 0 && w <= side && h <= side && w * h * 4 <= decoded))
      throw new Error("limit");
  }
  const raw = bytes.toString("latin1");
  if (
    !raw.startsWith("%PDF-") ||
    !/%%EOF\s*$/.test(raw) ||
    /\/(?:JavaScript|JS|Launch|OpenAction|Encrypt|XFA|UserUnit)\b/.test(raw)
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
  if (!count) throw Error("invalid");
  if (count > pages) throw Error("pages");
  const allowed = provenance(pdf);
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
        const name = key.decodeText();
        if (name === "EmbeddedFiles" && obj !== allowed.names)
          throw Error("attachment");
        if (name === "EF" && obj !== allowed.spec) throw Error("attachment");
        if (name === "AF" && obj !== pdf.catalog) throw Error("attachment");
        if (name === "Type" && obj === allowed.stream) continue;
        if (
          /^(JavaScript|JS|Launch|EmbeddedFile|OpenAction|Encrypt|XFA|UserUnit|AA)$/.test(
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
    const filter = obj.dict.get(PDFName.of("Filter"));
    const chain = (
      filter instanceof PDFArray ? filter.asArray() : filter ? [filter] : []
    ).map(String);
    // PDF.js may tolerate corrupt streams and silently render a blank page.
    // Direct zlib streams with a 0x78 header were budgeted by the raw pass.
    if (
      chain.length === 1 &&
      chain[0] === "/FlateDecode" &&
      obj.contents[0] !== 120
    ) {
      if (budget <= 0) throw Error("limit");
      budget -= inflateSync(obj.contents, { maxOutputLength: budget }).length;
    }
    if (chain[0] === "/ASCII85Decode" && chain.length === 2) {
      // Decode only ASCII85 here. Apply the same inflation budget as direct Flate.
      const dict = pdf.context.obj({ Filter: "ASCII85Decode" });
      const decodedBytes = decodePDFRawStream(
        PDFRawStream.of(dict, obj.contents),
      ).decode();
      if (chain[1] === "/FlateDecode") {
        if (budget <= 0) throw Error("limit");
        budget -= inflateSync(decodedBytes, { maxOutputLength: budget }).length;
      }
      chain.shift();
    }
    if (
      chain.length > 1 ||
      (chain.length && !["/FlateDecode", "/DCTDecode"].includes(chain[0]))
    )
      throw Error("filter");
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
