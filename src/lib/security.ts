import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDbConnection } from "@/db";

import { secret } from "./secrets";
const draftErrors = {
  fields: "Check examination details and form fields.",
  format: "Select a valid PDF, JPEG, PNG or WebP image.",
  bytes: "File exceeds the upload limit. Choose a smaller file.",
  pages: "Page limit exceeded. Check the maximum pages per document, including saved pages.",
  limit: "This page exceeds the safe image dimensions or decoded size.",
  pdf: "Could not read every PDF page. Check for encryption, active content or damage.",
  filter: "This PDF uses unsupported stream compression.",
  attachment: "This PDF includes an unsupported attachment.",
  storage: "Private storage unavailable. Check saved pages before retrying.",
  locked: "Source pages are locked during extraction and after review begins.",
  upload: "The file request was incomplete. Reselect the file and retry.",
  conflict: "Draft changed. Reload saved progress before retrying.",
  timeout: "Page processing timed out. Retry the document.",
  unavailable: "Document service unavailable. Check saved progress before retrying.",
  auth: "Sign in again to access your draft.",
  forbidden: "The request is not allowed.",
  missing: "This draft or document is unavailable.",
  rate: "Processing limit reached. Wait before retrying.",
} as const;
type DraftError = keyof typeof draftErrors;

function errorResponse(req: NextRequest, status: number, error: unknown) {
  if (req.nextUrl.pathname === "/api/drafts") {
    const defaults: Record<number,DraftError> = {
      400:"fields",401:"auth",403:"forbidden",404:"missing",408:"timeout",409:"conflict",413:"bytes",429:"rate"
    };
    const code = (error instanceof RequestError && error.code) || defaults[status] || "unavailable";
    console.warn("Draft request failed", {status,code});
    return {code, error:draftErrors[code]};
  }
  return {error:status===503?"Service unavailable":status===429?"Too many requests":"Request rejected"};
}

export class RequestError extends Error {
  status: number;
  retry?: number;
  constructor(status = 400, retry?: number, readonly code?: DraftError) {
    super("Request rejected");
    this.status = status;
    this.retry = retry;
  }
}

export function positive(name: string, fallback: number, ceiling = 1000000) {
  const n = Number(process.env[name]);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, ceiling) : fallback;
}

const defaults = { EXTRACT: 20, LOGIN: 12, OTP_SEND: 4, OTP_VERIFY: 10, SCAN: 40, GRADE: 30, UPLOAD: 50, OWNER: 5, OAUTH: 60 };
export function clientKey(req: Request) {
  const ip = req.headers.get("x-vercel-forwarded-for") || "";
  return process.env.VERCEL === "1" && isIP(ip) ? ip : "shared";
}

export async function limit(kind: keyof typeof defaults, key: string) {
  const { db } = await getDbConnection();
  if (!db) throw new Error("Unavailable");
  const seconds = positive("RATE_WINDOW_SECONDS", 300, 3600);
  const max = positive("RATE_" + kind, defaults[kind]);
  const bucket = createHash("sha256").update(kind + ":" + key).digest("hex");
  const result = await db.execute(sql`
    INSERT INTO security_limits AS t (bucket, hits, expires_at)
    VALUES (${bucket}, 1, now() + ${seconds} * interval '1 second')
    ON CONFLICT (bucket) DO UPDATE SET
      hits = CASE WHEN t.expires_at <= now() THEN 1 ELSE least(t.hits + 1, 1000001) END,
      expires_at = CASE WHEN t.expires_at <= now() THEN excluded.expires_at ELSE t.expires_at END
    RETURNING hits, ceil(extract(epoch from expires_at - now())) AS retry`);
  const row = result.rows[0];
  if (!row) throw new Error("Counter unavailable");
  if (Number(row.hits) > max) throw new RequestError(429, Math.max(1, Number(row.retry)));
}

export function guarded<T extends unknown[]>(handler: (req: NextRequest, ...args: T) => Promise<Response>) {
  return async (req: NextRequest, ...args: T) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        const origin = req.headers.get("origin");
        if (origin !== req.nextUrl.origin || (req.headers.get("sec-fetch-site") || "same-origin") !== "same-origin")
          throw new RequestError(403);
        // Bound chunked as well as declared bodies before JSON or multipart parsing.
        const cap = 4200000;
        if (Number(req.headers.get("content-length")) > cap) throw new RequestError(413);
        const reader = req.body?.getReader();
        if (!reader) throw new RequestError();
        const chunks = [];
        let size = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > cap) {
            void reader.cancel();
            throw new RequestError(413);
          }
          chunks.push(value);
        }
        req = new NextRequest(req.url, { method: req.method, headers: req.headers, body: Buffer.concat(chunks) });
      }
      secret("AUTH_SECRET");
      secret("PII_MASK_SALT");
      const response = await handler(req, ...args);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    } catch (err) {
      const status = err instanceof RequestError ? err.status : err instanceof SyntaxError ? 400 : 503;
      if (status === 503) console.error("ExamVision service unavailable");
      return NextResponse.json(errorResponse(req,status,err),
        { status, headers: { "Cache-Control": "no-store", ...(err instanceof RequestError && err.retry ? { "Retry-After": String(err.retry) } : {}) } });
    }
  };
}
