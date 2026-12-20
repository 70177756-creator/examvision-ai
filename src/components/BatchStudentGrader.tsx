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
import { retryHint, retrySeconds, type OcrFailure } from "@/lib/ocrRecovery";
import { requestStudentOcr, StudentOcrError } from "@/lib/studentOcrRequest";
import { confirmedStudentOption } from "@/lib/studentQuestion";
import { teacherText } from "@/lib/teacherText";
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
  needsOcrReview?: boolean;
  ocrFailure?: OcrFailure & { pageNumber: number };
  ocrConfidence?: number;
  optionalSelections?: Record<string, string[]>;
  studentName: string;
  rollNumber: string;
  studentId: string;
  uploadProgress: number;
  uploadRequestId?: string;
  status: BatchStudentSlotStatus;
  statusDetail: string;
  errorMessage?: string;
  pages: ScannedPageRecord[];
  answers: Record<
    string,
    {
      text: string;
      selectedOption?: string;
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

export function BatchStudentGrader({ exam, onBusyChange, onReviewPaper }: {
  exam: Exam;
  onBusyChange: (busy: boolean) => void;
  onReviewPaper: (paper: { studentName: string; rollNumber: string; pages: ScannedPageRecord[]; optionalSelections?: Record<string, string[]> }) => void;
}) {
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
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const uploadLock = useRef(false);
  const gradingLock = useRef(false);
  const pendingOcr = useRef<AbortController | null>(null);
  const [retryClock, setRetryClock] = useState(Date.now);
  useEffect(() => () => pendingOcr.current?.abort(), []);
  const hasCoolingPage = slots.some(slot => slot.ocrFailure && retrySeconds(slot.ocrFailure.retryAt, retryClock) > 0);
  useEffect(() => {
    if (!hasCoolingPage) return;
    const interval = window.setInterval(() => setRetryClock(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [hasCoolingPage]);
  useEffect(() => {
    onBusyChange(uploading || batchRunning);
  }, [batchRunning, onBusyChange, uploading]);

  const optionalGroups = new Map<string, Exam["questions"]>();
  for (const question of exam.questions) {
    const group = question.optionalGroup?.trim();
    if (group) optionalGroups.set(group, [...(optionalGroups.get(group) ?? []), question]);
  }
  const selectionsReady = (slot: BatchStudentSlot) => Boolean(slot.runId) ||
    [...optionalGroups].every(([group, questions]) => {
      const picks = slot.optionalSelections?.[group] ?? [];
      return picks.length === questions[0].optionalChoose && picks.every((id) => questions.some((q) => q.id === id));
    });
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
    async (file: File, targetSlotId: string, requestId: string) => {
      const form = new FormData();
      form.append("file", file);
      form.append("pageNumber", "1");
      form.append("examId", exam.id);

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
          requestId,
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
    [exam.id, setQuota, updateSlot],
  );

  const handleFilesSelected = async (
    fileList: FileList | null,
    replacingSlotId?: string | null,
  ) => {
    if (!fileList || !fileList.length || uploadLock.current || gradingLock.current) return;
    uploadLock.current = true;
    setUploading(true);
    setUploadError("");
    const files = Array.from(fileList);
    const knownHashes = new Set(slots.filter((slot) => slot.slotId !== replacingSlotId).map((slot) => slot.sha256));

    try {
      for (const file of files) {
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
        const duplicateInSubmissions = submissions.find(
          (sub) =>
            sub.examId === exam.id &&
            sub.scannedPages.some((p) => p.duplicateFingerprint?.sha256 === sha256),
        );
        if (knownHashes.has(sha256) || duplicateInSubmissions) {
          notify(
            `Duplicate student paper prevented: ${file.name} matches an existing upload.`,
          );
          continue;
        }

        knownHashes.add(sha256);
        if (replacingSlotId) {
          const existing = slots.find((slot) => slot.slotId === replacingSlotId);
          if (existing?.sha256 === sha256 && existing.pages.length) {
            notify("This file is already saved for the submission.");
            return;
          }
          const requestId = existing?.sha256 === sha256 && existing.uploadRequestId
            ? existing.uploadRequestId : crypto.randomUUID();
          updateSlot(replacingSlotId, {
            fileName: file.name,
            fileBytes: file.size,
            mimeType: file.type || "application/octet-stream",
            sha256,
            uploadProgress: 0,
            uploadRequestId: requestId,
            status: "uploading",
            statusDetail: "Uploading replacement...",
            errorMessage: undefined,
            needsOcrReview: undefined,
            ocrFailure: undefined,
            ocrConfidence: undefined,
            pages: [],
            answers: {},
            runId: undefined,
            runRevision: undefined,
            submissionId: undefined,
          });
          await uploadSingleStudentFile(file, replacingSlotId, requestId);
          setReplaceSlotId(null);
          return;
        }

        const slotId = crypto.randomUUID();
        const requestId = crypto.randomUUID();
        const tempId = "TEMP-SUB-" + slotId.slice(0, 12);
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
          uploadRequestId: requestId,
          status: "uploading",
          statusDetail: "Queued for private upload...",
          pages: [],
          answers: {},
        };

        setSlots((prev) => [...prev, newSlot]);
        await uploadSingleStudentFile(file, slotId, requestId);
      }
    } catch {
      setUploadError("Upload interrupted. Check which papers were saved before retrying.");
    } finally {
      setUploading(false);
      uploadLock.current = false;
    }
  };

  const gradeSingleSlot = async (slot: BatchStudentSlot) => {
    if (!slot.pages.length || !selectionsReady(slot) || slot.needsOcrReview || retrySeconds(slot.ocrFailure?.retryAt ?? 0)) return;
    if (!ocrConsent) {
      notify("Confirm Vision OCR & AI grading consent before grading student papers.");
      return;
    }

    let readingPage: number | undefined;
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
        let lowestConfidence: number | undefined;
        for (let pIdx = 0; pIdx < currentPages.length; pIdx++) {
          const pg = currentPages[pIdx];
          readingPage = pIdx + 1;
          const controller = new AbortController();
          pendingOcr.current = controller;
          let ocrResult;
          try {
            ocrResult = await requestStudentOcr({ ...pg, pageNumber: readingPage }, exam.id, failure => {
              setRetryClock(Date.now());
              updateSlot(slot.slotId, {
                ocrFailure: { ...failure, pageNumber: pIdx + 1 },
                errorMessage: "NVIDIA Vision is temporarily unavailable. Retrying the saved page.",
              });
            }, controller.signal);
          } finally {
            pendingOcr.current = null;
          }
          const saved = await fetch("/api/scan/pages/" + pg.id + "/answers", { cache: "no-store" });
          if (!saved.ok) throw new Error("The saved answers could not be checked. Retry the same page.");
          const metadata = await saved.json();
          const rawSegments: OcrAnswerSegment[] = metadata.teacher_answers_revision
            ? metadata.teacher_answers ?? []
            : ocrResult.ocr.segments ?? [];
          currentPages[pIdx] = {
            ...pg, ocrStatus: "complete", ocrVersion: ocrResult.ocrVersion,
            ...(metadata.corrected_document_id ? { previewDataUrl: "/api/files/" + metadata.corrected_document_id } : {}),
          };
          updateSlot(slot.slotId, { pages: [...currentPages], ocrFailure: undefined, errorMessage: undefined });

          const blockingSegments = rawSegments.filter(
            (s) =>
              !s.crossedOut &&
              ((!metadata.teacher_answers_revision && s.confidence < 0.6) || s.unreadable || s.uncertain || s.mappingStatus !== "mapped" || !s.questionId),
          );
          for (const segment of rawSegments) {
            if (segment.crossedOut || segment.confidence == null) continue;
            lowestConfidence = Math.min(lowestConfidence ?? 1, segment.confidence);
          }
          if (!rawSegments.length || blockingSegments.length > 0) {
            updateSlot(slot.slotId, {
              status: "failed",
              statusDetail: "Needs teacher review",
              errorMessage: "Check page " + (pIdx + 1) + " for unreadable writing, unclear answers or missing content.",
              needsOcrReview: true,
              ocrConfidence: lowestConfidence,
            });
            return;
          }

          const mappedOnly = rawSegments.filter(
            (s) => s.questionId && s.mappingStatus === "mapped",
          );
          if (mappedOnly.length > 0 && !metadata.teacher_answers_revision) {
            const putRes = await fetch(`/api/scan/pages/${pg.id}/answers`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                examId: exam.id,
                revision: metadata.teacher_answers_revision ?? 0,
                segments: mappedOnly,
              }),
            });
            if (!putRes.ok) throw Error("The answer mapping could not be saved. Retry to resume.");
          }
          allConfirmedSegments.push(...mappedOnly);
          readingPage = undefined;
        }

        const combined = combineConfirmedSegments(allConfirmedSegments);
        currentAnswers = {};
        for (const q of exam.questions) {
          const group = q.optionalGroup?.trim();
          if (group && !slot.optionalSelections?.[group]?.includes(q.id)) continue;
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
            ...(q.type === "MCQ" ? { selectedOption: confirmedStudentOption(text, qSegs) } : {}),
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
          ocrConfidence: lowestConfidence,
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
            optionalSelections: slot.optionalSelections,
            answers: currentAnswers,
          });

      // A provider failure can be retried once after the teacher explicitly resumes a saved run.
      let manualRetryAvailable = Boolean(slot.runId);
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
        const failed = progress.items.find(i => i.state === "failed");
        const retryableFailed = manualRetryAvailable ? failed : undefined;
        if (!nextPending && failed && !retryableFailed) break;
        if (!nextPending && !retryableFailed && !progress.items.every(i => i.result)) break;
        if (!nextPending && retryableFailed) manualRetryAvailable = false;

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
          errorMessage: progress.items.some(item => item.state === "review")
            ? "One or more questions need a teacher's mark. Open the saved grading run below."
            : "Grading paused. Retry to resume the existing run.",
          statusDetail: "Paused — partial progress preserved",
        });
      }
    } catch (err) {
      const ocrFailure = err instanceof StudentOcrError && readingPage
        ? { ...err.failure, pageNumber: readingPage } : undefined;
      if (ocrFailure) setRetryClock(Date.now());
      updateSlot(slot.slotId, {
        status: "failed",
        ocrFailure,
        errorMessage:
          err instanceof Error ? err.message : "Grading interrupted. Retry to resume.",
        statusDetail: readingPage ? "Page " + readingPage + " extraction paused · Upload saved" : "Grading paused · Progress saved",
      });
    }
  };

  const canGrade = (slot: BatchStudentSlot) =>
    (slot.status === "uploaded" || slot.status === "failed") && slot.pages.length > 0 &&
    !slot.needsOcrReview && selectionsReady(slot);

  const gradeSlots = async (targets: BatchStudentSlot[]) => {
    if (gradingLock.current || uploadLock.current || !targets.length) return;
    gradingLock.current = true;
    setBatchRunning(true);
    try {
      for (const slot of targets) await gradeSingleSlot(slot);
    } finally {
      gradingLock.current = false;
      setBatchRunning(false);
    }
  };

  const readySlots = slots.filter(slot => canGrade(slot) && !retrySeconds(slot.ocrFailure?.retryAt ?? 0, retryClock));
  const completedCount = slots.filter((s) => s.status === "completed").length;

  return (
    <section aria-label="Batch student papers" className="ev-card rounded-lg p-4 sm:p-5 flex flex-col gap-4">
      {/* Locked Approved Rubric Header — Never asks for Question Paper or Official Solution again */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-headline text-lg font-bold text-slate-900">
              Student papers
            </h3>
            {exam.approval ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" />
                Ready for student papers
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                Draft Exam
              </span>
            )}
          </div>
          <p className="text-sm text-slate-600">
            Upload clear scans or photos of student answer sheets. PDF, JPG, PNG and WebP are supported. Keep pages in reading order. Unclear writing will be flagged for teacher review.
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
            disabled={batchRunning || uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold shadow-sm"
          >
            <FileUp className="w-4 h-4" />
            <span>Upload student papers</span>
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
            Reusing the approved sources and <strong>rubric v{exam.approval.version}</strong>
            {" · "}{exam.questions.length} questions · {exam.totalMarks} marks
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

      {uploadError && <p role="alert" className="text-sm text-rose-800">{uploadError}</p>}
      {uploading && <p role="status" className="text-sm text-slate-600">Uploading student papers…</p>}
      {!slots.length && <p className="rounded-md border border-dashed border-slate-300 p-4 text-sm text-slate-600">No papers added. Upload one file per student. Include all pages in a single PDF when possible.</p>}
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
              disabled={batchRunning || uploading || readySlots.length === 0 || !ocrConsent}
              onClick={() => void gradeSlots(readySlots)}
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
                  : `Grade All Ready Papers (${readySlots.length})`}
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
                        <p className="text-sm font-semibold text-slate-900">
                          {slot.fileName}{" "}
                          <span className="font-mono text-xs font-normal text-slate-500">
                            ({Math.max(1, Math.ceil(slot.fileBytes / 1024))} KB ·{" "}
                            {slot.pages.length} saved page
                            {slot.pages.length === 1 ? "" : "s"})
                          </span>
                        </p>
                        <p className="text-xs text-slate-600" role="status">{slot.statusDetail}</p>
                        {slot.ocrConfidence != null && <p className="text-xs text-slate-600">Lowest OCR confidence {Math.round(slot.ocrConfidence * 100)}%</p>}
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
                      {(slot.needsOcrReview || slot.ocrFailure) && slot.pages.length > 0 && (
                        <button type="button" className="ev-secondary" disabled={uploading || batchRunning}
                          onClick={() => onReviewPaper({
                            pages: slot.pages,
                            studentName: slot.studentName,
                            rollNumber: slot.rollNumber || slot.studentId,
                            optionalSelections: slot.optionalSelections,
                          })}>
                          {slot.ocrFailure ? "Review saved page" : "Review handwriting"}
                        </button>
                      )}
                      {canGrade(slot) && (
                          <button
                            type="button"
                            disabled={batchRunning || uploading || !ocrConsent || retrySeconds(slot.ocrFailure?.retryAt ?? 0, retryClock) > 0}
                            onClick={() => void gradeSlots([slot])}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                          >
                            {slot.status === "failed" ? (
                              <RefreshCw className="w-3.5 h-3.5" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {slot.ocrFailure ? "Retry extraction" : slot.status === "failed" ? "Resume grading" : "Grade Paper"}
                            </span>
                          </button>
                        )}
                      {!lockedBeforeGrade && !slot.runId && (
                        <button
                          type="button"
                          disabled={batchRunning || uploading}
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
                            disabled={batchRunning || uploading}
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

                  {slot.ocrFailure && <p className="text-xs font-semibold text-amber-800" role="status">
                    Page {slot.ocrFailure.pageNumber} · {retryHint(slot.ocrFailure, retryClock)}
                  </p>}
                  {slot.errorMessage && (
                    <p
                      role="alert"
                      className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2.5 py-1.5 flex items-center gap-1.5"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{teacherText(slot.errorMessage) || "Review this submission before continuing."}</span>
                    </p>
                  )}

                  {!slot.runId && [...optionalGroups].map(([group, questions]) => {
                    const selected = slot.optionalSelections?.[group] ?? [];
                    const count = questions[0].optionalChoose ?? 0;
                    return (
                      <fieldset className="rounded-md border border-slate-200 p-3 text-sm" key={group} disabled={lockedBeforeGrade || batchRunning}>
                        <legend className="px-1 font-semibold">{group} · Choose {count}</legend>
                        <div className="flex flex-wrap gap-3">
                          {questions.map((question) => (
                            <label className="flex items-center gap-1.5" key={question.id}>
                              <input type="checkbox" checked={selected.includes(question.id)}
                                disabled={!selected.includes(question.id) && selected.length >= count}
                                onChange={(event) => updateSlot(slot.slotId, { answers: {}, optionalSelections: {
                                  ...slot.optionalSelections,
                                  [group]: event.target.checked ? [...selected, question.id] : selected.filter((id) => id !== question.id),
                                } })} />
                              Question {Array.isArray(question.sourceNumber) ? question.sourceNumber.filter(Boolean).join(" ") : question.number}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    );
                  })}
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
                        placeholder="Student name (optional)" aria-label="Student name"
                        className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                      />
                      <input
                        type="text"
                        disabled={lockedBeforeGrade}
                        value={slot.rollNumber}
                        onChange={(e) =>
                          updateSlot(slot.slotId, { rollNumber: e.target.value })
                        }
                        placeholder="Roll number (optional)" aria-label="Roll number"
                        className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                      />
                      <input
                        type="text"
                        disabled={lockedBeforeGrade}
                        value={slot.studentId}
                        onChange={(e) =>
                          updateSlot(slot.slotId, { studentId: e.target.value })
                        }
                        placeholder="Student ID (optional)" aria-label="Student ID"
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
