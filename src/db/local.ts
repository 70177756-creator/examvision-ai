import { readFile } from "node:fs/promises";
import path from "path";

import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import type { DatabaseConnectionInfo } from "./index";
import * as schema from "./schema";

export async function openLocal(): Promise<DatabaseConnectionInfo> {
  if(process.env.NODE_ENV==="production") throw new Error("Local database disabled");
  const { PGlite } = await import("@electric-sql/pglite");
  const client = new PGlite(process.env.NODE_ENV === "test" ? "memory://" : path.join(process.cwd(), ".pgdata-neon-local"));
  await client.waitReady;
  for (const migration of ["0000_neon_schema.sql", "0001_security.sql", "0002_grading_runs.sql", "0003_exam_drafts.sql", "0004_approved_rubrics.sql", "0005_approved_optional_policy.sql", "0006_scan_request_idempotency.sql", "0007_scan_image_processing.sql", "0008_scan_teacher_answers.sql", "0009_review_revision.sql"]) {
    await client.exec(await readFile(path.join(process.cwd(), "drizzle", migration), "utf8"));
  }
  return { db: drizzlePglite(client, { schema }), driver: "pglite-postgresql", isNeonCloud: false, hostPreview: "local" };
}
