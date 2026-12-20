import { get, put, del } from "@vercel/blob";
import { sql } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { RequestError } from "./security";
import { imageData, validateUpload, pagesLimit } from "./uploads";
import type { AuthUser } from "./auth";
import type { ScannedPageRecord } from "@/types/exam";
import { getVercelOidcTokenSync } from "@vercel/oidc";
import { privateStorageConfig } from "./deploymentConfig";

export function privateOptions() {
  const config = privateStorageConfig();
  const access = "private" as const;
  if (!config.storeId) return { access, token: config.token };
  // Resolve per request. Without an explicit identity the SDK can fall back
  // to BLOB_READ_WRITE_TOKEN, which may belong to a different store.
  const oidcToken = getVercelOidcTokenSync().trim();
  if (!oidcToken) throw new Error("Private storage identity unavailable");
  return { access, storeId: config.storeId, oidcToken };
}

const validId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const pathFor = (id: string) => "documents/" + id;

export async function storeImage(data: string, owner: string, purpose: "scan" | "receipt", upload = put) {
  const { bytes, mime } = imageData(data);
  await validateUpload(bytes, mime);
  const id = crypto.randomUUID();
  const blob = await upload(pathFor(id), bytes, { ...privateOptions(), contentType: mime, addRandomSuffix: false });
  if (!new URL(blob.url).hostname.endsWith(".private.blob.vercel-storage.com") || blob.pathname !== pathFor(id))
    throw new Error("Unexpected store");
  const { db } = await getDbConnection();
  await db!.execute(sql`insert into private_documents(id,owner_id,purpose,mime) values (${id},${owner},${purpose},${mime})`);
  return "/api/files/" + id;
}

export async function validatePages(pages: ScannedPageRecord[], owner: string) {
  if (!Array.isArray(pages) || pages.length > pagesLimit()) throw new RequestError(413);
  if (!pages.length) return;
  const { db } = await getDbConnection();
  for (const page of pages) {
    const refs=[page.previewDataUrl,page.warpedDataUrl??page.previewDataUrl,page.originalDataUrl??page.previewDataUrl];
    for(const ref of new Set(refs)){
      const id = ref?.startsWith("/api/files/") ? ref.slice(11) : "";
      if (!id || !validId.test(id) || ref !== "/api/files/" + id) throw new RequestError();
      const result = await db!.execute(sql`select 1 from private_documents where id = ${id} and owner_id = ${owner} and purpose = 'scan'`);
      if (!result.rows.length) throw new RequestError(404);
    }
  }
}

export async function readFile(id: string, user: AuthUser, download = get) {
  if (!validId.test(id)) throw new RequestError(404);
  const { db } = await getDbConnection();
  const row = (await db!.execute(sql`select mime from private_documents where id = ${id}
    and (owner_id = ${user.id} or (${user.role} = 'admin' and purpose = 'receipt'))`)).rows[0];
  const reference = row ? undefined : (await db!.execute(sql`
    select p->>'mime' as mime from exam_drafts d cross join lateral jsonb_array_elements(d.data->'pages') p
    where d.owner_id=${user.id} and p->>'fileId'=${id} limit 1`)).rows[0];
  if (!row && !reference) throw new RequestError(404);
  const file = await download(pathFor(id), { ...privateOptions(), useCache: false });
  if (file?.statusCode !== 200) throw new RequestError(404);
  const mime = String((row ?? reference)!.mime);
  return new Response(file.stream, { headers: {
    "Content-Type": mime,
    "Content-Disposition": mime === "application/pdf" ? 'attachment; filename="reference.pdf"' : 'inline; filename="document.' + mime.slice(6) + '"',
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "private, no-store",
  } });
}

export async function storeReference(bytes:Buffer,mime:string,upload=put) {
  const id=crypto.randomUUID();
  const blob=await upload(pathFor(id),bytes,{...privateOptions(),contentType:mime,addRandomSuffix:false});
  if(!new URL(blob.url).hostname.endsWith(".private.blob.vercel-storage.com") || blob.pathname!==pathFor(id))
    throw new Error("Unexpected store");
  return id;
}

/** Only server-generated IDs from a successful detach or a rejected write. */
export async function discardReference(id: string) {
  if (!validId.test(id)) throw new RequestError();
  const { db } = await getDbConnection();
  const linked = await db!.execute(sql`select 1 from exam_drafts d
    where d.data->'pages' @> jsonb_build_array(jsonb_build_object('fileId', ${id}::text))
    union all select 1 from private_documents where id = ${id} limit 1`);
  if (linked.rows.length) return;
  const { access, ...credentials } = privateOptions();
  await del(pathFor(id), credentials);
}
