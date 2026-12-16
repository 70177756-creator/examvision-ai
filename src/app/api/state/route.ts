import { NextRequest, NextResponse } from "next/server";
import { getCurrentSessionUser } from "@/lib/auth";
import {
  deleteExamFromDb,
  fetchAllExamsFromDb,
  fetchAllSubmissionsFromDb,
  updateSubmissionInDb,
  upsertExamInDb,
} from "@/lib/dbQueries";
import { Exam, StudentSubmission } from "@/types/exam";

export async function GET() {
  const currentUser = await getCurrentSessionUser();
  if (!currentUser) {
    return NextResponse.json({ currentUser: null, exams: [], submissions: [] });
  }

  const [exams, submissions] = await Promise.all([
    fetchAllExamsFromDb(currentUser.id),
    fetchAllSubmissionsFromDb(currentUser.id),
  ]);

  return NextResponse.json({ currentUser, exams, submissions });
}

export async function POST(req: NextRequest) {
  const currentUser = await getCurrentSessionUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  }
  const body = await req.json();

  if (body.action === "save_exam") {
    try {
      const saved = await upsertExamInDb(body.exam as Exam, currentUser.id);
      return NextResponse.json({ ok: true, exam: saved });
    } catch {
      return NextResponse.json({ error: "Could not save this exam." }, { status: 403 });
    }
  }

  if (body.action === "delete_exam") {
    await deleteExamFromDb(String(body.examId), currentUser.id);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
}

export async function PATCH(req: NextRequest) {
  const currentUser = await getCurrentSessionUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  }
  const body = await req.json();

  if (body.action === "update_submission") {
    const persisted = await updateSubmissionInDb(
      body.submission as StudentSubmission,
      currentUser.id
    );
    if (!persisted) {
      return NextResponse.json({ error: "Paper not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, submission: persisted });
  }

  return NextResponse.json({ error: "Unsupported PATCH action" }, { status: 400 });
}
