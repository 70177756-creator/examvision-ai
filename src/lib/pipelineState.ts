import { getRubricReadiness, readinessLabel } from "./rubricValidation";
import type {
  Exam,
  GradingProgress,
  ScannedPageRecord,
  StudentSubmission,
} from "@/types/exam";
import type { DraftView } from "@/lib/draftMatching";

export type PipelineStageId =
  | "upload_papers"
  | "extract_match"
  | "verify_rubric"
  | "ai_grading"
  | "teacher_review"
  | "final_results";

export type PipelineStageStatus =
  "completed" | "processing" | "pending" | "waiting_teacher" | "failed";

export type PipelineActionKind =
  | "upload_papers"
  | "retry_extract"
  | "approve_rubric"
  | "scan_papers"
  | "review_ocr"
  | "resume_grading"
  | "approve_paper"
  | "open_results";

export interface PipelineStageAction {
  label: string;
  kind: PipelineActionKind;
}

export interface PipelineStage {
  id: PipelineStageId;
  label: string;
  status: PipelineStageStatus;
  statusText: string;
  completedAt?: string;
  progress?: {
    current: number;
    total: number;
    unit?: string;
  };
  errorMessage?: string;
  action?: PipelineStageAction;
}

const labels: Record<PipelineStageId, string> = {
  upload_papers: "Upload Papers",
  extract_match: "Document Extraction",
  verify_rubric: "Rubric Verification",
  ai_grading: "AI Grading",
  teacher_review: "Teacher Review",
  final_results: "Final Results",
};

function stage(
  id: PipelineStageId,
  status: PipelineStageStatus = "pending",
  statusText = "Pending",
  action?: PipelineStageAction,
): PipelineStage {
  return { id, label: labels[id], status, statusText, action };
}

export function buildExamPrepPipeline(input: {
  draft?: DraftView;
  exam?: Exam;
  step?: number;
  operation?: "upload" | "extract";
  message?: string;
  error?: string;
  dirty?: boolean;
  queued?: number;
  canScan?: boolean;
}): PipelineStage[] {
  const { draft, exam, step = 1, operation, error, queued = 0 } = input;
  const pages = draft?.pages ?? [];
  const paper = pages.some((p) => p.role === "paper");
  const solution = pages.some((p) => p.role === "solution");
  const ready = paper && solution;
  const manual = !!exam?.questions.length && !exam.approval;
  const approved = draft ? draft.lifecycle === "approved" : !!exam?.approval;
  const version = draft?.rubricVersion ?? exam?.approval?.version ?? 1;
  const pick = {
    kind: "upload_papers" as const,
    label: queued
      ? "Replace selection"
      : step === 2 && paper
        ? "Add paper pages"
        : step === 3
          ? "Choose solution"
          : "Import PDF/Image",
  };

  let upload = stage(
    "upload_papers",
    "waiting_teacher",
    queued
      ? `${queued} selected · ${step === 1 ? "Enter details below" : "Save to continue"}`
      : paper
        ? step === 2
          ? "Paper saved · Continue below"
          : "Add the official solution"
        : "Select a question paper",
    pick,
  );
  if (operation === "upload")
    upload = stage(
      "upload_papers",
      "processing",
      input.message || "Saving pages…",
    );
  else if (error && step <= 3)
    upload = stage("upload_papers", "failed", "Check the form below", pick);
  else if (manual || (ready && !queued) || approved)
    upload = stage(
      "upload_papers",
      "completed",
      manual
        ? "Questions configured"
        : exam?.approval
          ? "Sources approved"
          : `${pages.length} pages saved`,
      exam ? pick : undefined,
    );
  else if (step > 3)
    upload = stage(
      "upload_papers",
      "waiting_teacher",
      "Check source documents",
    );

  let extraction = stage("extract_match");
  if (manual)
    extraction = stage(
      "extract_match",
      "completed",
      "Questions supplied directly",
    );
  else if (exam?.approval)
    extraction = stage("extract_match", "completed", "Questions verified");
  else if (ready) {
    const done = pages.filter((p) => p.state === "done").length;
    const failures = pages.filter((p) => p.state === "failed");
    const running = pages.some((p) => p.state === "running");
    if (draft?.complete)
      extraction = stage("extract_match", "completed", `${done} pages read`);
    else if (approved)
      extraction = stage("extract_match", "completed", "Completed manually");
    else if (operation === "extract")
      extraction = stage(
        "extract_match",
        "processing",
        input.message || "Reading pages…",
      );
    else if (running)
      extraction = stage(
        "extract_match",
        "waiting_teacher",
        "Check saved progress before resuming",
      );
    else if (failures.length || (error && step === 4)) {
      extraction = stage(
        "extract_match",
        "failed",
        failures.length
          ? `${failures.length} failed · Review sources`
          : "Extraction interrupted",
        step === 4 && failures.some((p) => p.attempts < 3)
          ? { label: "Retry Extraction", kind: "retry_extract" }
          : undefined,
      );
    } else
      extraction = stage(
        "extract_match",
        "waiting_teacher",
        step === 5 ? "Manual entry" : "Ready to extract",
      );
    if (extraction.status !== "completed")
      extraction.progress = {
        current: done,
        total: pages.length,
        unit: "pages",
      };
  }

  const savedReadiness = draft && (draft.readiness ?? (draft.details && getRubricReadiness(draft)));
  let rubric = stage("verify_rubric");
  if (approved)
    rubric = stage("verify_rubric", "completed",
      savedReadiness?.total ? readinessLabel(savedReadiness) : exam
        ? readinessLabel({ ready: exam.questions.length, total: exam.questions.length })
        : "Approved v" + version);
  else if (step === 5 || draft?.complete || draft?.rubric)
    rubric = stage(
      "verify_rubric",
      error && step === 5 ? "failed" : "waiting_teacher",
      savedReadiness?.total ? readinessLabel(savedReadiness) : input.dirty ? "Unsaved edits" : "Verify questions and marking scheme",
      step !== 5
        ? { kind: "approve_rubric", label: "Review rubric" }
        : undefined,
    );
  else if (manual)
    rubric = stage(
      "verify_rubric",
      "waiting_teacher",
      "Check manual marking rules",
    );

  return [
    upload,
    extraction,
    rubric,
    approved
      ? stage(
          "ai_grading",
          "waiting_teacher",
          "Ready for answers",
          exam || (input.canScan && draft?.approvedExamId)
            ? { kind: "scan_papers", label: "Scan Papers" }
            : undefined,
        )
      : stage("ai_grading"),
    stage("teacher_review"),
    stage("final_results"),
  ];
}

function resultStages(
  submission?: StudentSubmission,
  reviewing = false,
): PipelineStage[] {
  if (!submission) return [stage("teacher_review"), stage("final_results")];
  if (submission.reviewStatus !== "teacher_approved")
    return [
      stage("teacher_review", "waiting_teacher", "Awaiting final approval", {
        kind: "approve_paper",
        label: reviewing ? "Approve Final Score" : "Open Review",
      }),
      stage("final_results", "pending", "Pending approval"),
    ];
  return [
    stage("teacher_review", "completed", "Approved by teacher"),
    stage(
      "final_results",
      "completed",
      `${submission.totalAwarded}/${submission.totalMax} (${Number(submission.percentage.toFixed(2))}%)`,
      { kind: "open_results", label: "Open Reports" },
    ),
  ];
}

export function buildGradingRunPipeline({
  progress,
  busy,
  error,
}: {
  progress?: GradingProgress;
  busy: boolean;
  error?: string;
}): PipelineStage[] {
  const items = progress?.items ?? [];
  const scored = items.filter((i) => i.result).length;
  const failed = items.some((i) => i.state === "failed");
  const attention = items.some((i) => i.state === "review");
  const done = progress?.isComplete ? progress.submission : undefined;
  const resume = { kind: "resume_grading" as const, label: "Check saved run" };
  let ai = stage("ai_grading");
  if (done) ai = stage("ai_grading", "completed", `${scored} questions scored`);
  else if (busy)
    ai = stage(
      "ai_grading",
      "processing",
      progress ? "Grading in progress" : "Preparing run…",
    );
  else if (error)
    ai = stage(
      "ai_grading",
      "failed",
      "Grading interrupted",
      progress ? resume : undefined,
    );
  else if (items.some((i) => i.state === "running"))
    ai = stage(
      "ai_grading",
      "waiting_teacher",
      "Check dispatch status",
      resume,
    );
  else if (failed || attention)
    ai = stage(
      "ai_grading",
      failed ? "failed" : "waiting_teacher",
      "Check affected questions below",
    );
  else if (progress)
    ai = stage("ai_grading", "waiting_teacher", "Run paused", resume);
  if (items.length)
    ai.progress = { current: scored, total: items.length, unit: "questions" };

  return [
    progress
      ? stage(
          "upload_papers",
          "completed",
          progress.scannedPages.length
            ? `${progress.scannedPages.length} pages saved`
            : "Direct answers",
        )
      : stage("upload_papers"),
    progress
      ? stage("extract_match", "completed", "Answers submitted")
      : stage("extract_match"),
    progress
      ? stage(
          "verify_rubric",
          "completed",
          progress.approval
            ? `Approved v${progress.approval.version}`
            : "Saved marking rules",
        )
      : stage("verify_rubric"),
    ai,
    ...resultStages(done),
  ];
}

export function buildScannerPipeline(input: {
  exam?: Exam;
  scannedPages: ScannedPageRecord[];
  pagesConfirmed: boolean;
  ocrBusy: boolean;
  uploadError?: string | null;
  uploading?: boolean;
  unresolved: number;
  gradingProgress?: GradingProgress;
  gradingBusy: boolean;
  gradingError?: string;
}): PipelineStage[] {
  const { exam, scannedPages: pages, gradingProgress: progress } = input;
  if (progress)
    return buildGradingRunPipeline({
      progress,
      busy: input.gradingBusy,
      error: input.gradingError,
    });
  const count = pages.length;
  const read = pages.filter((p) => p.ocrStatus === "complete").length;
  const failed = pages.some((p) => p.ocrStatus === "failed");
  const review = { kind: "review_ocr" as const, label: "Review answers" };
  const upload = input.uploading
    ? stage("upload_papers", "processing", "Saving student pages…")
    : input.uploadError
      ? stage("upload_papers", "failed", input.uploadError)
      : count && input.pagesConfirmed
        ? stage("upload_papers", "completed", `${count} pages confirmed`)
        : stage(
            "upload_papers",
            "waiting_teacher",
            count ? "Confirm page order" : "Capture pages or enter answers",
          );
  let extract = stage("extract_match");
  if (input.ocrBusy)
    extract = stage("extract_match", "processing", "Reading page…");
  else if (failed)
    extract = stage(
      "extract_match",
      "failed",
      "Check OCR or enter manually",
      review,
    );
  else if (input.unresolved)
    extract = stage(
      "extract_match",
      "waiting_teacher",
      "Confirm answer mappings",
      review,
    );
  else if (count && read === count)
    extract = stage("extract_match", "completed", "Pages read");
  else if (count)
    extract = stage(
      "extract_match",
      "waiting_teacher",
      "Choose OCR or manual entry",
      review,
    );
  if (count) extract.progress = { current: read, total: count, unit: "pages" };
  const rubric = exam?.approval
    ? stage("verify_rubric", "completed", `Approved v${exam.approval.version}`)
    : exam
      ? stage("verify_rubric", "waiting_teacher", "Check manual exam", {
          kind: "approve_rubric",
          label: "Open exams",
        })
      : stage("verify_rubric", "pending", "Select an exam");
  return [
    upload,
    extract,
    rubric,
    buildGradingRunPipeline({
      busy: input.gradingBusy,
      error: input.gradingError,
    })[3],
    ...resultStages(),
  ];
}

export function buildReviewPipeline({
  submission,
  exam,
  regradingBusy,
  regradingError,
}: {
  submission: StudentSubmission;
  exam?: Exam;
  regradingBusy?: boolean;
  regradingError?: string;
}): PipelineStage[] {
  return [
    stage(
      "upload_papers",
      "completed",
      submission.scannedPages.length
        ? `${submission.scannedPages.length} pages`
        : "Direct answers",
    ),
    stage("extract_match", "completed", "Answers recorded"),
    stage(
      "verify_rubric",
      "completed",
      exam?.approval
        ? `Approved v${exam.approval.version}`
        : "Saved marking rules",
    ),
    regradingBusy
      ? stage("ai_grading", "processing", "Regrading answer…")
      : regradingError
        ? stage("ai_grading", "failed", "Regrading interrupted")
        : stage(
            "ai_grading",
            "completed",
            `${submission.questionResults.length} questions graded`,
          ),
    ...resultStages(submission, true),
  ];
}
