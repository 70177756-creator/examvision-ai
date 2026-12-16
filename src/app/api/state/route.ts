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

const FASTAPI_URL = (process.env.FASTAPI_URL || "http://127.0.0.1:8000")
  .trim()
  .replace(/^["']|["']$/g, "")
  .replace(/\/+$/, "");

async function checkFastApiHealth(): Promise<{ online: boolean; details?: unknown }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(`${FASTAPI_URL}/health`, {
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
  const conn = await getDbConnection();
  const [exams, submissions, currentUser, health] = await Promise.all([
    fetchAllExamsFromDb(),
    fetchAllSubmissionsFromDb(),
    getCurrentSessionUser(),
    checkFastApiHealth(),
  ]);

  let fastApiHost = "127.0.0.1";
  try {
    fastApiHost = new URL(FASTAPI_URL).hostname;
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
    fastApiConfigured: Boolean(process.env.FASTAPI_URL),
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
