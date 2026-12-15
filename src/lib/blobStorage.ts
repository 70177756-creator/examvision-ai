import { put } from "@vercel/blob";

function resolveBlobToken(): string {
  return (
    process.env.EXAMVISION_SCANS_READ_WRITE_TOKEN ||
    process.env.BLOB_READ_WRITE_TOKEN ||
    ""
  ).trim();
}

export function isVercelBlobConfigured(): boolean {
  return Boolean(resolveBlobToken());
}

/**
 * Uploads a scanned exam sheet (base64 data URL or Buffer) to Vercel Blob Storage
 * (`EXAMVISION_SCANS_READ_WRITE_TOKEN`) and returns its permanent public HTTPS CDN URL.
 * Falls back cleanly to the original dataUrl if no Blob token is configured or offline.
 */
export async function uploadScanToVercelBlob(
  dataUrlOrBuffer: string | Buffer,
  filenameHint = "sheet.jpg",
  contentType = "image/jpeg"
): Promise<{ url: string; storedInBlob: boolean }> {
  const token = resolveBlobToken();
  const fallbackUrl =
    typeof dataUrlOrBuffer === "string"
      ? dataUrlOrBuffer
      : `data:${contentType};base64,${dataUrlOrBuffer.toString("base64")}`;

  if (!token) {
    return { url: fallbackUrl, storedInBlob: false };
  }

  try {
    let buffer: Buffer;
    let mime = contentType;
    if (typeof dataUrlOrBuffer === "string") {
      const m = dataUrlOrBuffer.match(/^data:([^;]+);base64,(.*)$/);
      if (!m) {
        return { url: dataUrlOrBuffer, storedInBlob: false };
      }
      mime = m[1] || contentType;
      buffer = Buffer.from(m[2], "base64");
    } else {
      buffer = dataUrlOrBuffer;
    }

    const ext = mime.includes("png") ? "png" : mime.includes("pdf") ? "pdf" : "jpg";
    const safeName = filenameHint.replace(/[^a-zA-Z0-9._-]/g, "_");
    const blobPath = `examvision-scans/${Date.now()}-${safeName}.${ext}`;

    const blob = await put(blobPath, buffer, {
      access: "public",
      contentType: mime,
      token,
    });

    return { url: blob.url, storedInBlob: true };
  } catch {
    return { url: fallbackUrl, storedInBlob: false };
  }
}
