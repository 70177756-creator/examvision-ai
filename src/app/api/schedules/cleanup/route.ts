import { handleSchedule } from "@vercel/schedules";
import { sql } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { deploymentEnvironment } from "@/lib/deploymentConfig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The private trigger in vercel.json controls access. The SDK parses
 * CloudEvents. Only the production schedule should reach the database.
 */
export const POST = handleSchedule(async (metadata) => {
  if (
    process.env.VERCEL_ENV !== "production" ||
    deploymentEnvironment() !== "production" ||
    metadata.source !== "static" ||
    metadata.namespace !== "default" ||
    metadata.name !== "cleanup-expired-auth"
  ) {
    throw new Error("Unexpected cleanup dispatch");
  }

  const { db } = await getDbConnection();
  if (!db) {
    throw new Error("Database unavailable for scheduled cleanup");
  }

  // One statement keeps both deletes atomic on Neon HTTP. Restrict a
  // delayed or repeated dispatch to records expired by its scheduled time.
  const cutoff = metadata.scheduledAt.toISOString();
  const result = await db.execute(sql`
    WITH expired_sessions AS (
      DELETE FROM public.app_sessions
      WHERE expires_at <= LEAST(now(), ${cutoff}::timestamptz)
      RETURNING 1
    ), expired_otps AS (
      DELETE FROM public.email_otp_tokens
      WHERE expires_at <= LEAST(now(), ${cutoff}::timestamptz)
      RETURNING 1
    )
    SELECT (SELECT count(*)::int FROM expired_sessions) AS sessions,
           (SELECT count(*)::int FROM expired_otps) AS otps
  `);

  console.info("Vercel Schedule cleanup completed", {
    deletedSessions: result.rows[0].sessions,
    deletedOtps: result.rows[0].otps,
  });
});
