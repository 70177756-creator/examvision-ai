"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { combineConfirmedSegments, type OcrAnswerSegment } from "@/lib/answerMapping";
import { postFormWithProgress } from "@/lib/scannerCore.mjs";
import type { Exam, GradingProgress, ScannedPageRecord, StudentSubmission } from "@/types/exam";

export type BatchStudentSlotStatus =
  | "uploading"
  | "uploaded"
  | "extracting_ocr"
  | "grading"
  | "completed"
  | "failed";

export interface BatchStudentSlot {
  slotId: string;
  tempId: string;
  fileName: string;
  fileBytes: number;
  mimeType: string;
  sha256: string;
  studentName: string;
  rollNumber: string;
  studentId: string;
  uploadProgress: number;
  status: BatchStudentSlotStatus;
  statusDetail: string;
  errorMessage?: string;
  pages: ScannedPageRecord[];
  answers: Record<
    string,
    {
      text: string;
      ocrConfidence?: number;
      sourcePageIds?: string[];
      sourceSegmentIds?: string[];
    }
  >;
  runId?: string;
  runRevision?: number;
  scoredQuestions?: number;
  totalQuestions?: number;
  submissionId?: string;
}

const ALLOWED_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

async function computeFileSha256(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const hash = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export function BatchStudentGrader({ exam }: { exam: Exam }) {
  const {
    currentUser,
    submissions,
    addSubmissionLocal,
    setActiveSection,
    setSelectedReviewId,
    setQuota,
    notify,
  } = useExamVision();

  const storageKey = `examvision-batch-v1:${currentUser?.id ?? "anon"}:${exam.id}`;
  const [slots, setSlots] = useState<BatchStudentSlot[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [ocrConsent, setOcrConsent] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceSlotId, setReplaceSlotId] = useState<string | null>(null);

  // Hydrate persisted multi-student batch slots on mount / exam switch
  useEffect(() => {
    setHydrated(false);
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as BatchStudentSlot[];
        if (Array.isArray(parsed)) {
          setSlots(
            parsed.map((s) =>
              s.status === "uploading" || s.status === "extracting_ocr" || s.status === "grading"
                ? {
                    ...s,
                    status: s.pages.length ? "uploaded" : "failed",
                    statusDetail: s.runId
                      ? "Interrupted — click Retry to resume saved grading run"
                      : s.pages.length
                      ? "Uploaded — ready to extract & grade"
                      : "Upload interrupted — replace file",
                  }
                : s,
            ),
          );
        } else {
          setSlots([]);
        }
      } else {
        setSlots([]);
      }
    } catch {
      setSlots([]);
    }
    setHydrated(true);
  }, [storageKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(slots));
    } catch {}
  }, [slots, storageKey, hydrated]);

  const updateSlot = useCallback(
    (slotId: string, patch: Partial<BatchStudentSlot>) => {
      setSlots((prev) =>
        prev.map((s) => (s.slotId === slotId ? { ...s, ...patch } : s)),
      );
    },
    [],
  );

  const uploadSingleStudentFile = useCallback(
    async (file: File, targetSlotId: string) => {
      const reqId = crypto.randomUUID();
      const form = new FormData();
      form.append("file", file);
      form.append("pageNumber", "1");

      try {
        const response = (await postFormWithProgress(
          form,
          (pct: number) => {
            updateSlot(targetSlotId, {
              uploadProgress: pct,
              statusDetail: `Uploading (${pct}%)...`,
            });
          },
          undefined,
          reqId,
        )) as {
          ok: boolean;
          status: number;
          data?: {
            pages?: ScannedPageRecord[];
            error?: string;
            quota?: Parameters<typeof setQuota>[0];
            quotaExceeded?: boolean;
          };
        };

        if (response.data?.quota) {
          setQuota(response.data.quota);
        }
        if (!response.ok || !response.data?.pages?.length) {
          updateSlot(targetSlotId, {
            status: "failed",
            errorMessage:
              response.data?.error || `Upload failed (HTTP ${response.status})`,
            statusDetail: "Upload failed",
          });
          return;
        }
        updateSlot(targetSlotId, {
          pages: response.data.pages,
          uploadProgress: 100,
          status: "uploaded",
          errorMessage: undefined,
          statusDetail: `${response.data.pages.length} page${
            response.data.pages.length === 1 ? "" : "s"
          } stored privately`,
        });
      } catch (err) {
        updateSlot(targetSlotId, {
          status: "failed",
          errorMessage:
            err instanceof Error ? err.message : "Network error during upload",
          statusDetail: "Upload failed",
        });
      }
    },
    [setQuota, updateSlot],
  );

  const handleFilesSelected = async (
    fileList: FileList | null,
    replacingSlotId?: string | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);

    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      const mime = file.type.toLowerCase();
      const extOk = /\.(pdf|jpe?g|png|webp)$/i.test(file.name);
      if (!ALLOWED_MIMES.has(mime) && !extOk) {
        notify(`Unsupported format for ${file.name}. Use PDF, JPG, PNG, or WebP.`);
        continue;
      }
      if (file.size === 0) {
        notify(`${file.name} is empty.`);
        continue;
      }

      const sha256 = await computeFileSha256(file);
      const duplicateInSlots = slots.find(
        (s) => s.sha256 === sha256 && s.slotId !== replacingSlotId,
      );
      const duplicateInSubmissions = submissions.find(
        (sub) =>
          sub.examId === exam.id &&
          sub.scannedPages.some((p) => p.duplicateFingerprint?.sha256 === sha256),
      );
      if (duplicateInSlots || duplicateInSubmissions) {
        notify(
          `Duplicate student paper prevented: ${file.name} matches an existing upload.`,
        );
        continue;
      }

      if (replacingSlotId) {
        updateSlot(replacingSlotId, {
          fileName: file.name,
          fileBytes: file.size,
          mimeType: file.type || "application/octet-stream",
          sha256,
          uploadProgress: 0,
          status: "uploading",
          statusDetail: "Uploading replacement...",
          errorMessage: undefined,
          pages: [],
          answers: {},
          runId: undefined,
          runRevision: undefined,
          submissionId: undefined,
        });
        await uploadSingleStudentFile(file, replacingSlotId);
        setReplaceSlotId(null);
        return;
      }

      const slotId = crypto.randomUUID();
      const nextNum = slots.length + idx + 1;
      const tempId = `TEMP-SUB-${String(nextNum).padStart(3, "0")}`;
      const cleanBaseName = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();

      const newSlot: BatchStudentSlot = {
        slotId,
        tempId,
        fileName: file.name,
        fileBytes: file.size,
        mimeType: file.type || "application/octet-stream",
        sha256,
        studentName: "",
        rollNumber: "",
        studentId: "",
        uploadProgress: 0,
        status: "uploading",
        statusDetail: "Queued for private upload...",
        pages: [],
        answers: {},
      };
      void cleanBaseName;

      setSlots((prev) => [...prev, newSlot]);
      await uploadSingleStudentFile(file, slotId);
    }
  };

  const gradeSingleSlot = async (slot: BatchStudentSlot) => {
    if (!slot.pages.length) return;
    if (!ocrConsent) {
      notify("Confirm Vision OCR & AI grading consent before grading student papers.");
      return;
    }

    try {
      let currentAnswers = { ...slot.answers };
      let currentPages = [...slot.pages];

      // Step 1: Extract & map answers via Vision OCR if not already extracted
      if (Object.keys(currentAnswers).length === 0 && !slot.runId) {
        updateSlot(slot.slotId, {
          status: "extracting_ocr",
          errorMessage: undefined,
          statusDetail: `Extracting answers from ${currentPages.length} page(s)...`,
        });

        const allConfirmedSegments: OcrAnswerSegment[] = [];
        for (let pIdx = 0; pIdx < currentPages.length; pIdx++) {
          const pg = currentPages[pIdx];
          const ocrRes = await fetch(`/api/scan/pages/${pg.id}/ocr`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ examId: exam.id }),
          });
          const ocrData = await ocrRes.json().catch(() => ({}));
          if (!ocrRes.ok) {
            throw new Error(
              ocrData?.error || `OCR failed on page ${pIdx + 1} (HTTP ${ocrRes.status})`,
            );
          }

          const rawSegments: OcrAnswerSegment[] = Array.isArray(ocrData?.ocr?.segments)
            ? ocrData.ocr.segments
            : [];

          // Never invent unreadable or uncertain student answers; block automatic dispatch if unresolved
          const normalizedSegments: OcrAnswerSegment[] = rawSegments.map((seg) => {
            if (seg.questionId && seg.mappingStatus === "mapped") {
              return seg;
            }
            const qNumClean = String(seg.questionNumber ?? "")
              .replace(/^(?:question|ques|q|answer|ans)\s*[.#:-]?\s*/i, "")
              .trim();
            const matchedMatches = qNumClean
              ? exam.questions.filter(
                  (eq) =>
                    String(eq.sourceNumber?.[1] ?? eq.number) === qNumClean ||
                    String(eq.number) === qNumClean,
                )
              : [];
            if (matchedMatches.length === 1) {
              return {
                ...seg,
                questionId: matchedMatches[0].id,
                mappingStatus: "mapped",
                candidateQuestionIds: [matchedMatches[0].id],
              };
            }
            return seg;
          });

          const blockingSegments = normalizedSegments.filter(
            (s) =>
              !s.crossedOut &&
              (s.unreadable || s.uncertain || s.mappingStatus !== "mapped" || !s.questionId),
          );
          if (blockingSegments.length > 0) {
            throw new Error(
              `Page ${pIdx + 1} has ${blockingSegments.length} unreadable, uncertain, or unmapped handwriting segment(s). Open Single-Paper Review to confirm transcription without guessing.`,
            );
          }

          const mappedOnly = normalizedSegments.filter(
            (s) => s.questionId && s.mappingStatus === "mapped",
          );
          if (mappedOnly.length > 0) {
            const ansGet = await fetch(`/api/scan/pages/${pg.id}/answers`, {
              cache: "no-store",
            });
            const ansMeta = await ansGet.json().catch(() => ({ revision: 0 }));
            const putRes = await fetch(`/api/scan/pages/${pg.id}/answers`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                examId: exam.id,
                revision: ansMeta?.revision ?? 0,
                segments: mappedOnly,
              }),
            });
            if (putRes.ok) {
              allConfirmedSegments.push(...mappedOnly);
            }
          }
          currentPages[pIdx] = { ...pg, ocrStatus: "complete" };
        }

        const combined = combineConfirmedSegments(allConfirmedSegments);
        currentAnswers = {};
        for (const q of exam.questions) {
          const text = combined.answers[q.id] ?? "";
          const qSegs = allConfirmedSegments.filter(
            (s) => !s.crossedOut && s.questionId === q.id,
          );
          const avgConf =
            qSegs.length > 0
              ? qSegs.reduce((acc, s) => acc + (s.confidence ?? 0.85), 0) /
                qSegs.length
              : undefined;
          currentAnswers[q.id] = {
            text,
            ...(avgConf !== undefined ? { ocrConfidence: Number(avgConf.toFixed(3)) } : {}),
            ...(qSegs.length > 0
              ? {
                  sourcePageIds: [...new Set(qSegs.map((s) => s.pageId))],
                  sourceSegmentIds: qSegs.map((s) => s.segmentId),
                }
              : {}),
          };
        }
        updateSlot(slot.slotId, {
          pages: currentPages,
          answers: currentAnswers,
        });
      }

      // Step 2: Grade step-by-step against the locked approved rubric
      updateSlot(slot.slotId, {
        status: "grading",
        errorMessage: undefined,
        statusDetail: `Grading with Approved Rubric v${exam.approval?.version ?? 1}...`,
      });

      const effectiveName = slot.studentName.trim() || `Candidate (${slot.tempId})`;
      const effectiveRoll =
        slot.rollNumber.trim() || slot.studentId.trim() || slot.tempId;

      const sendGrade = async (payload: Record<string, unknown>): Promise<GradingProgress> => {
        const res = await fetch("/api/grade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            data?.error || `Grading request paused (HTTP ${res.status}). Retry to resume.`,
          );
        }
        return data as GradingProgress;
      };

      let progress: GradingProgress = slot.runId
        ? await sendGrade({ runId: slot.runId, mode: "status" })
        : await sendGrade({
            examId: exam.id,
            studentName: effectiveName,
            rollNumber: effectiveRoll,
            scannedPages: currentPages,
            answers: currentAnswers,
          });

      while (!progress.isComplete) {
        const scored = progress.items.filter((i) => Boolean(i.result)).length;
        updateSlot(slot.slotId, {
          runId: progress.runId,
          runRevision: progress.revision,
          scoredQuestions: scored,
          totalQuestions: progress.items.length,
          statusDetail: `Scored ${scored} of ${progress.items.length} questions...`,
        });

        const nextPending = progress.items.find((i) => i.state === "pending");
        const retryableFailed = progress.items.find((i) => i.state === "failed");
        if (!nextPending && !retryableFailed && !progress.items.every((i) => i.result)) {
          // A question requires manual mark or is still running
          const reviewItem = progress.items.find((i) => i.state === "review");
          if (reviewItem) {
            // Assign 0 provisional mark flagged for mandatory teacher review so paper enters Approval Queue
            progress = await sendGrade({
              runId: progress.runId,
              revision: progress.revision,
              questionId: reviewItem.question.id,
              mode: "manual",
              marks: 0,
            });
            continue;
          }
          break;
        }

        const target = nextPending ?? retryableFailed;
        const prevRev = progress.revision;
        progress = await sendGrade({
          runId: progress.runId,
          revision: progress.revision,
          questionId: target?.question.id,
          mode: retryableFailed && !nextPending ? "retry" : target ? "step" : "finish",
        });
        if (progress.revision === prevRev && !progress.isComplete) break;
      }

      if (progress.isComplete && progress.submission) {
        const sub: StudentSubmission = progress.submission;
        addSubmissionLocal(sub);
        updateSlot(slot.slotId, {
          status: "completed",
          submissionId: sub.id,
          scoredQuestions: progress.items.length,
          totalQuestions: progress.items.length,
          statusDetail: "Sent to Review Queue (final grade hidden until approved)",
        });
        notify(`${effectiveName} graded and queued for teacher approval.`);
      } else {
        updateSlot(slot.slotId, {
          status: "failed",
          runId: progress.runId,
          runRevision: progress.revision,
          errorMessage: "Grading paused before completion. Click Retry to resume saved progress.",
          statusDetail: "Paused — partial progress preserved",
        });
      }
    } catch (err) {
      updateSlot(slot.slotId, {
        status: "failed",
        errorMessage:
          err instanceof Error ? err.message : "Grading interrupted. Retry to resume.",
        statusDetail: "Failed — progress preserved",
      });
    }
  };

  const handleGradeAll = async () => {
    if (!ocrConsent) {
      notify("Please confirm OCR & AI grading consent first.");
      return;
    }
    setBatchRunning(true);
    try {
      const targets = slots.filter(
        (s) => (s.status === "uploaded" || s.status === "failed") && s.pages.length > 0,
      );
      for (const slot of targets) {
        await gradeSingleSlot(slot);
      }
    } finally {
      setBatchRunning(false);
    }
  };

  const readyOrFailedCount = slots.filter(
    (s) => (s.status === "uploaded" || s.status === "failed") && s.pages.length > 0,
  ).length;
  const completedCount = slots.filter((s) => s.status === "completed").length;

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-saas-card flex flex-col gap-4">
      {/* Locked Approved Rubric Header — Never asks for Question Paper or Official Solution again */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-headline text-base font-bold text-slate-900">
              Batch Student Paper Upload &amp; Grading
            </h3>
            {exam.approval ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" />
                Approved Rubric v{exam.approval.version} Locked
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                Draft Exam
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600">
            Upload one or multiple student answer sheets (PDF, JPG, PNG, WebP). Every student paper is evaluated automatically against{" "}
            <strong>{exam.title}</strong> without re-uploading the question paper or official solution.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,application/pdf,image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              void handleFilesSelected(e.target.files, null);
              e.target.value = "";
            }}
          />
          <input
            ref={replaceInputRef}
            type="file"
            accept=".pdf,application/pdf,image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              void handleFilesSelected(e.target.files, replaceSlotId);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={batchRunning}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold shadow-sm"
          >
            <FileUp className="w-4 h-4" />
            <span>Upload Student Papers</span>
          </button>
          {completedCount > 0 && (
            <button
              type="button"
              onClick={() => setActiveSection("grading-review")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>Open Review Queue ({completedCount})</span>
            </button>
          )}
        </div>
      </div>

      {exam.approval && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 border border-slate-200/80 px-3.5 py-2 text-xs text-slate-700">
          <span>
            Reusing locked rubric <strong>v{exam.approval.version}</strong>{" "}
            <span className="font-mono text-[11px] text-slate-500">
              ({exam.approval.digest.slice(0, 12)})
            </span>{" "}
            &middot; {exam.questions.length} questions &middot; {exam.totalMarks} marks
          </span>
          <div className="flex flex-wrap items-center gap-3">
            {exam.approval.questionPaperDocumentId && (
              <a
                href={`/api/files/${exam.approval.questionPaperDocumentId}`}
                target="_blank"
                rel="noreferrer"
                className="underline font-medium text-blue-700"
              >
                Question Paper
              </a>
            )}
            {exam.approval.officialSolutionDocumentId && (
              <a
                href={`/api/files/${exam.approval.officialSolutionDocumentId}`}
                target="_blank"
                rel="noreferrer"
                className="underline font-medium text-blue-700"
              >
                Official Solution
              </a>
            )}
          </div>
        </div>
      )}

      {slots.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-indigo-50/60 border border-indigo-200/80 px-3.5 py-2.5 text-xs">
            <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={ocrConsent}
                onChange={(e) => setOcrConsent(e.target.checked)}
                className="w-4 h-4 accent-indigo-600 rounded"
              />
              <span>
                I confirm visible personal headers were checked and authorize NVIDIA Vision OCR &amp; LLM rubric grading for these student papers.
              </span>
            </label>

            <button
              type="button"
              disabled={batchRunning || readyOrFailedCount === 0 || !ocrConsent}
              onClick={() => void handleGradeAll()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold shadow-sm shrink-0"
            >
              {batchRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {batchRunning
                  ? "Grading Batch..."
                  : `Grade All Ready Papers (${readyOrFailedCount})`}
              </span>
            </button>
          </div>

          <div className="divide-y divide-slate-200 rounded-md border border-slate-200 overflow-hidden">
            {slots.map((slot) => {
              const lockedBeforeGrade =
                slot.status === "uploading" ||
                slot.status === "extracting_ocr" ||
                slot.status === "grading" ||
                slot.status === "completed";

              return (
                <div
                  key={slot.slotId}
                  className="p-3.5 bg-white flex flex-col gap-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {slot.fileName}{" "}
                          <span className="font-mono text-xs font-normal text-slate-500">
                            ({Math.max(1, Math.ceil(slot.fileBytes / 1024))} KB ·{" "}
                            {slot.pages.length || "?"} page
                            {slot.pages.length === 1 ? "" : "s"} · ID {slot.tempId})
                          </span>
                        </p>
                        <p className="text-xs text-slate-600">{slot.statusDetail}</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {slot.status === "uploading" && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          {slot.uploadProgress}%
                        </span>
                      )}
                      {slot.status === "completed" && (
                        <button
                          type="button"
                          onClick={() => {
                            if (slot.submissionId) setSelectedReviewId(slot.submissionId);
                            setActiveSection("grading-review");
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Review in Queue</span>
                        </button>
                      )}
                      {(slot.status === "uploaded" || slot.status === "failed") &&
                        slot.pages.length > 0 && (
                          <button
                            type="button"
                            disabled={batchRunning || !ocrConsent}
                            onClick={() => void gradeSingleSlot(slot)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                          >
                            {slot.status === "failed" ? (
                              <RefreshCw className="w-3.5 h-3.5" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {slot.status === "failed" ? "Retry" : "Grade Paper"}
                            </span>
                          </button>
                        )}
                      {!lockedBeforeGrade && !slot.runId && (
                        <button
                          type="button"
                          disabled={batchRunning}
                          onClick={() => {
                            setReplaceSlotId(slot.slotId);
                            replaceInputRef.current?.click();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Replace</span>
                        </button>
                      )}
                      {slot.status !== "grading" &&
                        slot.status !== "extracting_ocr" &&
                        slot.status !== "uploading" && (
                          <button
                            type="button"
                            disabled={batchRunning}
                            onClick={() =>
                              setSlots((prev) =>
                                prev.filter((x) => x.slotId !== slot.slotId),
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                    </div>
                  </div>

                  {slot.status === "uploading" && (
                    <progress
                      className="w-full h-1.5 accent-blue-600"
                      max={100}
                      value={slot.uploadProgress}
                    />
                  )}

                  {slot.errorMessage && (
                    <p
                      role="alert"
                      className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2.5 py-1.5 flex items-center gap-1.5"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{slot.errorMessage}</span>
                    </p>
                  )}

                  {/* Optional Student Identity Inputs */}
                  {slot.status !== "completed" && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        disabled={lockedBeforeGrade}
                        value={slot.studentName}
                        onChange={(e) =>
                          updateSlot(slot.slotId, { studentName: e.target.value })
                        }
                        placeholder={`Student name (optional · default ${slot.tempId})`}
                        className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                      />
                      <input
                        type="text"
                        disabled={lockedBeforeGrade}
                        value={slot.rollNumber}
                        onChange={(e) =>
                          updateSlot(slot.slotId, { rollNumber: e.target.value })
                        }
                        placeholder="Roll number (optional)"
                        className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                      />
                      <input
                        type="text"
                        disabled={lockedBeforeGrade}
                        value={slot.studentId}
                        onChange={(e) =>
                          updateSlot(slot.slotId, { studentId: e.target.value })
                        }
                        placeholder={`Student ID (optional · fallback ${slot.tempId})`}
                        className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
