import { NextRequest, NextResponse } from "next/server";
import { getDbConnection } from "@/db";
import { getCurrentSessionUser } from "@/lib/auth";
import {
  deleteExamFromDb,
  fetchAllExamsFromDb,
  fetchAllSubmissionsFromDb,
  updateSubmissionInDb,
  upsertExamInDb,
} from "@/lib/dbQueries";
import { Exam, StudentSubmission } from "@/types/exam";
import { resolveFastApiUrl } from "@/lib/fastApiUrl";

async function checkFastApiHealth(fastApiUrl: string): Promise<{ online: boolean; details?: unknown }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(`${fastApiUrl}/health`, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (res.ok) {
      return { online: true, details: await res.json() };
    }
  } catch {
    // Offline or Render Free Tier cold-starting
  }
  return { online: false };
}

export async function GET() {
  const fastApiUrl = resolveFastApiUrl();
  const conn = await getDbConnection();
  const [exams, submissions, currentUser, health] = await Promise.all([
    fetchAllExamsFromDb(),
    fetchAllSubmissionsFromDb(),
    getCurrentSessionUser(),
    checkFastApiHealth(fastApiUrl),
  ]);

  let fastApiHost = "127.0.0.1";
  try {
    fastApiHost = new URL(fastApiUrl).hostname;
  } catch {
    // fallback
  }

  return NextResponse.json({
    exams,
    submissions,
    currentUser,
    database: {
      driver: conn.driver,
      isNeonCloud: conn.isNeonCloud,
      hostPreview: conn.hostPreview,
    },
    fastApiOnline: health.online,
    fastApiConfigured: Boolean(
      process.env.FASTAPI_URL ||
        process.env.NEXT_PUBLIC_FASTAPI_URL ||
        process.env.FAST_API_URL ||
        process.env.VERCEL
    ),
    fastApiHost,
    fastApiDetails: health.details ?? null,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const currentUser = await getCurrentSessionUser();

  if (body.action === "save_exam") {
    const exam = body.exam as Exam;
    const saved = await upsertExamInDb(exam, currentUser.id);
    return NextResponse.json({ ok: true, exam: saved });
  }

  if (body.action === "delete_exam") {
    await deleteExamFromDb(String(body.examId));
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
}

export async function PATCH(req: NextRequest) {
  const body = await req.json();

  if (body.action === "update_submission") {
    const updated = body.submission as StudentSubmission;
    const persisted = await updateSubmissionInDb(updated);
    return NextResponse.json({ ok: true, submission: persisted });
  }

  return NextResponse.json({ error: "Unsupported PATCH action" }, { status: 400 });
}
