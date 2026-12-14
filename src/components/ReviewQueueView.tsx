"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  Flag,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { GradedQuestionResult, StudentSubmission } from "@/types/exam";
import { downloadStudentMarksheetPDF } from "@/lib/exportUtils";

type ReviewTab = "needs_review" | "all" | "verified";

export function ReviewQueueView() {
  const {
    exams,
    submissions,
    selectedReviewId,
    setSelectedReviewId,
    updateSubmission,
    notify,
  } = useExamVision();

  const [activeTab, setActiveTab] = useState<ReviewTab>("needs_review");
  const [ocrEdits, setOcrEdits] = useState<Record<string, string>>({});
  const [scoreOverrides, setScoreOverrides] = useState<Record<string, string>>({});
  const [regradingQId, setRegradingQId] = useState<string | null>(null);

  const needsReviewList = submissions.filter(
    (s) => s.needsHumanReview && s.reviewStatus !== "teacher_approved"
  );
  const verifiedList = submissions.filter(
    (s) => !s.needsHumanReview || s.reviewStatus === "teacher_approved"
  );

  const displayedList =
    activeTab === "needs_review"
      ? needsReviewList
      : activeTab === "verified"
      ? verifiedList
      : submissions;

  const activeSub: StudentSubmission | undefined =
    submissions.find((s) => s.id === selectedReviewId) ||
    displayedList[0] ||
    submissions[0];

  useEffect(() => {
    if (!activeSub) return;
    const textMap: Record<string, string> = {};
    const scoreMap: Record<string, string> = {};
    for (const qr of activeSub.questionResults) {
      textMap[qr.questionId] = qr.extractedText;
      scoreMap[qr.questionId] = String(qr.awardedMarks);
    }
    setOcrEdits(textMap);
    setScoreOverrides(scoreMap);
  }, [activeSub]);

  const activeExam = exams.find((e) => e.id === activeSub?.examId);

  const handleRegradeOcr = async (qr: GradedQuestionResult) => {
    if (!activeSub) return;
    setRegradingQId(qr.questionId);
    try {
      const editedText = ocrEdits[qr.questionId] ?? qr.extractedText;
      const res = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "regrade_question",
          submissionId: activeSub.id,
          questionId: qr.questionId,
          editedOcrText: editedText,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        await updateSubmission(data.submission);
        notify(`Re-graded Q${qr.questionNumber} with updated OCR text.`);
      }
    } finally {
      setRegradingQId(null);
    }
  };

  const handleOverrideMarks = async (qr: GradedQuestionResult) => {
    if (!activeSub) return;
    const parsed = Math.min(
      qr.maxMarks,
      Math.max(0, Number(scoreOverrides[qr.questionId] ?? qr.awardedMarks))
    );
    const updatedQuestions = activeSub.questionResults.map((item) =>
      item.questionId === qr.questionId
        ? {
            ...item,
            extractedText: ocrEdits[qr.questionId] ?? item.extractedText,
            awardedMarks: Number(parsed.toFixed(2)),
            confidence: 1.0,
            needsHumanReview: false,
            teacherOverridden: true,
            feedback: `${item.feedback} [Teacher verified & overridden]`,
          }
        : item
    );

    const totalAwarded = Number(
      updatedQuestions.reduce((acc, q) => acc + q.awardedMarks, 0).toFixed(2)
    );
    const anyStillFlagged = updatedQuestions.some((q) => q.needsHumanReview);

    const updatedSub: StudentSubmission = {
      ...activeSub,
      questionResults: updatedQuestions,
      totalAwarded,
      percentage: Number(
        ((totalAwarded / Math.max(1, activeSub.totalMax)) * 100).toFixed(1)
      ),
      overallConfidence: Number(
        (
          updatedQuestions.reduce((acc, q) => acc + q.confidence, 0) /
          Math.max(1, updatedQuestions.length)
        ).toFixed(4)
      ),
      needsHumanReview: anyStillFlagged,
      reviewStatus: anyStillFlagged ? "needs_review" : "teacher_approved",
    };

    await updateSubmission(updatedSub);
    notify(`Updated Q${qr.questionNumber} score to ${parsed}/${qr.maxMarks} marks.`);
  };

  const handleToggleCriterion = async (
    qr: GradedQuestionResult,
    criterionId: string
  ) => {
    if (!activeSub) return;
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
        updatedCriteria.reduce((acc, c) => acc + c.awarded, 0)
      ).toFixed(2)
    );

    const updatedQuestions = activeSub.questionResults.map((item) =>
      item.questionId === qr.questionId
        ? {
            ...item,
            criteriaResults: updatedCriteria,
            awardedMarks: newAwarded,
            teacherOverridden: true,
          }
        : item
    );
    const totalAwarded = Number(
      updatedQuestions.reduce((acc, q) => acc + q.awardedMarks, 0).toFixed(2)
    );

    await updateSubmission({
      ...activeSub,
      questionResults: updatedQuestions,
      totalAwarded,
      percentage: Number(
        ((totalAwarded / Math.max(1, activeSub.totalMax)) * 100).toFixed(1)
      ),
    });
  };

  const handleApprovePaper = async () => {
    if (!activeSub) return;
    const approvedQuestions = activeSub.questionResults.map((q) => ({
      ...q,
      needsHumanReview: false,
      confidence: Math.max(q.confidence, 0.95),
    }));
    await updateSubmission({
      ...activeSub,
      questionResults: approvedQuestions,
      needsHumanReview: false,
      overallConfidence: Math.max(activeSub.overallConfidence, 0.95),
      reviewStatus: "teacher_approved",
    });
    notify(`Approved & finalized marksheet for ${activeSub.studentName}.`);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Dedicated Filter Tabs (Needs Review <80% highlighted first!) */}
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
            <span>Needs Review (&lt; 80% Confidence)</span>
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
            All Submissions ({submissions.length})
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
            <span>Verified / Approved ({verifiedList.length})</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 4 Cols: Queue List */}
        <aside className="lg:col-span-4 flex flex-col gap-2.5">
          {displayedList.length === 0 ? (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 text-center text-sm text-light-on-surface-variant">
              🎉 Zero papers waiting in this queue!
            </div>
          ) : (
            displayedList.map((sub) => {
              const ex = exams.find((e) => e.id === sub.examId);
              const isSelected = activeSub?.id === sub.id;
              const isFlagged =
                sub.needsHumanReview && sub.reviewStatus !== "teacher_approved";

              return (
                <button
                  key={sub.id}
                  type="button"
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
                      className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-bold ${
                        isFlagged
                          ? "bg-light-amber-container text-light-on-amber-container"
                          : "bg-light-emerald-container text-light-on-emerald-container"
                      }`}
                    >
                      {Math.round(sub.overallConfidence * 100)}% Conf
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-light-on-surface-variant">
                    <span className="font-mono">{sub.rollNumber}</span>
                    <span className="font-bold text-light-on-surface">
                      {sub.totalAwarded.toFixed(1)} / {sub.totalMax.toFixed(1)} (
                      {sub.percentage.toFixed(1)}%)
                    </span>
                  </div>
                  <span className="text-[11px] text-light-on-surface-variant truncate">
                    {ex?.title ?? sub.examId}
                  </span>
                </button>
              );
            })
          )}
        </aside>

        {/* Right 8 Cols: Detailed Per-Question OCR Editor, Rubric Criteria & Score Override */}
        <section className="lg:col-span-8 flex flex-col gap-4">
          {activeSub ? (
            <>
              {/* Submission Header Card */}
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2.5">
                    <h3 className="font-headline text-xl font-bold text-light-on-surface">
                      {activeSub.studentName}
                    </h3>
                    <span className="px-2.5 py-0.5 rounded bg-light-surface-container text-xs font-mono font-bold">
                      {activeSub.rollNumber}
                    </span>
                  </div>
                  <p className="text-xs text-light-on-surface-variant">
                    {activeExam?.title} · Overall Score:{" "}
                    <strong className="text-light-primary">
                      {activeSub.totalAwarded.toFixed(1)} /{" "}
                      {activeSub.totalMax.toFixed(1)} ({activeSub.percentage.toFixed(1)}%)
                    </strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadStudentMarksheetPDF(activeSub, activeExam)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low text-xs font-semibold"
                  >
                    <Download className="w-4 h-4 text-light-primary" />
                    <span>PDF Marksheet</span>
                  </button>

                  {activeSub.reviewStatus !== "teacher_approved" && (
                    <button
                      type="button"
                      onClick={handleApprovePaper}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-light-emerald text-white hover:opacity-95 text-xs font-semibold shadow-sm"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>Approve &amp; Finalize Paper</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Scanned Sheet Page Alert if Blurry */}
              {activeSub.scannedPages.some((p) => p.issues.length > 0) && (
                <div className="bg-light-amber-container/65 border border-amber-400 rounded-md p-3.5 text-xs text-light-on-amber-container flex items-center gap-2.5">
                  <Flag className="w-4 h-4 shrink-0" />
                  <span>
                    <strong>Scan Quality Gate Warning:</strong>{" "}
                    {activeSub.scannedPages.flatMap((p) => p.issues).join(", ")}
                  </span>
                </div>
              )}

              {/* Per-Question Grading Cards */}
              {activeSub.questionResults.map((qr) => {
                const isLowConf = qr.confidence < 0.8 || qr.needsHumanReview;
                return (
                  <article
                    key={qr.questionId}
                    className={`bg-light-surface-container-lowest rounded-md p-5 shadow-sm border flex flex-col gap-4 ${
                      isLowConf
                        ? "border-amber-500 ring-1 ring-amber-400/40"
                        : "border-light-outline-variant"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex flex-col gap-1 max-w-xl">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-sidebar text-white font-mono text-xs font-bold">
                            Q{qr.questionNumber}
                          </span>
                          <span className="text-xs font-semibold text-light-primary uppercase">
                            {qr.questionType}
                          </span>
                          <span className="text-[11px] text-light-on-surface-variant">
                            ({qr.gradingEngine})
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-light-on-surface">
                          {qr.prompt}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-mono font-bold ${
                            isLowConf
                              ? "bg-light-amber-container text-light-on-amber-container"
                              : "bg-light-emerald-container text-light-on-emerald-container"
                          }`}
                        >
                          {Math.round(qr.confidence * 100)}% Confidence
                          {isLowConf ? " · Review" : ""}
                        </span>
                      </div>
                    </div>

                    {/* Editable Extracted OCR Text + Re-grade with AI */}
                    <div className="flex flex-col gap-1.5 bg-light-surface-container-low p-3.5 rounded border border-light-outline-variant">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-light-on-surface-variant">
                          Extracted Student OCR / Handwriting Transcription (Editable)
                        </label>
                        <button
                          type="button"
                          disabled={regradingQId === qr.questionId}
                          onClick={() => handleRegradeOcr(qr)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-light-primary hover:underline disabled:opacity-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>
                            {regradingQId === qr.questionId
                              ? "Re-grading..."
                              : "Re-run AI Grade on Edited OCR"}
                          </span>
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={ocrEdits[qr.questionId] ?? qr.extractedText}
                        onChange={(e) =>
                          setOcrEdits((prev) => ({
                            ...prev,
                            [qr.questionId]: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 rounded border border-light-outline-variant bg-white text-sm font-body"
                      />
                    </div>

                    {/* Satisfied vs Missing Granular Rubric Criteria */}
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant">
                        Rubric Criteria Verification (Click to toggle criterion credit)
                      </span>
                      <div className="grid grid-cols-1 gap-2">
                        {qr.criteriaResults.map((crit) => (
                          <button
                            key={crit.criterionId}
                            type="button"
                            onClick={() =>
                              handleToggleCriterion(qr, crit.criterionId)
                            }
                            className={`flex items-center justify-between gap-3 px-3 py-2 rounded border text-left text-xs transition-colors ${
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
                              +{crit.awarded} / {crit.weight} pts
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* AI Feedback & Teacher Manual Score Override */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-light-outline-variant">
                      <p className="text-xs text-light-on-surface-variant max-w-md">
                        <strong>AI Rationale:</strong> {qr.feedback}
                      </p>

                      <div className="flex items-center gap-2">
                        <label className="text-xs font-semibold text-light-on-surface-variant">
                          Marks:
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max={qr.maxMarks}
                          value={scoreOverrides[qr.questionId] ?? qr.awardedMarks}
                          onChange={(e) =>
                            setScoreOverrides((prev) => ({
                              ...prev,
                              [qr.questionId]: e.target.value,
                            }))
                          }
                          className="w-20 px-2.5 py-1.5 rounded border border-light-outline-variant font-mono text-sm font-bold text-right"
                        />
                        <span className="text-xs font-mono text-light-on-surface-variant">
                          / {qr.maxMarks}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleOverrideMarks(qr)}
                          className="px-3 py-1.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs font-semibold"
                        >
                          Save Override
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </>
          ) : (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-8 text-center text-sm text-light-on-surface-variant">
              Select a graded paper from the queue to inspect OCR and rubric weights.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
