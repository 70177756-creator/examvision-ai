"use client";

import React from "react";
import {
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  Flag,
  ScanLine,
  TrendingUp,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";

export function DashboardView() {
  const {
    exams,
    submissions,
    setActiveSection,
    setSelectedScannerExamId,
    setSelectedReviewId,
  } = useExamVision();

  const totalGraded = submissions.length;
  const classAvg =
    totalGraded > 0
      ? submissions.reduce((acc, s) => acc + s.percentage, 0) / totalGraded
      : 0;
  const pendingReview = submissions.filter(
    (s) => s.needsHumanReview && s.reviewStatus !== "teacher_approved"
  );
  const autoVerifiedPct =
    totalGraded > 0
      ? Math.round(
          (submissions.filter((s) => !s.needsHumanReview).length / totalGraded) * 100
        )
      : 100;

  return (
    <div className="flex flex-col gap-6">
      {/* Stitch Hero Action Banner */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div className="flex flex-col gap-1.5 max-w-xl">
          <h2 className="font-headline text-[22px] leading-7 font-semibold text-light-on-surface">
            Ready to grade Fall Midterm &amp; BISE STEM papers
          </h2>
          <p className="text-sm text-light-on-surface-variant">
            Scan handwritten answer sheets continuously with automatic camera stability
            detection, OpenCV 4-point page warp, and deterministic rubric scoring.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setActiveSection("live-scanner")}
          className="shrink-0 inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded bg-light-primary text-light-on-primary hover:bg-light-primary-container transition-colors shadow-sm font-semibold text-sm"
        >
          <ScanLine className="w-5 h-5" />
          <span>Start Scanning</span>
        </button>
      </section>

      {/* Stitch 4 Overview KPI Cards */}
      <section
        aria-label="Overview metrics"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Active Exams
            </h3>
            <ClipboardList className="w-5 h-5 text-light-primary" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {exams.length}
            </p>
            <span className="text-xs font-semibold text-light-on-surface-variant">
              Fall Term
            </span>
          </div>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Total Papers Graded
            </h3>
            <FileCheck2 className="w-5 h-5 text-light-emerald" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {totalGraded}
            </p>
            <span className="text-xs font-semibold text-light-emerald">
              {autoVerifiedPct}% AI Confident
            </span>
          </div>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Average Class Score
            </h3>
            <TrendingUp className="w-5 h-5 text-light-primary" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {classAvg.toFixed(1)}%
            </p>
            <span className="text-xs font-semibold text-light-emerald">
              Real-time
            </span>
          </div>
        </article>

        <article
          onClick={() => setActiveSection("grading-review")}
          className="cursor-pointer bg-light-surface-container-lowest border border-light-outline-variant hover:border-amber-500 rounded-md p-5 shadow-sm flex flex-col justify-between gap-3 transition-colors"
        >
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Human Review Queue
            </h3>
            <Flag className="w-5 h-5 text-light-amber" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {pendingReview.length}
            </p>
            <span className="text-xs font-semibold text-light-amber">
              &lt; 80% Confidence
            </span>
          </div>
        </article>
      </section>

      {/* Stitch Active Exams Table */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-light-on-surface">
            Active Exams
          </h2>
          <button
            type="button"
            onClick={() => setActiveSection("analytics")}
            className="text-sm font-semibold text-light-primary hover:underline"
          >
            View All Reports &amp; Exports →
          </button>
        </div>

        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md overflow-x-auto shadow-sm">
          <table className="w-full text-left border-collapse min-w-[680px]">
            <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
              <tr>
                <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                  Exam Title
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                  Subject
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                  Papers Graded
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                  Avg. Score
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                  AI Confidence / Status
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {exams.map((exam) => {
                const examSubs = submissions.filter((s) => s.examId === exam.id);
                const avg =
                  examSubs.length > 0
                    ? examSubs.reduce((a, b) => a + b.percentage, 0) / examSubs.length
                    : 0;
                const avgConf =
                  examSubs.length > 0
                    ? Math.round(
                        (examSubs.reduce((a, b) => a + b.overallConfidence, 0) /
                          examSubs.length) *
                          100
                      )
                    : 100;
                const flaggedCount = examSubs.filter(
                  (s) => s.needsHumanReview && s.reviewStatus !== "teacher_approved"
                ).length;

                return (
                  <tr
                    key={exam.id}
                    className="hover:bg-light-surface-container-low transition-colors"
                  >
                    <td className="px-4 py-3.5 font-semibold text-sm text-light-on-surface">
                      {exam.title}
                    </td>
                    <td className="px-4 py-3.5 text-sm text-light-on-surface-variant">
                      {exam.subject} · {exam.gradeLevel}
                    </td>
                    <td className="px-4 py-3.5 text-sm tabular-nums text-light-on-surface">
                      {examSubs.length} papers ({exam.questions.length} Qs)
                    </td>
                    <td className="px-4 py-3.5 text-sm font-semibold tabular-nums text-light-on-surface">
                      {examSubs.length > 0 ? `${avg.toFixed(1)}%` : "—"}
                    </td>
                    <td className="px-4 py-3.5">
                      {flaggedCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            const firstFlagged = examSubs.find(
                              (s) =>
                                s.needsHumanReview &&
                                s.reviewStatus !== "teacher_approved"
                            );
                            if (firstFlagged) setSelectedReviewId(firstFlagged.id);
                            setActiveSection("grading-review");
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-amber-container text-light-on-amber-container text-xs font-semibold"
                        >
                          <Flag className="w-3.5 h-3.5" />
                          <span>{flaggedCount} Needs Review</span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-emerald-container text-light-on-emerald-container text-xs font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{avgConf}% Confidence</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedScannerExamId(exam.id);
                          setActiveSection("live-scanner");
                        }}
                        className="px-3 py-1.5 rounded bg-light-primary/10 text-light-primary hover:bg-light-primary hover:text-white text-xs font-semibold transition-colors"
                      >
                        Scan Paper
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
