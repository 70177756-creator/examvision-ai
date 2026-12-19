import { sql } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { guarded } from "@/lib/security";
import { validateDeploymentConfig } from "@/lib/deploymentConfig";
import { secret } from "@/lib/secrets";
import { privateOptions } from "@/lib/blobStorage";

export const GET = guarded(async () => {
  validateDeploymentConfig();
  secret("AUTH_SECRET");
  secret("PII_MASK_SALT");
  // Check request-time OIDC availability without reading any private files.
  privateOptions();
  const { db } = await getDbConnection();
  if (!db) throw new Error("Unavailable");
  await db.execute(sql`select submissions.review_revision, scan_pages.teacher_answers_revision,
    scan_pages.corrected_document_id, 'approve_exam_draft(uuid,text,integer,text,jsonb,text)'::regprocedure,
      'users'::regclass, 'security_limits'::regclass, 'app_sessions'::regclass,
      'private_documents'::regclass, 'exams'::regclass, 'questions'::regclass,
      'graded_answers'::regclass, 'grading_runs'::regclass, 'exam_drafts'::regclass,
      'approved_rubrics'::regclass, 'scan_request_results'::regclass
    from submissions, scan_pages limit 0`);
  return Response.json({ available: true });
});
