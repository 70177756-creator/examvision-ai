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
  | "completed"
  | "processing"
  | "pending"
  | "waiting_teacher"
  | "failed";

export type PipelineActionKind =
  | "upload_papers"
  | "retry_extract"
  | "approve_rubric"
  | "scan_papers"
  | "review_ocr"
  | "retry_grading"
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

export function formatShortTimestamp(iso?: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Exam Creation & Preparation pipeline (ExamManagerView + ExamDraftView).
 * Strictly derived from persisted DraftView or saved Exam state.
 */
export function buildExamPrepPipeline(input: {
  draft?: DraftView;
  exam?: Exam;
  step?: number;
  busy?: boolean;
  message?: string;
  error?: string;
  dirty?: boolean;
}): PipelineStage[] {
  const { draft, exam, step = 1, busy = false, message = "", error = "", dirty = false } = input;

  // Draft import workflow takes precedence when active
  if (draft) {
    const pages = draft.pages ?? [];
    const totalPages = pages.length;
    const donePages = pages.filter((p) => p.state === "done").length;
    const failedPages = pages.filter((p) => p.state === "failed");
    const runningPages = pages.filter((p) => p.state === "running");
    const isApproved = draft.lifecycle === "approved";
    const approvedAt = formatShortTimestamp(
      (draft as { approvedAt?: string; updatedAt?: string }).approvedAt ||
        (draft as { updatedAt?: string }).updatedAt
    );
    const approvedVersion = (draft as { approvedVersion?: number; version?: number })
      .approvedVersion ?? (draft as { version?: number }).version;

    const uploadStage: PipelineStage =
      totalPages > 0
        ? {
            id: "upload_papers",
            label: "Upload Papers",
            status: "completed",
            statusText: `${totalPages} page${totalPages === 1 ? "" : "s"} uploaded`,
            completedAt: approvedAt,
          }
        : error && step <= 3
        ? {
            id: "upload_papers",
            label: "Upload Papers",
            status: "failed",
            statusText: "Upload failed",
            errorMessage: error,
            action: { label: "Retry Upload", kind: "upload_papers" },
          }
        : busy && step <= 3
        ? {
            id: "upload_papers",
            label: "Upload Papers",
            status: "processing",
            statusText: message || "Uploading document...",
          }
        : {
            id: "upload_papers",
            label: "Upload Papers",
            status: "waiting_teacher",
            statusText: "Awaiting question paper & solution",
          };

    let extractStage: PipelineStage;
    if (totalPages === 0) {
      extractStage = {
        id: "extract_match",
        label: "Extract & Match",
        status: "pending",
        statusText: "Pending",
      };
    } else if (failedPages.length > 0) {
      extractStage = {
        id: "extract_match",
        label: "Extract & Match",
        status: "failed",
        statusText: `${failedPages.length} page${failedPages.length === 1 ? "" : "s"} failed`,
        errorMessage: error || "Page extraction failed. Retry the failed page.",
        progress: { current: donePages, total: totalPages, unit: "pages" },
        action: { label: "Retry Extraction", kind: "retry_extract" },
      };
    } else if (busy && (step === 4 || runningPages.length > 0 || !draft.complete)) {
      extractStage = {
        id: "extract_match",
        label: "Extract & Match",
        status: "processing",
        statusText: message || `Extracting ${donePages} of ${totalPages} pages...`,
        progress: { current: donePages, total: totalPages, unit: "pages" },
      };
    } else if (draft.complete) {
      extractStage = {
        id: "extract_match",
        label: "Extract & Match",
        status: "completed",
        statusText: `${donePages}/${totalPages} pages matched`,
        completedAt: approvedAt,
      };
    } else {
      extractStage = {
        id: "extract_match",
        label: "Extract & Match",
        status: "waiting_teacher",
        statusText: `${donePages}/${totalPages} extracted · Ready to run`,
        progress: { current: donePages, total: totalPages, unit: "pages" },
      };
    }

    let rubricStage: PipelineStage;
    if (!draft.complete) {
      rubricStage = {
        id: "verify_rubric",
        label: "Verify Rubric",
        status: "pending",
        statusText: "Pending",
      };
    } else if (isApproved && !dirty) {
      rubricStage = {
        id: "verify_rubric",
        label: "Verify Rubric",
        status: "completed",
        statusText: approvedVersion ? `Approved v${approvedVersion}` : "Rubric approved",
        completedAt: approvedAt,
      };
    } else if (error && step === 5) {
      rubricStage = {
        id: "verify_rubric",
        label: "Verify Rubric",
        status: "failed",
        statusText: "Rubric validation error",
        errorMessage: error,
      };
    } else {
      rubricStage = {
        id: "verify_rubric",
        label: "Verify Rubric",
        status: "waiting_teacher",
        statusText: dirty ? "Unsaved rubric edits" : "Awaiting teacher approval",
        action: { label: "Approve Rubric", kind: "approve_rubric" },
      };
    }

    return [
      uploadStage,
      extractStage,
      rubricStage,
      {
        id: "ai_grading",
        label: "AI Grading",
        status: isApproved ? "waiting_teacher" : "pending",
        statusText: isApproved ? "Ready to scan & grade" : "Pending",
        action: isApproved ? { label: "Scan Papers", kind: "scan_papers" } : undefined,
      },
      {
        id: "teacher_review",
        label: "Teacher Review",
        status: "pending",
        statusText: "Pending",
      },
      {
        id: "final_results",
        label: "Final Results",
        status: "pending",
        statusText: "Pending",
      },
    ];
  }

  // Manual exam management state (ExamManagerView)
  const hasExam = Boolean(exam && exam.questions.length > 0);
  const hasApproval = Boolean(exam?.approval);

  return [
    {
      id: "upload_papers",
      label: "Upload Papers",
      status: hasExam ? "completed" : "waiting_teacher",
      statusText: hasExam
        ? `${exam!.questions.length} question${exam!.questions.length === 1 ? "" : "s"} configured`
        : "Import or add exam questions",
      completedAt: hasExam ? formatShortTimestamp(exam!.createdAt) : undefined,
      action: hasExam ? undefined : { label: "Import PDF/Image", kind: "upload_papers" },
    },
    {
      id: "extract_match",
      label: "Extract & Match",
      status: hasExam ? "completed" : "pending",
      statusText: hasExam ? "Questions & solutions linked" : "Pending",
      completedAt: hasExam ? formatShortTimestamp(exam!.createdAt) : undefined,
    },
    {
      id: "verify_rubric",
      label: "Verify Rubric",
      status: hasApproval ? "completed" : hasExam ? "waiting_teacher" : "pending",
      statusText: hasApproval
        ? `Approved v${exam!.approval!.version}`
        : hasExam
        ? "Draft rubric · Review criteria"
        : "Pending",
      completedAt: hasApproval ? formatShortTimestamp(exam!.createdAt) : undefined,
    },
    {
      id: "ai_grading",
      label: "AI Grading",
      status: hasApproval ? "waiting_teacher" : "pending",
      statusText: hasApproval ? "Ready to scan student sheets" : "Pending",
      action: hasApproval ? { label: "Scan Papers", kind: "scan_papers" } : undefined,
    },
    {
      id: "teacher_review",
      label: "Teacher Review",
      status: "pending",
      statusText: "Pending",
    },
    {
      id: "final_results",
      label: "Final Results",
      status: "pending",
      statusText: "Pending",
    },
  ];
}

/**
 * Scan & Grade workspace pipeline (LiveScannerView).
 * Strictly derived from persisted scannedPages, OCR statuses, and live grading runs.
 */
export function buildScannerPipeline(input: {
  exam?: Exam;
  scannedPages: ScannedPageRecord[];
  pagesConfirmed: boolean;
  ocrBusy: boolean;
  uploadError?: string | null;
  gradingProgress?: GradingProgress;
  gradingBusy: boolean;
  gradingError?: string;
  completedSubmission?: StudentSubmission | null;
}): PipelineStage[] {
  const {
    exam,
    scannedPages,
    pagesConfirmed,
    ocrBusy,
    uploadError,
    gradingProgress,
    gradingBusy,
    gradingError,
    completedSubmission,
  } = input;

  const pageCount = scannedPages.length;
  const hasDuplicates = scannedPages.some((p) => Boolean(p.duplicateWarning));
  const ocrCompleteCount = scannedPages.filter((p) => p.ocrStatus === "complete").length;
  const ocrFailedCount = scannedPages.filter((p) => p.ocrStatus === "failed").length;
  const ocrProcessingCount = scannedPages.filter((p) => p.ocrStatus === "processing").length;
  const ocrUncertainCount = scannedPages.filter(
    (p) => p.needsHumanReview || p.ocrStatus === "stale"
  ).length;
  const lastCapturedAt = pageCount
    ? formatShortTimestamp(scannedPages[pageCount - 1].capturedAt)
    : undefined;

  // 1. Upload Papers
  const uploadStage: PipelineStage = uploadError
    ? {
        id: "upload_papers",
        label: "Upload Papers",
        status: "failed",
        statusText: "Capture or upload failed",
        errorMessage: uploadError,
        action: { label: "Retry Capture", kind: "upload_papers" },
      }
    : pageCount > 0 && pagesConfirmed
    ? {
        id: "upload_papers",
        label: "Upload Papers",
        status: "completed",
        statusText: `${pageCount} page${pageCount === 1 ? "" : "s"} confirmed`,
        completedAt: lastCapturedAt,
      }
    : pageCount > 0
    ? {
        id: "upload_papers",
        label: "Upload Papers",
        status: "waiting_teacher",
        statusText: hasDuplicates
          ? `${pageCount} pages · Duplicate warning`
          : `${pageCount} page${pageCount === 1 ? "" : "s"} captured · Confirm order`,
        progress: { current: pageCount, total: pageCount, unit: "pages" },
      }
    : {
        id: "upload_papers",
        label: "Upload Papers",
        status: "waiting_teacher",
        statusText: "Capture or upload student pages",
      };

  // 2. Extract & Match
  let extractStage: PipelineStage;
  if (pageCount === 0) {
    extractStage = {
      id: "extract_match",
      label: "Extract & Match",
      status: "pending",
      statusText: "Pending",
    };
  } else if (ocrBusy || ocrProcessingCount > 0) {
    extractStage = {
      id: "extract_match",
      label: "Extract & Match",
      status: "processing",
      statusText: "Extracting handwritten answers...",
      progress: { current: ocrCompleteCount, total: pageCount, unit: "pages" },
    };
  } else if (ocrFailedCount > 0) {
    extractStage = {
      id: "extract_match",
      label: "Extract & Match",
      status: "failed",
      statusText: `${ocrFailedCount} page OCR failed`,
      errorMessage: "OCR failed on one or more pages. Retry OCR or enter answers manually.",
      progress: { current: ocrCompleteCount, total: pageCount, unit: "pages" },
      action: { label: "Review OCR", kind: "review_ocr" },
    };
  } else if (ocrCompleteCount === pageCount && pageCount > 0) {
    extractStage = ocrUncertainCount > 0
      ? {
          id: "extract_match",
          label: "Extract & Match",
          status: "waiting_teacher",
          statusText: `${ocrUncertainCount} page${ocrUncertainCount === 1 ? "" : "s"} flagged for check`,
          progress: { current: ocrCompleteCount, total: pageCount, unit: "pages" },
          action: { label: "Verify Mapped Answers", kind: "review_ocr" },
        }
      : {
          id: "extract_match",
          label: "Extract & Match",
          status: "completed",
          statusText: `${ocrCompleteCount}/${pageCount} pages extracted`,
          completedAt: lastCapturedAt,
        };
  } else {
    extractStage = {
      id: "extract_match",
      label: "Extract & Match",
      status: "waiting_teacher",
      statusText: "Awaiting teacher OCR consent or manual entry",
      progress: { current: ocrCompleteCount, total: pageCount, unit: "pages" },
    };
  }

  // 3. Verify Rubric
  const rubricStage: PipelineStage = exam?.approval
    ? {
        id: "verify_rubric",
        label: "Verify Rubric",
        status: "completed",
        statusText: `Approved v${exam.approval.version}`,
        completedAt: formatShortTimestamp(exam.createdAt),
      }
    : exam
    ? {
        id: "verify_rubric",
        label: "Verify Rubric",
        status: "waiting_teacher",
        statusText: "Unapproved draft rubric",
        action: { label: "Approve Rubric", kind: "approve_rubric" },
      }
    : {
        id: "verify_rubric",
        label: "Verify Rubric",
        status: "pending",
        statusText: "Select an exam",
      };

  // 4. AI Grading
  const totalItems = gradingProgress?.items.length ?? 0;
  const scoredItems = gradingProgress?.items.filter((i) => Boolean(i.result)).length ?? 0;
  const failedItems = gradingProgress?.items.filter((i) => i.state === "failed").length ?? 0;
  const reviewItems = gradingProgress?.items.filter((i) => i.state === "review").length ?? 0;

  let aiStage: PipelineStage;
  if (completedSubmission) {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "completed",
      statusText: `${completedSubmission.questionResults.length} questions evaluated`,
      completedAt: formatShortTimestamp(completedSubmission.submittedAt),
    };
  } else if (gradingError) {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "failed",
      statusText: "Grading paused",
      errorMessage: gradingError,
      progress: totalItems > 0 ? { current: scoredItems, total: totalItems, unit: "Qs" } : undefined,
      action: { label: "Resume Grading", kind: "resume_grading" },
    };
  } else if (failedItems > 0) {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "failed",
      statusText: `${failedItems} question${failedItems === 1 ? "" : "s"} failed`,
      errorMessage: "One or more questions could not be graded. Retry or assign teacher marks.",
      progress: { current: scoredItems, total: totalItems, unit: "Qs" },
      action: { label: "Retry Grading", kind: "retry_grading" },
    };
  } else if (gradingBusy || (gradingProgress && !gradingProgress.isComplete && reviewItems === 0)) {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "processing",
      statusText:
        totalItems > 0
          ? `Grading ${scoredItems} of ${totalItems} questions...`
          : "Evaluating with NVIDIA LLM...",
      progress: totalItems > 0 ? { current: scoredItems, total: totalItems, unit: "Qs" } : undefined,
    };
  } else if (reviewItems > 0) {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "waiting_teacher",
      statusText: `${scoredItems}/${totalItems} scored · ${reviewItems} need teacher mark`,
      progress: { current: scoredItems, total: totalItems, unit: "Qs" },
    };
  } else {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "pending",
      statusText: "Pending",
    };
  }

  // 5. Teacher Review & 6. Final Results
  const isApproved = completedSubmission?.reviewStatus === "teacher_approved";
  const teacherReviewStage: PipelineStage = completedSubmission
    ? isApproved
      ? {
          id: "teacher_review",
          label: "Teacher Review",
          status: "completed",
          statusText: "Teacher approved",
          completedAt: formatShortTimestamp(completedSubmission.submittedAt),
        }
      : {
          id: "teacher_review",
          label: "Teacher Review",
          status: "waiting_teacher",
          statusText: completedSubmission.needsHumanReview
            ? "Flagged items awaiting review"
            : "Awaiting final teacher approval",
          action: { label: "Open Review", kind: "approve_paper" },
        }
    : {
        id: "teacher_review",
        label: "Teacher Review",
        status: "pending",
        statusText: "Pending",
      };

  const finalResultsStage: PipelineStage = isApproved
    ? {
        id: "final_results",
        label: "Final Results",
        status: "completed",
        statusText: `${completedSubmission!.totalAwarded}/${completedSubmission!.totalMax} finalized`,
        completedAt: formatShortTimestamp(completedSubmission!.submittedAt),
        action: { label: "View Reports", kind: "open_results" },
      }
    : {
        id: "final_results",
        label: "Final Results",
        status: "pending",
        statusText: "Pending",
      };

  return [
    uploadStage,
    extractStage,
    rubricStage,
    aiStage,
    teacherReviewStage,
    finalResultsStage,
  ];
}

/**
 * Per-paper active GradingProgress panel pipeline (GradingProgress.tsx).
 */
export function buildGradingRunPipeline(input: {
  progress?: GradingProgress;
  busy: boolean;
  error?: string;
}): PipelineStage[] {
  const { progress, busy, error } = input;
  const total = progress?.items.length ?? 0;
  const scored = progress?.items.filter((i) => Boolean(i.result)).length ?? 0;
  const failed = progress?.items.filter((i) => i.state === "failed").length ?? 0;
  const needsTeacher = progress?.items.filter((i) => i.state === "review").length ?? 0;
  const isComplete = Boolean(progress?.isComplete && progress?.submission);

  let aiStage: PipelineStage;
  if (isComplete) {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "completed",
      statusText: `${scored}/${total} questions scored`,
      completedAt: formatShortTimestamp(progress?.submission?.submittedAt),
    };
  } else if (error) {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "failed",
      statusText: "Grading interrupted",
      errorMessage: error,
      progress: total > 0 ? { current: scored, total, unit: "Qs" } : undefined,
      action: { label: "Resume Grading", kind: "resume_grading" },
    };
  } else if (failed > 0) {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "failed",
      statusText: `${failed} question${failed === 1 ? "" : "s"} failed`,
      errorMessage: "Provider timeout or validation failure. Retry or enter teacher marks below.",
      progress: { current: scored, total, unit: "Qs" },
      action: { label: "Retry", kind: "retry_grading" },
    };
  } else if (needsTeacher > 0 && !busy) {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "waiting_teacher",
      statusText: `${needsTeacher} question${needsTeacher === 1 ? "" : "s"} need teacher mark`,
      progress: { current: scored, total, unit: "Qs" },
    };
  } else {
    aiStage = {
      id: "ai_grading",
      label: "AI Grading",
      status: "processing",
      statusText: total > 0 ? `Scoring ${scored} of ${total} questions...` : "Preparing grading run...",
      progress: total > 0 ? { current: scored, total, unit: "Qs" } : undefined,
    };
  }

  return [
    {
      id: "upload_papers",
      label: "Upload Papers",
      status: "completed",
      statusText: progress?.scannedPages.length
        ? `${progress.scannedPages.length} page${progress.scannedPages.length === 1 ? "" : "s"} saved`
        : "Submission saved",
    },
    {
      id: "extract_match",
      label: "Extract & Match",
      status: "completed",
      statusText: "Answers mapped",
    },
    {
      id: "verify_rubric",
      label: "Verify Rubric",
      status: "completed",
      statusText: "Approved rubric locked",
    },
    aiStage,
    {
      id: "teacher_review",
      label: "Teacher Review",
      status: isComplete ? "waiting_teacher" : "pending",
      statusText: isComplete ? "Ready for teacher sign-off" : "Pending",
    },
    {
      id: "final_results",
      label: "Final Results",
      status: "pending",
      statusText: "Pending",
    },
  ];
}

/**
 * Review workflow pipeline (ReviewQueueView.tsx).
 * Strictly derived from persisted StudentSubmission + Exam + active regrade state.
 */
export function buildReviewPipeline(input: {
  submission: StudentSubmission;
  exam?: Exam;
  regradingBusy?: boolean;
  regradingError?: string;
}): PipelineStage[] {
  const { submission, exam, regradingBusy = false, regradingError = "" } = input;
  const submittedAt = formatShortTimestamp(submission.submittedAt);
  const isApproved = submission.reviewStatus === "teacher_approved";
  const flaggedCount = submission.questionResults.filter((q) => q.needsHumanReview).length;

  const aiStage: PipelineStage = regradingError
    ? {
        id: "ai_grading",
        label: "AI Grading",
        status: "failed",
        statusText: "Regrading failed",
        errorMessage: regradingError,
        action: { label: "Retry", kind: "retry_grading" },
      }
    : regradingBusy
    ? {
        id: "ai_grading",
        label: "AI Grading",
        status: "processing",
        statusText: "Re-evaluating edited answer...",
      }
    : {
        id: "ai_grading",
        label: "AI Grading",
        status: "completed",
        statusText: `${submission.questionResults.length} questions graded`,
        completedAt: submittedAt,
      };

  const reviewStage: PipelineStage = isApproved
    ? {
        id: "teacher_review",
        label: "Teacher Review",
        status: "completed",
        statusText: "Approved by teacher",
        completedAt: submittedAt,
      }
    : {
        id: "teacher_review",
        label: "Teacher Review",
        status: "waiting_teacher",
        statusText:
          flaggedCount > 0
            ? `${flaggedCount} question${flaggedCount === 1 ? "" : "s"} flagged`
            : "Awaiting final approval",
        action: { label: "Approve Final Score", kind: "approve_paper" },
      };

  const finalStage: PipelineStage = isApproved
    ? {
        id: "final_results",
        label: "Final Results",
        status: "completed",
        statusText: `${submission.totalAwarded}/${submission.totalMax} (${submission.percentage}%)`,
        completedAt: submittedAt,
        action: { label: "Open Reports", kind: "open_results" },
      }
    : {
        id: "final_results",
        label: "Final Results",
        status: "pending",
        statusText: "Pending approval",
      };

  return [
    {
      id: "upload_papers",
      label: "Upload Papers",
      status: "completed",
      statusText: submission.scannedPages.length
        ? `${submission.scannedPages.length} page${submission.scannedPages.length === 1 ? "" : "s"}`
        : "Paper recorded",
      completedAt: submittedAt,
    },
    {
      id: "extract_match",
      label: "Extract & Match",
      status: "completed",
      statusText: "Answers mapped",
      completedAt: submittedAt,
    },
    {
      id: "verify_rubric",
      label: "Verify Rubric",
      status: "completed",
      statusText: exam?.approval ? `Approved v${exam.approval.version}` : "Rubric applied",
      completedAt: formatShortTimestamp(exam?.createdAt),
    },
    aiStage,
    reviewStage,
    finalStage,
  ];
}
