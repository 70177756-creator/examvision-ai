"use client";

import { GradingPanel, useGrading } from "./GradingProgress";
import { GradingPipeline } from "./GradingPipeline";
import { buildReviewPipeline } from "@/lib/pipelineState";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Download,
  Flag,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { GradedQuestionResult, StudentSubmission } from "@/types/exam";
import { questionReport, downloadStudentMarksheetPDF } from "@/lib/exportUtils";
import { approvedMcqParts } from "@/lib/studentQuestion";
import { describePageIssues, QUESTION_TYPE_LABELS } from "@/lib/labels";

type ReviewTab = "needs_review" | "all" | "verified";

export function ReviewQueueView() {
  const {
    exams,
    submissions,
    selectedReviewId,
    setSelectedReviewId,
    setActiveSection,
    updateSubmission,
    addSubmissionLocal,
    notify,
  } = useExamVision();

  const [activeTab, setActiveTab] = useState<ReviewTab>(
    submissions.find((s) => s.id === selectedReviewId)?.reviewStatus ===
      "teacher_approved"
      ? "all"
      : "needs_review",
  );
  const [answerEdits, setAnswerEdits] = useState<Record<string, string>>({});
  const [scoreOverrides, setScoreOverrides] = useState<Record<string, string>>({});
  const [auditReason, setAuditReason] = useState<string>(
    "Teacher rubric review adjustment",
  );
  const [approving, setApproving] = useState(false);

  const grading = useGrading((paper) => {
    addSubmissionLocal(paper);
    setSelectedReviewId(paper.id);
    setActiveTab("all");
    notify("Regrading saved. Review the new score before approval.");
  });

  const needsReviewList = submissions.filter(
    (s) => s.reviewStatus !== "teacher_approved",
  );
  const verifiedList = submissions.filter(
    (s) => s.reviewStatus === "teacher_approved",
  );

  const displayedList =
    activeTab === "needs_review"
      ? needsReviewList
      : activeTab === "verified"
      ? verifiedList
      : submissions;

  const activeSub: StudentSubmission | undefined =
    displayedList.find((s) => s.id === selectedReviewId) || displayedList[0];

  useEffect(() => {
    if (!activeSub) return;
    const textMap: Record<string, string> = {};
    const scoreMap: Record<string, string> = {};
    for (const qr of activeSub.questionResults) {
      textMap[qr.questionId] = qr.extractedText;
      scoreMap[qr.questionId] = String(qr.awardedMarks);
    }
    setAnswerEdits(textMap);
    setScoreOverrides(scoreMap);
  }, [activeSub]);

  const activeExam = exams.find((e) => e.id === activeSub?.examId);
  const isApprovedLocked = activeSub?.reviewStatus === "teacher_approved";

  const handleRegradeAnswer = async (qr: GradedQuestionResult) => {
    if (!activeSub || isApprovedLocked) return;
    await grading.run({
      mode: "regrade_question",
      submissionId: activeSub.id,
      questionId: qr.questionId,
      editedOcrText: answerEdits[qr.questionId] ?? qr.extractedText,
    });
  };

  const handleOverrideMarks = async (qr: GradedQuestionResult) => {
    if (!activeSub || isApprovedLocked) return;
    if (!auditReason.trim()) {
      notify("Enter a mandatory audit reason before adjusting marks.");
      return;
    }
    const parsed = Number(scoreOverrides[qr.questionId]);
    const increment =
      activeExam?.questions.find((q) => q.id === qr.questionId)
        ?.markingIncrement ?? 0.001;
    if (
      !scoreOverrides[qr.questionId]?.trim() ||
      !Number.isFinite(parsed) ||
      parsed < 0 ||
      parsed > qr.maxMarks ||
      Math.abs(parsed / increment - Math.round(parsed / increment)) > 1e-6
    ) {
      notify(
        "Enter a mark from 0 to " +
          qr.maxMarks +
          " in steps of " +
          increment +
          ".",
      );
      return;
    }
    const updatedQuestions = activeSub.questionResults.map((item) =>
      item.questionId === qr.questionId
        ? {
            ...item,
            extractedText: answerEdits[qr.questionId] ?? item.extractedText,
            awardedMarks: parsed,
            confidence: item.confidence,
            needsHumanReview: false,
            teacherOverridden: true,
          }
        : item,
    );

    const totalAwarded = Number(
      updatedQuestions.reduce((acc, q) => acc + q.awardedMarks, 0).toFixed(2),
    );

    const updatedSub: StudentSubmission = {
      ...activeSub,
      questionResults: updatedQuestions,
      totalAwarded,
      percentage: Number(
        ((totalAwarded / Math.max(1, activeSub.totalMax)) * 100).toFixed(1),
      ),
      overallConfidence: Number(
        (
          updatedQuestions.reduce((acc, q) => acc + q.confidence, 0) /
          Math.max(1, updatedQuestions.length)
        ).toFixed(4),
      ),
      needsHumanReview: true,
      reviewStatus: "needs_review",
      auditReason: auditReason.trim(),
    };

    if (!(await updateSubmission(updatedSub))) return;
    setSelectedReviewId(activeSub.id);
    setActiveTab("all");
    notify(`Saved ${parsed}/${qr.maxMarks} marks for Question ${qr.questionNumber}.`);
  };

  const handleToggleCriterion = async (
    qr: GradedQuestionResult,
    criterionId: string,
  ) => {
    if (!activeSub || isApprovedLocked) return;
    if (!auditReason.trim()) {
      notify("Enter a mandatory audit reason before adjusting criteria.");
      return;
    }
    const updatedCriteria = qr.criteriaResults.map((c) => {
      if (c.criterionId !== criterionId) return c;
      const nextSat = !c.satisfied;
      return {
        ...c,
        satisfied: nextSat,
        awarded: nextSat ? c.weight : 0,
      };
    });
    const newAwarded = Number(
      Math.min(
        qr.maxMarks,
        updatedCriteria.reduce((acc, c) => acc + c.awarded, 0),
      ).toFixed(2),
    );

    const updatedQuestions = activeSub.questionResults.map((item) =>
      item.questionId === qr.questionId
        ? {
            ...item,
            criteriaResults: updatedCriteria,
            awardedMarks: newAwarded,
            teacherOverridden: true,
          }
        : item,
    );
    const totalAwarded = Number(
      updatedQuestions.reduce((acc, q) => acc + q.awardedMarks, 0).toFixed(2),
    );

    setSelectedReviewId(activeSub.id);
    setActiveTab("all");
    await updateSubmission({
      ...activeSub,
      questionResults: updatedQuestions,
      totalAwarded,
      percentage: Number(
        ((totalAwarded / Math.max(1, activeSub.totalMax)) * 100).toFixed(1),
      ),
      auditReason: auditReason.trim(),
    });
  };

  const handleApprovePaper = async () => {
    if (
      !activeSub ||
      grading.busy ||
      approving ||
      activeSub.reviewStatus === "teacher_approved"
    )
      return;
    if (
      activeSub.questionResults.some(
        (q) =>
          answerEdits[q.questionId] !== q.extractedText ||
          Number(scoreOverrides[q.questionId]) !== q.awardedMarks,
      )
    ) {
      notify("Save edited answers and marks before approval.");
      return;
    }
    if (
      !window.confirm(
        "Finalize the saved marks for " + activeSub.studentName + "?",
      )
    )
      return;
    setApproving(true);
    try {
      const approvedQuestions = activeSub.questionResults.map((q) => ({
        ...q,
        needsHumanReview: false,
      }));
      const saved = await updateSubmission({
        ...activeSub,
        questionResults: approvedQuestions,
        needsHumanReview: false,
        reviewStatus: "teacher_approved",
        auditReason: auditReason.trim() || "Teacher approved final grade",
      });
      if (saved) {
        setActiveTab("all");
        setSelectedReviewId(activeSub.id);
        notify(`Approved marksheet for ${activeSub.studentName}.`);
      }
    } catch {
      notify(
        "Could not confirm approval. Reload to check the saved marks before retrying.",
      );
    } finally {
      setApproving(false);
    }
  };

  const handleWorkflowTransition = async (
    nextStatus: "rejected" | "regrade_requested" | "needs_review",
    defaultReason: string,
  ) => {
    if (!activeSub || approving || grading.busy) return;
    const reason = auditReason.trim() || defaultReason;
    if (!reason) {
      notify("Enter an audit reason first.");
      return;
    }
    setApproving(true);
    try {
      const flaggedQuestions =
        nextStatus === "needs_review"
          ? activeSub.questionResults.map((q) => ({
              ...q,
              needsHumanReview: true,
            }))
          : activeSub.questionResults;
      const saved = await updateSubmission({
        ...activeSub,
        questionResults: flaggedQuestions,
        needsHumanReview: true,
        reviewStatus: nextStatus,
        auditReason: reason,
      });
      if (saved) {
        setSelectedReviewId(activeSub.id);
        setActiveTab("all");
        notify(
          nextStatus === "rejected"
            ? `Rejected submission for ${activeSub.studentName}.`
            : nextStatus === "regrade_requested"
            ? `Returned ${activeSub.studentName} for regrading.`
            : `Reopened ${activeSub.studentName} under new audited revision.`,
        );
      }
    } finally {
      setApproving(false);
    }
  };

  if (submissions.length === 0) {
    return (
      <div className="bg-light-surface-container-lowest border border-dashed border-light-outline-variant rounded-md p-10 text-center flex flex-col items-center gap-4">
        <div className="w-12 h-12 rounded-full bg-light-secondary-container text-light-primary flex items-center justify-center">
          <ScanLine className="w-6 h-6" />
        </div>
        <div className="flex flex-col gap-1 max-w-md">
          <h2 className="font-headline text-lg font-semibold text-light-on-surface">
            No papers to review yet
          </h2>
          <p className="text-sm text-light-on-surface-variant">
            Once you scan and grade student answer sheets, they will appear here so you
            can inspect answers, adjust marks, and approve final marksheets.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            setActiveSection(exams.length === 0 ? "create-exam" : "live-scanner")
          }
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-sm font-semibold shadow-sm"
        >
          <ScanLine className="w-4 h-4" />
          <span>
            {exams.length === 0 ? "Create an Exam First" : "Scan First Paper"}
          </span>
        </button>
      </div>
    );
  }

  const pageQualityWarning = activeSub
    ? describePageIssues(activeSub.scannedPages)
    : null;

  return (
    <div className="flex flex-col gap-5">
      {activeSub && (
        <GradingPipeline
          disabled={grading.busy || approving}
          title="Submission Review Pipeline"
          subtitle={`${activeSub.studentName} (${activeSub.rollNumber}) · ${activeExam?.title || "Examination"}`}
          stages={buildReviewPipeline({
            submission: activeSub,
            exam: activeExam,
            regradingBusy: grading.busy,
            regradingError: grading.error,
          })}
          onAction={(kind) => {
            if (kind === "approve_paper") void handleApprovePaper();
            if (kind === "open_results") setActiveSection("analytics");
          }}
        />
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab("needs_review");
              if (needsReviewList[0]) setSelectedReviewId(needsReviewList[0].id);
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === "needs_review"
                ? "bg-light-amber text-white"
                : "bg-light-amber-container/60 text-light-on-amber-container hover:bg-light-amber-container"
            }`}
          >
            <Flag className="w-4 h-4" />
            <span>Awaiting Approval</span>
            <span className="px-2 py-0.5 rounded-full bg-white/90 text-light-amber font-mono text-xs font-bold">
              {needsReviewList.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("all");
              if (submissions[0]) setSelectedReviewId(submissions[0].id);
            }}
            className={`px-3.5 py-2 rounded text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === "all"
                ? "bg-light-primary text-white"
                : "bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container"
            }`}
          >
            All Papers ({submissions.length})
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("verified");
              if (verifiedList[0]) setSelectedReviewId(verifiedList[0].id);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === "verified"
                ? "bg-light-emerald text-white"
                : "bg-light-emerald-container/50 text-light-on-emerald-container hover:bg-light-emerald-container"
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Approved Final Grades ({verifiedList.length})</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 4 Cols: Multi-Student Approval Queue */}
        <aside className="lg:col-span-4 flex flex-col gap-2.5">
          {displayedList.length === 0 ? (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 text-center text-sm text-light-on-surface-variant">
              No papers waiting in this tab.
            </div>
          ) : (
            displayedList.map((sub) => {
              const ex = exams.find((e) => e.id === sub.examId);
              const isSelected = activeSub?.id === sub.id;
              const isApproved = sub.reviewStatus === "teacher_approved";
              const attentionCount = sub.questionResults.filter(
                (q) => q.needsHumanReview,
              ).length;
              const confPct = Math.round((sub.overallConfidence ?? 0) * 100);

              return (
                <button
                  key={sub.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedReviewId(sub.id)}
                  className={`text-left p-4 rounded-md border transition-all flex flex-col gap-2 ${
                    isSelected
                      ? "bg-white border-2 border-light-primary shadow-sm"
                      : "bg-light-surface-container-lowest border-light-outline-variant hover:bg-light-surface-container-low"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-light-on-surface">
                      {sub.studentName}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        isApproved
                          ? "bg-light-emerald-container text-light-on-emerald-container"
                          : sub.reviewStatus === "rejected"
                          ? "bg-rose-100 text-rose-800"
                          : "bg-light-amber-container text-light-on-amber-container"
                      }`}
                    >
                      {isApproved
                        ? "Final Approved"
                        : sub.reviewStatus === "rejected"
                        ? "Rejected"
                        : sub.reviewStatus === "regrade_requested"
                        ? "Regrade Requested"
                        : "Pending Approval"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-light-on-surface-variant">
                    <span className="font-mono">{sub.rollNumber}</span>
                    {isApproved ? (
                      <span className="font-bold text-light-on-surface">
                        Final: {sub.totalAwarded.toFixed(1)} /{" "}
                        {sub.totalMax.toFixed(1)} ({sub.percentage.toFixed(1)}%)
                      </span>
                    ) : (
                      <span className="font-medium text-amber-800">
                        Final grade hidden
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-light-on-surface-variant">
                    <span className="min-w-0">
                      {ex?.title ?? "Exam"}
                      {sub.rubricVersion ? ` · v${sub.rubricVersion}` : ""}
                    </span>
                    <span>
                      {attentionCount} flagged · {confPct}% confidence
                    </span>
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-slate-500">
                    <Clock className="w-3 h-3" />
                    <span>{new Date(sub.submittedAt).toLocaleString()}</span>
                  </div>
                </button>
              );
            })
          )}
        </aside>

        {/* Right 8 Cols: Per-Question Answer Review, Audit Reason & Final Approval */}
        <section className="lg:col-span-8 flex flex-col gap-4">
          {activeSub ? (
            <>
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="font-headline text-xl font-bold text-light-on-surface">
                        {activeSub.studentName}
                      </h3>
                      <span className="px-2.5 py-0.5 rounded bg-light-surface-container text-xs font-mono font-bold">
                        {activeSub.rollNumber}
                      </span>
                      {(activeSub.rubricVersion ?? activeExam?.approval?.version) && (
                        <span className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-700 text-[11px] font-semibold">
                          Rubric v
                          {activeSub.rubricVersion ?? activeExam?.approval?.version}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-light-on-surface-variant">
                      {activeExam?.title} &middot;{" "}
                      {isApprovedLocked ? (
                        <>
                          Final Grade:{" "}
                          <strong className="text-emerald-700">
                            {activeSub.totalAwarded.toFixed(2)} /{" "}
                            {activeSub.totalMax.toFixed(2)} (
                            {activeSub.percentage.toFixed(1)}%)
                          </strong>
                        </>
                      ) : (
                        <>
                          <strong className="text-amber-800">
                            Final grade hidden until teacher approval
                          </strong>{" "}
                          (AI provisional sum: {activeSub.totalAwarded.toFixed(2)} /{" "}
                          {activeSub.totalMax.toFixed(2)})
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isApprovedLocked && (
                      <button
                        type="button"
                        onClick={() =>
                          void downloadStudentMarksheetPDF(
                            activeSub,
                            activeExam,
                          ).catch(() =>
                            notify(
                              "Could not generate this marksheet. Check connectivity and try again.",
                            ),
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low text-xs font-semibold"
                      >
                        <Download className="w-4 h-4 text-light-primary" />
                        <span>Download Marksheet</span>
                      </button>
                    )}

                    {!isApprovedLocked ? (
                      <>
                        <button
                          type="button"
                          disabled={grading.busy || approving}
                          onClick={() =>
                            void handleWorkflowTransition(
                              "needs_review",
                              "Flagged for manual review",
                            )
                          }
                          className="inline-flex items-center gap-1 px-3 py-2 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold"
                        >
                          <Flag className="w-3.5 h-3.5" />
                          <span>Flag Manual</span>
                        </button>
                        <button
                          type="button"
                          disabled={grading.busy || approving}
                          onClick={() =>
                            void handleWorkflowTransition(
                              "regrade_requested",
                              "Returned for regrading",
                            )
                          }
                          className="inline-flex items-center gap-1 px-3 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Return for Regrade</span>
                        </button>
                        <button
                          type="button"
                          disabled={grading.busy || approving}
                          onClick={() =>
                            void handleWorkflowTransition(
                              "rejected",
                              "Rejected by teacher",
                            )
                          }
                          className="inline-flex items-center gap-1 px-3 py-2 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                        <button
                          type="button"
                          disabled={grading.busy || approving}
                          onClick={handleApprovePaper}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-light-emerald text-white hover:opacity-95 text-xs font-semibold shadow-sm"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>Approve Paper</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={approving}
                        onClick={() =>
                          void handleWorkflowTransition(
                            "needs_review",
                            auditReason.trim() || "Reopened approved submission for audited revision",
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Create Audited Revision</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Mandatory Audit Reason Input */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-3 border-t border-slate-100">
                  <label
                    htmlFor="review-audit-reason"
                    className="text-xs font-semibold text-slate-700 shrink-0"
                  >
                    Audit reason (required for mark overrides / status changes):
                  </label>
                  <input
                    id="review-audit-reason"
                    type="text"
                    value={auditReason}
                    onChange={(e) => setAuditReason(e.target.value)}
                    placeholder="Explain reason for mark adjustment, approval, or reopen..."
                    className="flex-1 px-3 py-1.5 rounded border border-slate-300 text-xs bg-white"
                  />
                </div>
              </div>

              <GradingPanel {...grading} />

              {activeSub.scannedPages.map(
                (page) =>
                  page.previewDataUrl?.startsWith("/api/files/") && (
                    <a
                      key={page.id}
                      className="block text-sm underline text-blue-700"
                      href={page.previewDataUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View scanned page {page.pageNumber}
                    </a>
                  ),
              )}

              {pageQualityWarning && (
                <div className="bg-light-amber-container/65 border border-amber-400 rounded-md p-3.5 text-xs text-light-on-amber-container flex items-center gap-2.5">
                  <Flag className="w-4 h-4 shrink-0" />
                  <span>{pageQualityWarning}</span>
                </div>
              )}

              {activeSub.questionResults.map((qr) => {
                const needsCheck = qr.needsHumanReview;
                const question = activeExam?.questions.find(item => item.id === qr.questionId);
                const parts = question ? approvedMcqParts(question) : [];
                return (
                  <article
                    key={qr.questionId}
                    className={`bg-light-surface-container-lowest rounded-md p-5 shadow-sm border flex flex-col gap-4 ${
                      needsCheck
                        ? "border-amber-500 ring-1 ring-amber-400/40"
                        : "border-light-outline-variant"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex flex-col gap-1 max-w-xl">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-sidebar text-white font-mono text-xs font-bold">
                            {questionReport(qr, activeExam).label}
                          </span>
                          <span className="text-xs font-semibold text-light-primary">
                            {parts.length ? "MCQ" : QUESTION_TYPE_LABELS[qr.questionType]}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            Confidence: {Math.round((qr.confidence ?? 0) * 100)}%
                          </span>
                        </div>
                        {parts.length ? (
                          <div className="grid gap-2">
                            {parts.map(part => (
                              <details className="rounded-md border border-slate-200 p-2 text-sm" key={part.label}>
                                <summary className="font-semibold">Part ({part.label}){part.maxMarks != null &&
                                  " · " + part.maxMarks + (part.maxMarks === 1 ? " mark" : " marks")}</summary>
                                <p className="ev-preview mt-2">{part.prompt}</p>
                                <ul className="mt-1 text-xs text-slate-700">
                                  {part.options.map(option => <li key={option.letter}>{option.letter}. {option.text}</li>)}
                                </ul>
                              </details>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm font-semibold text-light-on-surface">{qr.prompt}</p>
                        )}
                      </div>

                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          needsCheck
                            ? "bg-light-amber-container text-light-on-amber-container"
                            : "bg-light-emerald-container text-light-on-emerald-container"
                        }`}
                      >
                        {needsCheck ? "Please Check" : "Verified"}
                      </span>
                    </div>

                    {/* Editable Student Answer */}
                    <div className="flex flex-col gap-1.5 bg-light-surface-container-low p-3.5 rounded border border-light-outline-variant">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-light-on-surface-variant">
                          Student&apos;s Answer (edit if handwriting was misread)
                        </label>
                        {!isApprovedLocked && (
                          <button
                            type="button"
                            disabled={grading.busy || approving}
                            onClick={() => handleRegradeAnswer(qr)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-light-primary hover:underline disabled:opacity-50"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>
                              {grading.busy ? "Re-grading..." : "Re-grade Answer"}
                            </span>
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={2}
                        disabled={isApprovedLocked}
                        value={answerEdits[qr.questionId] ?? qr.extractedText}
                        onChange={(e) =>
                          setAnswerEdits((prev) => ({
                            ...prev,
                            [qr.questionId]: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 rounded border border-light-outline-variant bg-white text-sm font-body disabled:bg-slate-100"
                      />
                    </div>

                    {/* Marking Points Checklist */}
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant">
                        Approved Marking Criteria
                      </span>
                      <div className="grid grid-cols-1 gap-2">
                        {qr.criteriaResults.map((crit) => (
                          <button
                            key={crit.criterionId}
                            type="button"
                            disabled={isApprovedLocked}
                            onClick={() =>
                              handleToggleCriterion(qr, crit.criterionId)
                            }
                            className={`flex items-center justify-between gap-3 px-3 py-2 rounded border text-left text-xs transition-colors disabled:cursor-default ${
                              crit.satisfied
                                ? "bg-emerald-50/80 border-emerald-300 text-emerald-950"
                                : "bg-rose-50/70 border-rose-200 text-rose-950"
                            }`}
                          >
                            <span className="flex items-center gap-2 font-medium">
                              {crit.satisfied ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              ) : (
                                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                              )}
                              <span>{crit.description}</span>
                            </span>
                            <span className="font-mono font-bold shrink-0">
                              +{crit.awarded} / {crit.weight} marks
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="rounded bg-light-surface p-3 text-sm whitespace-pre-wrap break-words">
                      <strong>Official answer</strong>
                      <p>{questionReport(qr, activeExam).official}</p>
                      <p className="mt-2">
                        {questionReport(qr, activeExam).evaluation}
                      </p>
                    </div>

                    {/* Grading Note & Manual Marks Override */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-light-outline-variant">
                      <p className="text-xs text-light-on-surface-variant max-w-md">
                        <strong>AI Explanation:</strong> {qr.feedback}
                      </p>

                      <div className="flex items-center gap-2">
                        <label className="text-xs font-semibold text-light-on-surface-variant">
                          Marks:
                        </label>
                        <input
                          type="number"
                          disabled={isApprovedLocked}
                          step={
                            activeExam?.questions.find(
                              (q) => q.id === qr.questionId,
                            )?.markingIncrement ?? 0.001
                          }
                          min="0"
                          max={qr.maxMarks}
                          value={scoreOverrides[qr.questionId] ?? qr.awardedMarks}
                          onChange={(e) =>
                            setScoreOverrides((prev) => ({
                              ...prev,
                              [qr.questionId]: e.target.value,
                            }))
                          }
                          className="w-20 px-2.5 py-1.5 rounded border border-light-outline-variant font-mono text-sm font-bold text-right disabled:bg-slate-100"
                        />
                        <span className="text-xs font-mono text-light-on-surface-variant">
                          / {qr.maxMarks}
                        </span>
                        {!isApprovedLocked && (
                          <button
                            type="button"
                            onClick={() => handleOverrideMarks(qr)}
                            className="px-3 py-1.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs font-semibold"
                          >
                            Save Marks
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}

              {/* Approval & Mark-Change Audit Trail */}
              {activeSub.auditTrail && activeSub.auditTrail.length > 0 && (
                <section className="bg-white border border-slate-200 rounded-md p-4 shadow-sm flex flex-col gap-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    <span>Approval &amp; Mark-Change Audit Trail</span>
                  </h4>
                  <div className="divide-y divide-slate-100 text-xs">
                    {activeSub.auditTrail.map((entry, idx) => (
                      <div
                        key={idx}
                        className="py-2 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5">
                          <span className="font-semibold text-slate-900 capitalize">
                            {entry.action.replace("_", " ")}
                          </span>
                          {entry.previousMarks !== undefined &&
                            entry.newMarks !== undefined && (
                              <span className="ml-2 font-mono text-indigo-700">
                                ({entry.previousMarks} &rarr; {entry.newMarks} marks)
                              </span>
                            )}
                          <p className="text-slate-600">{entry.reason}</p>
                        </div>
                        <span className="font-mono text-[11px] text-slate-400">
                          {new Date(entry.at).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-8 text-center text-sm text-light-on-surface-variant">
              Select a paper on the left to review answers and marks.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
