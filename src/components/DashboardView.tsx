"use client";

import React, { useMemo, useRef } from "react";
import {
  BookOpen,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  FileCheck2,
  FilePlus2,
  Flag,
  ScanLine,
  TrendingUp,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { useAnimatedNumber, useVintraRiseIn } from "@/lib/motion";

/** Vintra-inspired 28-tick semicircle radial gauge in our Royal Blue / Emerald theme */
function SemicircleTickGauge({ percentage }: { percentage: number }) {
  const totalTicks = 28;
  const activeCount = Math.round((Math.max(0, Math.min(100, percentage)) / 100) * totalTicks);

  return (
    <svg viewBox="0 0 182 68" className="w-full h-12 overflow-visible" aria-hidden="true">
      {Array.from({ length: totalTicks }).map((_, i) => {
        const angleDeg = 180 - (i / (totalTicks - 1)) * 180;
        const rad = (angleDeg * Math.PI) / 180;
        const cx = 91;
        const cy = 62;
        const r1 = 44;
        const r2 = 57;
        const x1 = cx + r1 * Math.cos(rad);
        const y1 = cy - r1 * Math.sin(rad);
        const x2 = cx + r2 * Math.cos(rad);
        const y2 = cy - r2 * Math.sin(rad);
        const lit = i < activeCount;
        const stroke = lit
          ? percentage >= 75
            ? "#006C4A"
            : "#004AC6"
          : "rgba(25, 27, 35, 0.11)";
        return (
          <line
            key={i}
            x1={x1.toFixed(1)}
            y1={y1.toFixed(1)}
            x2={x2.toFixed(1)}
            y2={y2.toFixed(1)}
            stroke={stroke}
            strokeWidth={3.6}
            strokeLinecap="round"
            style={{
              transition: `stroke 0.35s cubic-bezier(0.22, 1, 0.36, 1) ${i * 14}ms`,
            }}
          />
        );
      })}
    </svg>
  );
}

/** Vintra-inspired animated lollipop series showing recent graded paper scores */
function RecentPapersLollipops({ percentages }: { percentages: number[] }) {
  const slots = 10;
  const recent = percentages.slice(0, slots).reverse();
  return (
    <svg viewBox="0 0 182 40" className="w-full h-9" aria-hidden="true">
      {Array.from({ length: slots }).map((_, i) => {
        const val = recent[i];
        const hasVal = typeof val === "number";
        const norm = hasVal ? Math.max(0.18, Math.min(1, val / 100)) : 0.15;
        const x = 9 + i * 18;
        const topY = 36 - norm * 28;
        return (
          <g
            key={i}
            style={{
              transformOrigin: `${x}px 36px`,
              transition: `transform 0.55s cubic-bezier(0.22, 1, 0.36, 1) ${i * 35}ms`,
            }}
          >
            <line
              x1={x}
              y1={36}
              x2={x}
              y2={topY}
              stroke={hasVal ? "rgba(0, 108, 74, 0.45)" : "rgba(25, 27, 35, 0.12)"}
              strokeWidth={1.6}
            />
            <circle
              cx={x}
              cy={topY}
              r={2.9}
              fill={hasVal ? "#006C4A" : "rgba(25, 27, 35, 0.16)"}
            />
          </g>
        );
      })}
    </svg>
  );
}

export function DashboardView() {
  const {
    exams,
    submissions,
    currentUser,
    quota,
    setActiveSection,
    setSelectedScannerExamId,
    setSelectedReviewId,
    openGuide,
  } = useExamVision();

  const containerRef = useRef<HTMLDivElement | null>(null);
  useVintraRiseIn(containerRef, [exams.length, submissions.length]);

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

  const animExams = useAnimatedNumber(exams.length, 650, 0);
  const animGraded = useAnimatedNumber(totalGraded, 700, 0);
  const animAvg = useAnimatedNumber(classAvg, 780, 1);
  const animPending = useAnimatedNumber(pendingReview.length, 650, 0);

  const recentPcts = useMemo(
    () => submissions.map((s) => s.percentage),
    [submissions]
  );

  const firstName = (currentUser?.name || "Teacher").split(" ")[0];
  const isOwner = currentUser?.role === "admin";

  return (
    <div ref={containerRef} className="flex flex-col gap-6">
      {/* Welcome Banner */}
      <section
        data-vintra-rise
        className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-5"
      >
        <div className="flex flex-col gap-1.5 max-w-xl">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-headline text-[22px] leading-7 font-semibold text-light-on-surface">
              Welcome, {firstName}
            </h2>
            {quota && !isOwner && (
              <button
                type="button"
                onClick={() => setActiveSection("pricing")}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-light-secondary-container text-light-primary text-xs font-bold hover:opacity-90 transition-opacity"
              >
                <CreditCard className="w-3 h-3" />
                <span>
                  {quota.remaining}/{quota.limit} scans left {quota.periodLabel}
                </span>
              </button>
            )}
          </div>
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

      {/* 4 Overview Summary Cards with Vintra-Style Animated Gauges & Sparklines */}
      <section
        aria-label="Overview metrics"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        {/* Tile 1: Active Exams + Segmented Readiness Bar */}
        <article
          data-vintra-rise
          data-vintra-delay="60"
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-3"
        >
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Your Exams
            </h3>
            <ClipboardList className="w-5 h-5 text-light-primary" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {animExams}
            </p>
            <span className="px-2 py-0.5 rounded-full bg-light-secondary-container text-light-primary text-[11px] font-bold">
              Active
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5 pt-1">
            {[0, 1, 2, 3].map((seg) => (
              <div
                key={seg}
                className="h-2 rounded-sm bg-light-surface-container overflow-hidden"
              >
                <div
                  className="h-full bg-light-primary transition-all duration-500"
                  style={{ width: exams.length > seg ? "100%" : "0%" }}
                />
              </div>
            ))}
          </div>
        </article>

        {/* Tile 2: Papers Graded + Lollipop Chart */}
        <article
          data-vintra-rise
          data-vintra-delay="120"
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-2"
        >
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Papers Graded
            </h3>
            <FileCheck2 className="w-5 h-5 text-light-emerald" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {animGraded}
            </p>
            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-light-emerald text-[11px] font-bold">
              {readyCount} finalized
            </span>
          </div>
          <RecentPapersLollipops percentages={recentPcts} />
        </article>

        {/* Tile 3: Class Average + 28-Tick Semicircle Gauge */}
        <article
          data-vintra-rise
          data-vintra-delay="180"
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-1"
        >
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Class Average
            </h3>
            <TrendingUp className="w-5 h-5 text-light-primary" />
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-3xl font-bold text-light-on-surface tabular-nums">
              {totalGraded > 0 ? `${animAvg}%` : "—"}
            </p>
            <span className="text-[11px] font-semibold text-light-on-surface-variant">
              {totalGraded > 0 ? "Mean score" : "No papers yet"}
            </span>
          </div>
          <SemicircleTickGauge percentage={totalGraded > 0 ? classAvg : 0} />
        </article>

        {/* Tile 4: Papers to Review + Pulsing Ping Ring */}
        <article
          data-vintra-rise
          data-vintra-delay="240"
          onClick={() => setActiveSection("grading-review")}
          className="vintra-glass-card cursor-pointer bg-light-surface-container-lowest border border-light-outline-variant hover:border-amber-500 rounded-md p-5 shadow-sm flex flex-col justify-between gap-3 transition-colors"
        >
          <header className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-light-on-surface-variant">
              Papers to Review
            </h3>
            <span className={pendingReview.length > 0 ? "vintra-ping-dot rounded-full" : ""}>
              <Flag className="w-5 h-5 text-light-amber" />
            </span>
          </header>
          <div className="flex items-baseline justify-between">
            <p className="font-headline text-4xl font-bold text-light-on-surface tabular-nums">
              {animPending}
            </p>
            <span className="px-2 py-0.5 rounded-full bg-light-amber-container text-light-on-amber-container text-[11px] font-bold">
              {pendingReview.length > 0 ? "Needs your check" : "All clear"}
            </span>
          </div>
          <p className="text-[11px] text-light-on-surface-variant">
            Click to review flagged answers &amp; approve marks
          </p>
        </article>
      </section>

      {/* Active Exams Table or First-Time Empty State */}
      <section data-vintra-rise data-vintra-delay="260" className="flex flex-col gap-3">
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
          <div className="vintra-glass-card bg-light-surface-container-lowest border border-dashed border-light-outline-variant rounded-md p-8 text-center flex flex-col items-center gap-4">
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
          <div className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md overflow-x-auto shadow-sm">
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
