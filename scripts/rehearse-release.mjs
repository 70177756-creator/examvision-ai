import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { catalog } from "./check-neon-schema.mjs";

// Specific to the inspected pre-release schema. No database credentials or
// network connections are used here. Print SQL only on explicit request.
const files = readdirSync("drizzle").filter(f => /^000\d_.*\.sql$/.test(f)).sort();
assert.equal(files.length,10);
const migrations = files.map(f => readFileSync("drizzle/"+f,"utf8").replaceAll("\r",""));
function splitAt(text,marker) {
  const i=text.indexOf(marker);
  assert.ok(i>0,marker);
  return [text.slice(0,i),text.slice(i)];
}
const [tables,indexes]=splitAt(migrations[0],"CREATE INDEX IF NOT EXISTS idx_questions");
const [legacy,security]=splitAt(migrations[1],"CREATE TABLE IF NOT EXISTS security_limits");
// The new approved_rubrics table must be empty. Install the final writer
// directly without disabling triggers or running the legacy 0005 backfill.
const [,writer]=splitAt(migrations[5],"CREATE OR REPLACE FUNCTION approve_exam_draft");
const upgrade=[
  "BEGIN;", "SET LOCAL lock_timeout = '5s';", "SET LOCAL search_path = public, pg_catalog;",
  `DO $$ BEGIN
    IF to_regclass('public.approved_rubrics') IS NOT NULL OR
       to_regclass('public.grading_runs') IS NOT NULL OR
       to_regclass('public.app_sessions') IS NOT NULL THEN
      RAISE EXCEPTION 'Unexpected schema. Repeat catalog comparison.';
    END IF;
  END $$;`,
  indexes, security,
  "ALTER TABLE subscription_requests ALTER COLUMN receiving_account_id SET DEFAULT '';",
  ...migrations.slice(2,5),writer.replace(/COMMIT;\s*$/,""),
  ...migrations.slice(6), "COMMIT;"
].join("\n");
const db=new PGlite("memory://");
try {
  await db.exec(migrations.join("\n"));
  const expected=(await db.query(catalog)).rows;
  const rehearsal=new PGlite("memory://");
  try {
    await rehearsal.exec(tables+legacy);
    await rehearsal.exec("INSERT INTO users(id,name,email,password_hash) VALUES ('example','Teacher','test@example.invalid','disabled')");
    await rehearsal.exec(upgrade);
    const actual=new Map((await rehearsal.query(catalog)).rows.map(r=>[r.key,r.signature]));
    for(const {key,signature} of expected) assert.equal(actual.get(key),signature,key);
    assert.equal((await rehearsal.query("SELECT id FROM users")).rows[0].id,"example");
    console.error("Local rehearsal passed:",expected.length,"schema entries and preserved synthetic user");
    if(process.argv.includes("--print-sql")) console.log(upgrade);
  } finally {await rehearsal.close();}
} finally {await db.close();}
