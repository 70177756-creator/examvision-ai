"use client";

import React from "react";
import {
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  FilePlus2,
  Flag,
  ScanLine,
  TrendingUp,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";

export function DashboardView() {
  const {
    exams,
    submissions,
    currentUser,
    setActiveSection,
    setSelectedScannerExamId,
    setSelectedReviewId,
    openGuide,
  } = useExamVision();

  const totalGraded = submissions.length;
  const classAvg =
    totalGraded > 0
      ? submissions.reduce((acc, s) => acc + s.percentage, 0) / totalGraded
      : 0;
  const pendingReview = submissions.filter(
    (s) => s.needsHumanReview && s.reviewStatus !== "teacher_approved"
  );
  const readyCount = submissions.filter(
    (s) => !s.needsHumanReview || s.reviewStatus === "teacher_approved"
  ).length;

  const firstName = (currentUser?.name || "Teacher").split(" ")[0];

  return (
    <div className="flex flex-col gap-6">
      {/* Welcome Banner */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div className="flex flex-col gap-1.5 max-w-xl">
          <h2 className="font-headline text-[22px] leading-7 font-semibold text-light-on-surface">
            Welcome, {firstName}
          </h2>
          <p className="text-sm text-light-on-surface-variant">
            {exams.length === 0
              ? "Get started by creating your first exam and marking scheme, then scan student answer sheets with your camera."
              : "Scan handwritten answer sheets with your camera or upload photos and PDFs to grade papers in seconds."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={openGuide}
            className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low text-light-on-surface font-semibold text-sm transition-colors"
          >
            <BookOpen className="w-4 h-4 text-light-primary" />
            <span>How It Works</span>
          </button>
          {exams.length === 0 ? (
            <button
              type="button"
              onClick={() => setActiveSection("create-exam")}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded bg-light-primary text-light-on-primary hover:bg-light-primary-container transition-colors shadow-sm font-semibold text-sm"
            >
              <FilePlus2 className="w-5 h-5" />
              <span>Create First Exam</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveSection("live-scanner")}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded bg-light-primary text-light-on-primary hover:bg-light-primary-container transition-colors shadow-sm font-semibold text-sm"
            >
              <ScanLine className="w-5 h-5" />
              <span>Start Scanning</span>
            </button>
          )}
        </div>
      </section>

      {/* 4 Overview Summary Cards */}
      <section
        aria-label="Overview metrics"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Your Exams
            </h3>
            <ClipboardList className="w-5 h-5 text-light-primary" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {exams.length}
            </p>
            <span className="text-xs font-semibold text-light-on-surface-variant">
              Active
            </span>
          </div>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Papers Graded
            </h3>
            <FileCheck2 className="w-5 h-5 text-light-emerald" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {totalGraded}
            </p>
            <span className="text-xs font-semibold text-light-emerald">
              {readyCount} finalized
            </span>
          </div>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-3">
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Class Average
            </h3>
            <TrendingUp className="w-5 h-5 text-light-primary" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {totalGraded > 0 ? `${classAvg.toFixed(1)}%` : "—"}
            </p>
            <span className="text-xs font-semibold text-light-on-surface-variant">
              {totalGraded > 0 ? "Across graded papers" : "No papers yet"}
            </span>
          </div>
        </article>

        <article
          onClick={() => setActiveSection("grading-review")}
          className="cursor-pointer bg-light-surface-container-lowest border border-light-outline-variant hover:border-amber-500 rounded-md p-5 shadow-sm flex flex-col justify-between gap-3 transition-colors"
        >
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Papers to Review
            </h3>
            <Flag className="w-5 h-5 text-light-amber" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {pendingReview.length}
            </p>
            <span className="text-xs font-semibold text-light-amber">
              {pendingReview.length > 0 ? "Needs your check" : "All clear"}
            </span>
          </div>
        </article>
      </section>

      {/* Active Exams Table or First-Time Empty State */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-light-on-surface">
            Your Exams
          </h2>
          {exams.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveSection("analytics")}
              className="text-sm font-semibold text-light-primary hover:underline"
            >
              View Results &amp; Reports →
            </button>
          )}
        </div>

        {exams.length === 0 ? (
          <div className="bg-light-surface-container-lowest border border-dashed border-light-outline-variant rounded-md p-8 text-center flex flex-col items-center gap-4">
            <div className="w-12 h-12 rounded-full bg-light-secondary-container text-light-primary flex items-center justify-center">
              <FilePlus2 className="w-6 h-6" />
            </div>
            <div className="flex flex-col gap-1 max-w-md">
              <h3 className="font-headline text-lg font-semibold text-light-on-surface">
                No exams created yet
              </h3>
              <p className="text-sm text-light-on-surface-variant">
                Create an exam with your questions and marking points first. Once saved,
                you can scan and grade student papers right away.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setActiveSection("create-exam")}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-sm font-semibold shadow-sm"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>Create Your First Exam</span>
              </button>
              <button
                type="button"
                onClick={openGuide}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low text-sm font-semibold"
              >
                <BookOpen className="w-4 h-4 text-light-primary" />
                <span>Read Quick Guide</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md overflow-x-auto shadow-sm">
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                    Exam Title
                  </th>
                  <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                    Subject &amp; Class
                  </th>
                  <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                    Papers Graded
                  </th>
                  <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                    Average Score
                  </th>
                  <th className="px-4 py-3 text-xs font-semibold text-light-on-surface-variant">
                    Status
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
                        {examSubs.length} papers ({exam.questions.length} questions)
                      </td>
                      <td className="px-4 py-3.5 text-sm font-semibold tabular-nums text-light-on-surface">
                        {examSubs.length > 0 ? `${avg.toFixed(1)}%` : "—"}
                      </td>
                      <td className="px-4 py-3.5">
                        {examSubs.length === 0 ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-surface-container text-light-on-surface-variant text-xs font-semibold">
                            Ready to scan
                          </span>
                        ) : flaggedCount > 0 ? (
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
                            <span>{flaggedCount} to review</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-emerald-container text-light-on-emerald-container text-xs font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>All verified</span>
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
        )}
      </section>
    </div>
  );
}
