import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon, NeonHttpDatabase } from "drizzle-orm/neon-http";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { deploymentEnvironment, validateDeploymentConfig } from "@/lib/deploymentConfig";

export type DrizzleDB = NeonHttpDatabase<typeof schema> | PgliteDatabase<typeof schema>;

export interface DatabaseConnectionInfo {
  db: DrizzleDB | null;
  driver: "neon-serverless" | "pglite-postgresql" | "in-memory-fallback";
  isNeonCloud: boolean;
  hostPreview: string;
}

const globalForDb = globalThis as unknown as {
  __localConnection?: Promise<DatabaseConnectionInfo>;
};

export function resolveCandidateDatabaseUrls(): string[] {
  const { environment } = validateDeploymentConfig();
  const candidates = environment === "local"
    ? [process.env.EXAMVISION_DB_DATABASE_URL, process.env.EXAMVISION_DB_POSTGRES_URL, process.env.DATABASE_URL, process.env.POSTGRES_URL]
    : [process.env.EXAMVISION_DB_DATABASE_URL];
  const unique: string[] = [];
  for (const candidate of candidates) {
    const raw = (candidate || "").trim().replace(/^["']|["']$/g, "");
    if (
      (raw.startsWith("postgres://") || raw.startsWith("postgresql://")) &&
      !raw.includes("ep-placeholder.neon.tech") &&
      !unique.includes(raw)
    ) {
      unique.push(raw);
    }
  }
  return unique;
}

export async function getDbConnection(): Promise<DatabaseConnectionInfo> {
  const candidateUrls = resolveCandidateDatabaseUrls();

  if (candidateUrls.length) {
    // Never retry against a different database or bootstrap a cloud schema on request.
    const db = drizzleNeon(neon(candidateUrls[0]), { schema });
    await db.execute(sql`select 1`);
    return { db, driver: "neon-serverless", isNeonCloud: true, hostPreview: "configured" };
  }
  // Webpack removes this conditional import from production bundles.
  if (process.env.NODE_ENV !== "production" && !process.env.VERCEL && deploymentEnvironment() === "local") {
    const {openLocal}=await import("./local");
    return globalForDb.__localConnection ??= openLocal();
  }
  throw new Error("Database unavailable");
}
