"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Download,
  FileSpreadsheet,
  FileText,
  ScanLine,
  TrendingUp,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import {
  computeLetterGrade,
  downloadClassResultsExcel,
  downloadClassSummaryPDF,
  downloadStudentMarksheetPDF,
} from "@/lib/exportUtils";
import { QUESTION_TYPE_LABELS } from "@/lib/labels";
import { useAnimatedNumber, useVintraRiseIn } from "@/lib/motion";
import { QuestionType } from "@/types/exam";

/** Helper to build a 270-degree SVG arc path (135deg -> 405deg) like Vintra's Varietals donut */
function describe270Arc(cx: number, cy: number, r: number): string {
  const startRad = (135 * Math.PI) / 180;
  const endRad = (405 * Math.PI) / 180;
  const x1 = cx + r * Math.cos(startRad);
  const y1 = cy + r * Math.sin(startRad);
  const x2 = cx + r * Math.cos(endRad);
  const y2 = cy + r * Math.sin(endRad);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 1 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

export function AnalyticsExportView() {
  const { exams, submissions, setActiveSection, notify } = useExamVision();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [exporting,setExporting]=useState(false);
  async function exportFile(task:()=>Promise<void>){
    if(exporting)return;
    setExporting(true);
    try{await task();}catch{notify("Could not generate the report. Check connectivity and try again.");}
    finally{setExporting(false);}
  }
  const [selectedExamFilter, setSelectedExamFilter] = useState<string>("all");
  const [hoveredBarIdx, setHoveredBarIdx] = useState<number>(1); // Highlight 'A' band by default

  useVintraRiseIn(containerRef, [selectedExamFilter, submissions.length]);

  const filteredSubs = useMemo(
    () =>
      (selectedExamFilter === "all"
        ? submissions
        : submissions.filter((s) => s.examId === selectedExamFilter)
      ).filter((s) => s.reviewStatus === "teacher_approved"),
    [selectedExamFilter, submissions]
  );

  const activeExamObj =
    selectedExamFilter === "all"
      ? undefined
      : exams.find((e) => e.id === selectedExamFilter) || exams[0];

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

  const animAvg = useAnimatedNumber(stats.avg, 700, 1);
  const animMed = useAnimatedNumber(stats.median, 700, 1);
  const animHigh = useAnimatedNumber(stats.highest, 700, 1);
  const animPass = useAnimatedNumber(stats.passRate, 700, 0);

  // Vintra-style Interactive Vertical Grade Bars with Sliding Floating Tooltip
  const gradeColumns = useMemo(() => {
    const cols = [
      { short: "A+", band: "90–100%", min: 90, max: 100.1, count: 0 },
      { short: "A", band: "80–89%", min: 80, max: 90, count: 0 },
      { short: "B", band: "70–79%", min: 70, max: 80, count: 0 },
      { short: "C", band: "60–69%", min: 60, max: 70, count: 0 },
      { short: "D", band: "50–59%", min: 50, max: 60, count: 0 },
      { short: "F", band: "< 50%", min: -1, max: 50, count: 0 },
    ];
    for (const s of filteredSubs) {
      const b = cols.find((c) => s.percentage >= c.min && s.percentage < c.max);
      if (b) b.count += 1;
    }
    const maxCount = Math.max(1, ...cols.map((c) => c.count));
    return cols.map((c) => ({
      ...c,
      heightPct: Math.max(10, Math.round((c.count / maxCount) * 100)),
    }));
  }, [filteredSubs]);

  // Concentric 270-degree Arcs by Question Category Accuracy
  const typeArcs = useMemo(() => {
    const groups: {
      type: QuestionType;
      label: string;
      color: string;
      radius: number;
    }[] = [
      { type: "MCQ", label: "Multiple Choice", color: "#004AC6", radius: 74 },
      { type: "SHORT_ANSWER", label: "Short Answer", color: "#006C4A", radius: 56 },
      { type: "MATH", label: "Math / Numerical", color: "#D97706", radius: 38 },
    ];
    return groups.map((g) => {
      let earned = 0;
      let possible = 0;
      for (const s of filteredSubs) {
        for (const qr of s.questionResults) {
          if (qr.questionType === g.type) {
            earned += qr.awardedMarks;
            possible += qr.maxMarks;
          }
        }
      }
      const pct = possible > 0 ? Math.round((earned / possible) * 100) : 0;
      return { ...g, pct, hasData: possible > 0 };
    });
  }, [filteredSubs]);

  const difficultQuestions = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        examTitle: string;
        qNum: number;
        type: QuestionType;
        prompt: string;
        attempts: number;
        totalRatio: number;
        missedCriteriaCounts: Record<string, number>;
      }
    >();

    for (const sub of filteredSubs) {
      const ex = exams.find((e) => e.id === sub.examId);
      for (const qr of sub.questionResults) {
        const key = `${sub.examId}_${qr.questionId}`;
        const entry = map.get(key) || {
          key,
          examTitle: ex?.title ?? "Exam",
          qNum: qr.questionNumber,
          type: qr.questionType,
          prompt: qr.prompt,
          attempts: 0,
          totalRatio: 0,
          missedCriteriaCounts: {},
        };
        entry.attempts += 1;
        entry.totalRatio += qr.awardedMarks / Math.max(1, qr.maxMarks);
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

  if (submissions.length === 0) {
    return (
      <div className="bg-light-surface-container-lowest border border-dashed border-light-outline-variant rounded-md p-10 text-center flex flex-col items-center gap-4">
        <div className="w-12 h-12 rounded-full bg-light-secondary-container text-light-primary flex items-center justify-center">
          <BarChart3 className="w-6 h-6" />
        </div>
        <div className="flex flex-col gap-1 max-w-md">
          <h2 className="font-headline text-lg font-semibold text-light-on-surface">
            Class analytics &amp; exports will appear here
          </h2>
          <p className="text-sm text-light-on-surface-variant">
            Grade at least one student paper to unlock score distributions, difficult
            question insights, PDF marksheets, and Excel class result sheets.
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
          <span>{exams.length === 0 ? "Create an Exam First" : "Scan Student Papers"}</span>
        </button>
      </div>
    );
  }

  const activeCol = gradeColumns[hoveredBarIdx] || gradeColumns[0];
  const tooltipLeftPct = ((hoveredBarIdx + 0.5) / gradeColumns.length) * 100;

  return (
    <div ref={containerRef} className="flex flex-col gap-6">
      {/* Filter & Export Action Bar */}
      <section
        data-vintra-rise
        className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-wrap items-center justify-between gap-4"
      >
        <div className="flex items-center gap-3">
          <label className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant">
            Exam:
          </label>
          <select
            value={selectedExamFilter}
            onChange={(e) => setSelectedExamFilter(e.target.value)}
            className="px-3 py-2 rounded border border-light-outline-variant text-sm font-semibold bg-light-surface-container-low"
          >
            <option value="all">All Exams ({submissions.length} papers)</option>
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!activeExamObj&&<span className="text-xs">Select an examination for its class PDF.</span>}
          {activeExamObj && (
            <button
              type="button"
              disabled={exporting||!filteredSubs.length} onClick={()=>void exportFile(async()=>{
                const cohort =
                  selectedExamFilter === "all" ? submissions : filteredSubs;
                await downloadClassSummaryPDF(activeExamObj, cohort);
                notify("Downloaded Class Result Sheet (PDF).");
              })}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded border border-light-primary text-light-primary hover:bg-light-surface-container-low text-xs sm:text-sm font-semibold"
            >
              <FileText className="w-4 h-4" />
              <span>Class Result Sheet (PDF)</span>
            </button>
          )}

          <button
            type="button"
            disabled={exporting||!filteredSubs.length} onClick={()=>void exportFile(async()=>{
              await downloadClassResultsExcel(exams, submissions, selectedExamFilter);
              notify("Downloaded Excel (.xlsx) Class Result Sheet.");
            })}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded bg-light-emerald text-white hover:opacity-95 text-xs sm:text-sm font-semibold shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Export Excel (.xlsx)</span>
          </button>
        </div>
      </section>

      {/* Summary Statistics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Class Average", value: `${animAvg}%` },
          { label: "Median Score", value: `${animMed}%` },
          { label: "Highest Score", value: `${animHigh}%` },
          { label: "Pass Rate (≥ 50%)", value: `${animPass}%` },
        ].map((kpi, idx) => (
          <div
            key={kpi.label}
            data-vintra-rise
            data-vintra-delay={String(50 + idx * 50)}
            className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 shadow-sm"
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

      {/* Vintra-Style Interactive Bar Chart + Concentric 270° Arcs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Interactive Vertical Bars with Floating Sliding Tooltip */}
        <section
          data-vintra-rise
          data-vintra-delay="140"
          className="vintra-glass-card lg:col-span-7 bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-4"
        >
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-light-on-surface flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-light-primary" />
                <span>Grade Distribution</span>
              </h3>
              <p className="text-xs text-light-on-surface-variant">
                Hover or tap any grade column to inspect student count
              </p>
            </div>
            <span className="text-xs font-mono font-semibold text-light-on-surface-variant">
              {filteredSubs.length} {filteredSubs.length === 1 ? "paper" : "papers"}
            </span>
          </div>

          <div className="relative pt-10 pb-2 px-2">
            {/* Sliding Floating Tooltip (transitions left over 0.25s cubic-bezier(.22,1,.36,1)) */}
            <div
              style={{
                left: `${tooltipLeftPct}%`,
                transform: "translateX(-50%)",
                transition: "left 0.25s cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              className="pointer-events-none absolute top-0 z-10 px-3 py-1 rounded-full bg-sidebar text-white text-xs font-semibold whitespace-nowrap shadow-md"
            >
              Grade {activeCol.short} ({activeCol.band}) · {activeCol.count}{" "}
              {activeCol.count === 1 ? "student" : "students"}
            </div>

            <div className="h-44 grid grid-cols-6 gap-3 items-end border-b border-light-outline-variant pb-2">
              {gradeColumns.map((col, idx) => {
                const isHighlighted = idx === hoveredBarIdx;
                return (
                  <button
                    key={col.short}
                    type="button"
                    onMouseEnter={() => setHoveredBarIdx(idx)}
                    onClick={() => setHoveredBarIdx(idx)}
                    className="h-full flex flex-col justify-end items-center group focus:outline-none"
                  >
                    <div
                      style={{
                        height: `${col.heightPct}%`,
                        transition:
                          "height 0.55s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.2s",
                      }}
                      className={`w-full max-w-[44px] rounded-t-md relative transition-all ${
                        isHighlighted
                          ? "bg-gradient-to-b from-blue-500 to-light-primary shadow-[0_0_16px_rgba(0,74,198,0.28)]"
                          : "bg-light-secondary-container group-hover:bg-blue-200"
                      }`}
                    >
                      {isHighlighted && (
                        <span className="w-2.5 h-2.5 rounded-full bg-white ring-2 ring-light-primary absolute -top-1.5 left-1/2 -translate-x-1/2" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-6 gap-3 pt-2 text-center text-xs font-semibold text-light-on-surface-variant">
              {gradeColumns.map((col, idx) => (
                <span
                  key={col.short}
                  className={idx === hoveredBarIdx ? "text-light-primary font-bold" : ""}
                >
                  {col.short}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Concentric 270-Degree Arcs (Accuracy by Question Type) */}
        <section
          data-vintra-rise
          data-vintra-delay="200"
          className="vintra-glass-card lg:col-span-5 bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col justify-between gap-4"
        >
          <div>
            <h3 className="text-base font-semibold text-light-on-surface">
              Accuracy by Question Type
            </h3>
            <p className="text-xs text-light-on-surface-variant">
              Average marks earned across question formats
            </p>
          </div>

          <div className="flex items-center justify-around gap-4 py-2">
            <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 184 184" className="w-full h-full">
                {typeArcs.map((arc) => {
                  const d = describe270Arc(92, 92, arc.radius);
                  return (
                    <g key={arc.type}>
                      <path
                        d={d}
                        fill="none"
                        stroke="rgba(25, 27, 35, 0.08)"
                        strokeWidth={12}
                        strokeLinecap="round"
                        pathLength={100}
                      />
                      <path
                        d={d}
                        fill="none"
                        stroke={arc.color}
                        strokeWidth={12}
                        strokeLinecap="round"
                        pathLength={100}
                        strokeDasharray={`${Math.min(98, arc.pct)} 100`}
                        style={{
                          transition:
                            "stroke-dasharray 0.8s cubic-bezier(0.22, 1, 0.36, 1)",
                        }}
                      />
                    </g>
                  );
                })}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="font-headline text-2xl font-bold tabular-nums">
                  {animAvg}%
                </span>
                <span className="text-[11px] text-light-on-surface-variant">
                  Overall
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              {typeArcs.map((arc) => (
                <div key={arc.type} className="flex flex-col">
                  <span className="flex items-center gap-2 text-xs text-light-on-surface-variant">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: arc.color }}
                    />
                    <span>{arc.label}</span>
                  </span>
                  <span className="font-headline text-lg font-bold tabular-nums pl-4">
                    {arc.hasData ? `${arc.pct}%` : "—"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Hardest Questions Leaderboard */}
      <section
        data-vintra-rise
        data-vintra-delay="240"
        className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-3"
      >
        <h3 className="text-base font-semibold text-light-on-surface flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-light-amber" />
          <span>Hardest Questions &amp; Most Missed Points</span>
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Question</th>
                <th className="px-3 py-2.5 font-semibold">Average Score</th>
                <th className="px-3 py-2.5 font-semibold">Most Missed Point</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {difficultQuestions.slice(0, 6).map((dq) => (
                <tr key={dq.key} className="hover:bg-light-surface-container-low">
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-light-on-surface">
                      Q{dq.qNum} ({QUESTION_TYPE_LABELS[dq.type]}) · {dq.examTitle}
                    </div>
                    <div className="text-light-on-surface-variant line-clamp-1">
                      {dq.prompt}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 font-mono font-bold tabular-nums">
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

      {/* Individual Student Marksheets Table */}
      <section
        data-vintra-rise
        data-vintra-delay="280"
        className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md overflow-x-auto shadow-sm"
      >
        <div className="px-5 py-3.5 border-b border-light-outline-variant flex items-center justify-between">
          <h3 className="text-base font-semibold text-light-on-surface">
            Student Marksheets
          </h3>
        </div>
        <table className="w-full text-left border-collapse min-w-[680px]">
          <thead className="bg-light-surface-container-low border-b border-light-outline-variant text-xs font-semibold text-light-on-surface-variant">
            <tr>
              <th className="px-4 py-3">Roll Number</th>
              <th className="px-4 py-3">Student Name</th>
              <th className="px-4 py-3">Exam</th>
              <th className="px-4 py-3">Score</th>
              <th className="px-4 py-3">Grade</th>
              <th className="px-4 py-3 text-right">Marksheet</th>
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
                    {ex?.title ?? "Exam"}
                  </td>
                  <td className="px-4 py-3 font-mono font-semibold tabular-nums">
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
                      disabled={exporting||!filteredSubs.length} onClick={()=>void exportFile(async()=>{
                        await downloadStudentMarksheetPDF(sub, ex);
                        notify(`Downloaded PDF marksheet for ${sub.studentName}.`);
                      })}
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
