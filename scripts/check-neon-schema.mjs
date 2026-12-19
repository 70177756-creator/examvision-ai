import { PGlite } from "@electric-sql/pglite";
import { pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";
import { readFileSync, readdirSync } from "node:fs";

// Only this static catalog query is sent to Neon. Never send migration SQL.
export const catalog = `
select 'column:'||table_name||'.'||column_name as key,
  concat_ws('/',udt_name,is_nullable,md5(coalesce(column_default,''))) as signature
from information_schema.columns where table_schema='public'
union all select 'index:'||indexname, md5(indexdef) from pg_indexes where schemaname='public'
union all select 'function:'||proname||'('||oidvectortypes(proargtypes)||')', md5(replace(prosrc,chr(13),''))
from pg_proc where pronamespace='public'::regnamespace
union all select 'trigger:'||tgname, md5(pg_get_triggerdef(oid)||tgenabled::text) from pg_trigger
where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace='public'::regnamespace)
union all select 'constraint:'||conrelid::regclass::text||'.'||conname, md5(pg_get_constraintdef(oid))
from pg_constraint where connamespace='public'::regnamespace and contype in ('p','u','f','c')`;

async function compare() {
  const sql = neon(process.env.EXAMVISION_DB_DATABASE_URL);
  const [rows] = await sql.transaction([sql.query(catalog)], { readOnly: true });
  const live = new Map(rows.map(r => [r.key,r.signature]));
  const local = new PGlite("memory://");
  try {
    const expected = new Map();
    for (const file of readdirSync("drizzle").filter(f => /^\d{4}_.*\.sql$/.test(f)).sort()) {
      await local.exec(readFileSync("drizzle/"+file,"utf8"));
      for (const {key,signature} of (await local.query(catalog)).rows) {
        if (expected.get(key)?.signature !== signature) expected.set(key,{file,signature});
      }
    }
    for (const file of new Set([...expected.values()].map(v=>v.file))) {
      const missing=[], different=[];
      let total=0;
      for(const [key,value] of expected) {
        if(value.file!==file) continue;
        total++;
        if(!live.has(key)) missing.push(key);
        else if(live.get(key)!==value.signature) different.push(key);
      }
      console.log(file,{total,missing:missing.length,different:different.length});
      if(missing.length || different.length) {
        process.exitCode=1;
        if(missing.length<total) console.log("Missing",missing);
        if(different.length) console.log("Review",different);
      }
    }
  } finally { await local.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) compare().catch(error=>{
  console.error("Schema comparison unavailable",String(error.code || error.cause?.code || "connection or configuration error"));
  process.exitCode=2;
});
