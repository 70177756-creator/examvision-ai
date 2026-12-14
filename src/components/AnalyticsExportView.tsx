"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  FileText,
  TrendingUp,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import {
  computeLetterGrade,
  downloadClassResultsExcel,
  downloadClassSummaryPDF,
  downloadStudentMarksheetPDF,
} from "@/lib/exportUtils";

export function AnalyticsExportView() {
  const { exams, submissions, notify } = useExamVision();
  const [selectedExamFilter, setSelectedExamFilter] = useState<string>("all");

  const filteredSubs = useMemo(
    () =>
      selectedExamFilter === "all"
        ? submissions
        : submissions.filter((s) => s.examId === selectedExamFilter),
    [selectedExamFilter, submissions]
  );

  const activeExamObj =
    selectedExamFilter === "all"
      ? exams[0]
      : exams.find((e) => e.id === selectedExamFilter) || exams[0];

  // Real-time descriptive statistics
  const stats = useMemo(() => {
    if (filteredSubs.length === 0) {
      return { avg: 0, median: 0, highest: 0, passRate: 0 };
    }
    const pcts = filteredSubs.map((s) => s.percentage).sort((a, b) => a - b);
    const avg = pcts.reduce((a, b) => a + b, 0) / pcts.length;
    const mid = Math.floor(pcts.length / 2);
    const median =
      pcts.length % 2 !== 0 ? pcts[mid] : (pcts[mid - 1] + pcts[mid]) / 2;
    const highest = pcts[pcts.length - 1];
    const passRate = (pcts.filter((p) => p >= 50).length / pcts.length) * 100;
    return { avg, median, highest, passRate };
  }, [filteredSubs]);

  // Score Distribution Histogram Bins
  const distributionBins = useMemo(() => {
    const bins = [
      { label: "90–100% (A+)", min: 90, max: 100.1, count: 0, color: "bg-emerald-600" },
      { label: "80–89% (A)", min: 80, max: 90, count: 0, color: "bg-light-primary" },
      { label: "70–79% (B)", min: 70, max: 80, count: 0, color: "bg-sky-500" },
      { label: "60–69% (C)", min: 60, max: 70, count: 0, color: "bg-amber-500" },
      { label: "< 60% (D/F)", min: -1, max: 60, count: 0, color: "bg-rose-600" },
    ];
    for (const s of filteredSubs) {
      const b = bins.find((bin) => s.percentage >= bin.min && s.percentage < bin.max);
      if (b) b.count += 1;
    }
    const maxCount = Math.max(1, ...bins.map((b) => b.count));
    return bins.map((b) => ({
      ...b,
      widthPct: Math.round((b.count / maxCount) * 100),
    }));
  }, [filteredSubs]);

  // Difficult Questions Analysis (ranked lowest mean accuracy -> highest)
  const difficultQuestions = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        examTitle: string;
        qNum: number;
        type: string;
        prompt: string;
        attempts: number;
        totalRatio: number;
        flaggedCount: number;
        missedCriteriaCounts: Record<string, number>;
      }
    >();

    for (const sub of filteredSubs) {
      const ex = exams.find((e) => e.id === sub.examId);
      for (const qr of sub.questionResults) {
        const key = `${sub.examId}_${qr.questionId}`;
        const entry = map.get(key) || {
          key,
          examTitle: ex?.title ?? sub.examId,
          qNum: qr.questionNumber,
          type: qr.questionType,
          prompt: qr.prompt,
          attempts: 0,
          totalRatio: 0,
          flaggedCount: 0,
          missedCriteriaCounts: {},
        };
        entry.attempts += 1;
        entry.totalRatio += qr.awardedMarks / Math.max(1, qr.maxMarks);
        if (qr.needsHumanReview) entry.flaggedCount += 1;
        for (const c of qr.criteriaResults) {
          if (!c.satisfied) {
            entry.missedCriteriaCounts[c.description] =
              (entry.missedCriteriaCounts[c.description] || 0) + 1;
          }
        }
        map.set(key, entry);
      }
    }

    return Array.from(map.values())
      .map((item) => {
        const avgAccuracy = (item.totalRatio / Math.max(1, item.attempts)) * 100;
        const topMissed = Object.entries(item.missedCriteriaCounts).sort(
          (a, b) => b[1] - a[1]
        )[0];
        return {
          ...item,
          avgAccuracy,
          topMissedCriterion: topMissed ? `${topMissed[0]} (${topMissed[1]}x)` : "None",
        };
      })
      .sort((a, b) => a.avgAccuracy - b.avgAccuracy);
  }, [exams, filteredSubs]);

  return (
    <div className="flex flex-col gap-6">
      {/* Filter & Export Action Bar */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <label className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant">
            Exam Cohort:
          </label>
          <select
            value={selectedExamFilter}
            onChange={(e) => setSelectedExamFilter(e.target.value)}
            className="px-3 py-2 rounded border border-light-outline-variant text-sm font-semibold bg-light-surface-container-low"
          >
            <option value="all">All Exams Combined ({submissions.length} papers)</option>
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeExamObj && (
            <button
              type="button"
              onClick={async () => {
                const cohort =
                  selectedExamFilter === "all"
                    ? submissions
                    : filteredSubs;
                await downloadClassSummaryPDF(activeExamObj, cohort);
                notify("Exported branded PDF Class Gazette with logo.png.");
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded border border-light-primary text-light-primary hover:bg-light-surface-container-low text-xs sm:text-sm font-semibold"
            >
              <FileText className="w-4 h-4" />
              <span>Export Class Gazette (PDF)</span>
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              await downloadClassResultsExcel(exams, submissions, selectedExamFilter);
              notify("Downloaded Excel (.xlsx) Class Result Sheet!");
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded bg-light-emerald text-white hover:opacity-95 text-xs sm:text-sm font-semibold shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Export Excel Result Sheet (.xlsx)</span>
          </button>
        </div>
      </section>

      {/* Real-time KPI Row */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Class Mean Score", value: `${stats.avg.toFixed(1)}%` },
          { label: "Median Score", value: `${stats.median.toFixed(1)}%` },
          { label: "Highest Score", value: `${stats.highest.toFixed(1)}%` },
          { label: "Pass Rate (>=50%)", value: `${stats.passRate.toFixed(0)}%` },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 shadow-sm"
          >
            <span className="text-xs font-semibold text-light-on-surface-variant">
              {kpi.label}
            </span>
            <p className="font-headline text-3xl font-bold text-light-on-surface mt-1 tabular-nums">
              {kpi.value}
            </p>
          </div>
        ))}
      </section>

      {/* Score Distribution Chart & Difficult Questions Side-by-Side */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Score Distribution Bar Chart */}
        <section className="lg:col-span-5 bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-light-on-surface flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-light-primary" />
              <span>Score Distribution Chart</span>
            </h3>
            <span className="text-xs text-light-on-surface-variant">
              n = {filteredSubs.length}
            </span>
          </div>

          <div className="flex flex-col gap-3.5">
            {distributionBins.map((bin) => (
              <div key={bin.label} className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>{bin.label}</span>
                  <span className="font-mono">{bin.count} students</span>
                </div>
                <div className="w-full h-3.5 rounded-full bg-light-surface-container overflow-hidden">
                  <div
                    className={`h-full ${bin.color} rounded-full transition-all duration-300`}
                    style={{ width: `${Math.max(bin.count > 0 ? 8 : 0, bin.widthPct)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Difficult Questions Leaderboard */}
        <section className="lg:col-span-7 bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-3">
          <h3 className="text-base font-semibold text-light-on-surface flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-light-amber" />
            <span>Most Difficult Questions &amp; Missed Rubric Criteria</span>
          </h3>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Question</th>
                  <th className="px-3 py-2.5 font-semibold">Avg Accuracy</th>
                  <th className="px-3 py-2.5 font-semibold">Most Missed Rubric Criterion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {difficultQuestions.slice(0, 6).map((dq) => (
                  <tr key={dq.key} className="hover:bg-light-surface-container-low">
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-light-on-surface">
                        Q{dq.qNum} ({dq.type}) · {dq.examTitle}
                      </div>
                      <div className="text-light-on-surface-variant line-clamp-1">
                        {dq.prompt}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono font-bold">
                      <span
                        className={`px-2 py-0.5 rounded ${
                          dq.avgAccuracy < 65
                            ? "bg-light-error-container text-light-on-error-container"
                            : "bg-light-secondary-container text-light-primary"
                        }`}
                      >
                        {dq.avgAccuracy.toFixed(1)}%
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-light-on-surface-variant">
                      {dq.topMissedCriterion}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Student Marksheets Table with Individual Branded PDF Download */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md overflow-x-auto shadow-sm">
        <div className="px-5 py-3.5 border-b border-light-outline-variant flex items-center justify-between">
          <h3 className="text-base font-semibold text-light-on-surface">
            Individual Student Marksheets (Branded PDF with `logo.png`)
          </h3>
        </div>
        <table className="w-full text-left border-collapse min-w-[680px]">
          <thead className="bg-light-surface-container-low border-b border-light-outline-variant text-xs font-semibold text-light-on-surface-variant">
            <tr>
              <th className="px-4 py-3">Roll Number</th>
              <th className="px-4 py-3">Candidate Name</th>
              <th className="px-4 py-3">Exam</th>
              <th className="px-4 py-3">Score</th>
              <th className="px-4 py-3">Grade</th>
              <th className="px-4 py-3 text-right">Marksheet PDF</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant text-sm">
            {filteredSubs.map((sub) => {
              const ex = exams.find((e) => e.id === sub.examId);
              return (
                <tr key={sub.id} className="hover:bg-light-surface-container-low">
                  <td className="px-4 py-3 font-mono text-xs font-bold">
                    {sub.rollNumber}
                  </td>
                  <td className="px-4 py-3 font-semibold">{sub.studentName}</td>
                  <td className="px-4 py-3 text-light-on-surface-variant">
                    {ex?.title ?? sub.examId}
                  </td>
                  <td className="px-4 py-3 font-mono font-semibold">
                    {sub.totalAwarded.toFixed(1)} / {sub.totalMax.toFixed(1)} (
                    {sub.percentage.toFixed(1)}%)
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2.5 py-0.5 rounded bg-light-secondary-container text-light-primary font-bold text-xs">
                      {computeLetterGrade(sub.percentage)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={async () => {
                        await downloadStudentMarksheetPDF(sub, ex);
                        notify(`Downloaded PDF marksheet for ${sub.studentName}.`);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
