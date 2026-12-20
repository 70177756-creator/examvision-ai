"use client";

import React, { useMemo } from "react";
import {
  ArrowRight,
  BarChart3,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  FileText,
  FileUp,
  ScanLine,
  Sparkles,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import {
  EmptyState,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
} from "@/components/ui/Primitives";

export function DashboardView() {
  const {
    exams,
    submissions,
    currentUser,
    setActiveSection,
    setSelectedScannerExamId,
    setSelectedReviewId,
  } = useExamVision();

  const totalExams = exams.length;
  const totalGraded = submissions.length;

  const pendingReview = useMemo(
    () =>
      submissions.filter(
        (s) => s.needsHumanReview && s.reviewStatus !== "teacher_approved"
      ),
    [submissions]
  );

  const completedCount = useMemo(
    () =>
      submissions.filter(
        (s) => !s.needsHumanReview || s.reviewStatus === "teacher_approved"
      ).length,
    [submissions]
  );

  const gradingProgressPct =
    totalGraded > 0 ? Math.round((completedCount / totalGraded) * 100) : 0;

  const recentExams = useMemo(() => exams.slice(0, 5), [exams]);
  const recentSubmissions = useMemo(() => submissions.slice(0, 6), [submissions]);

  const examById = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of exams) map.set(e.id, e.title);
    return map;
  }, [exams]);

  const firstName = (currentUser?.name || "Educator").split(" ")[0];

  const quickActions = [
    {
      label: "Create Exam",
      description: "Build a new exam and structured marking rubric",
      icon: FilePlus2,
      tone: "bg-blue-50 text-blue-600 ring-blue-100",
      onClick: () => setActiveSection("create-exam"),
    },
    {
      label: "Upload Question Paper",
      description: "Extract questions automatically from PDF or image",
      icon: FileUp,
      tone: "bg-indigo-50 text-indigo-600 ring-indigo-100",
      onClick: () => setActiveSection("create-exam"),
    },
    {
      label: "Add Teacher Solution",
      description: "Attach official solutions and match criteria",
      icon: BookOpenCheck,
      tone: "bg-emerald-50 text-emerald-600 ring-emerald-100",
      onClick: () => setActiveSection("create-exam"),
    },
    {
      label: "Scan Answer Papers",
      description: "Capture student sheets via camera or upload",
      icon: ScanLine,
      tone: "bg-blue-50 text-blue-600 ring-blue-100",
      onClick: () => setActiveSection("live-scanner"),
    },
    {
      label: "Review Results",
      description: "Verify AI deductions and export marksheets",
      icon: BarChart3,
      tone: "bg-amber-50 text-amber-600 ring-amber-100",
      onClick: () =>
        setActiveSection(
          pendingReview.length > 0 ? "grading-review" : "analytics"
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Overview"
        title={`Welcome back, ${firstName}`}
        description="Manage examination rubrics, scan handwritten answer sheets, and verify AI-assisted marking from one workspace."
        actions={
          <>
            <button
              type="button"
              onClick={() => setActiveSection("create-exam")}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors shadow-saas-sm"
            >
              <FilePlus2 className="w-4 h-4 text-indigo-600" />
              <span>Create Exam</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("live-scanner")}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors shadow-saas-sm"
            >
              <ScanLine className="w-4 h-4" />
              <span>Scan Answer Papers</span>
            </button>
          </>
        }
      />

      {/* Real Workspace Metrics (Zero Fabricated Numbers) */}
      <section
        aria-label="Workspace metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
      >
        <StatCard
          label="Total Exams"
          value={totalExams}
          icon={FileText}
          tone="blue"
          badge={
            <StatusBadge tone={totalExams > 0 ? "blue" : "slate"}>
              {totalExams > 0 ? "Configured" : "None yet"}
            </StatusBadge>
          }
          subtext={
            totalExams > 0
              ? `${exams.filter((e) => e.approval).length} with approved rubric versions`
              : "Create your first exam to begin"
          }
        />

        <StatCard
          label="Papers Graded"
          value={totalGraded}
          icon={Sparkles}
          tone="indigo"
          badge={
            <StatusBadge tone={totalGraded > 0 ? "indigo" : "slate"}>
              LLM Graded
            </StatusBadge>
          }
          subtext={
            totalGraded > 0
              ? `${completedCount} finalized · ${pendingReview.length} awaiting check`
              : "No student submissions graded yet"
          }
        />

        <StatCard
          label="Pending Review"
          value={pendingReview.length}
          icon={ClipboardCheck}
          tone={pendingReview.length > 0 ? "amber" : "emerald"}
          badge={
            <StatusBadge tone={pendingReview.length > 0 ? "amber" : "emerald"}>
              {pendingReview.length > 0 ? "Action needed" : "All clear"}
            </StatusBadge>
          }
          subtext={
            pendingReview.length > 0
              ? "Flagged answers or low-confidence extractions"
              : "No papers currently waiting for review"
          }
        />

        <StatCard
          label="Grading Progress"
          value={totalGraded > 0 ? `${gradingProgressPct}%` : "0%"}
          icon={CheckCircle2}
          tone="emerald"
          subtext={
            totalGraded > 0
              ? `${completedCount} of ${totalGraded} papers finalized`
              : "Progress updates as papers are graded"
          }
          footer={
            <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden mt-0.5">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${gradingProgressPct}%` }}
              />
            </div>
          }
        />
      </section>

      {/* Primary Workflow Actions */}
      <SectionCard
        title="Quick Actions"
        description="Jump directly into exam preparation, paper scanning, or final review."
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {quickActions.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.label}
                type="button"
                onClick={action.onClick}
                className="group text-left p-4 rounded-lg border border-slate-200/90 bg-slate-50/50 hover:bg-white hover:border-indigo-200 hover:shadow-saas-hover transition-all flex flex-col justify-between gap-3"
              >
                <span
                  className={`w-9 h-9 rounded-md ring-1 flex items-center justify-center ${action.tone}`}
                >
                  <Icon className="w-[18px] h-[18px]" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-slate-900 group-hover:text-indigo-700 transition-colors flex items-center justify-between gap-1">
                    <span>{action.label}</span>
                    <ArrowRight className="w-3.5 h-3.5 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all text-indigo-600 shrink-0" />
                  </p>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    {action.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </SectionCard>

      {/* Recent Exams & Recent Grading Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <SectionCard
          className="xl:col-span-7"
          title="Recent Exams"
          description="Your latest configured examinations and rubric approval status."
          headerRight={
            exams.length > 0 ? (
              <button
                type="button"
                onClick={() => setActiveSection("create-exam")}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1"
              >
                <span>Manage all</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : undefined
          }
          bodyClassName="p-0"
        >
          {recentExams.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No exams created yet"
              description="Create an exam manually or upload a question paper and teacher solution to generate a structured rubric."
              actions={
                <button
                  type="button"
                  onClick={() => setActiveSection("create-exam")}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors"
                >
                  <FilePlus2 className="w-4 h-4" />
                  <span>Create Your First Exam</span>
                </button>
              }
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {recentExams.map((exam) => {
                const subCount = submissions.filter(
                  (s) => s.examId === exam.id
                ).length;
                return (
                  <div
                    key={exam.id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {exam.title}
                        </p>
                        {exam.approval ? (
                          <StatusBadge tone="emerald">
                            Approved v{exam.approval.version}
                          </StatusBadge>
                        ) : (
                          <StatusBadge tone="slate">Draft Rubric</StatusBadge>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {exam.subject}
                        {exam.gradeLevel ? ` · ${exam.gradeLevel}` : ""} ·{" "}
                        {exam.questions.length} question
                        {exam.questions.length === 1 ? "" : "s"} ·{" "}
                        {exam.totalMarks} marks · {subCount} graded
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setActiveSection("create-exam")}
                        className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors"
                      >
                        Edit Rubric
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedScannerExamId(exam.id);
                          setActiveSection("live-scanner");
                        }}
                        className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5"
                      >
                        <ScanLine className="w-3.5 h-3.5" />
                        <span>Scan</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>

        <SectionCard
          className="xl:col-span-5"
          title="Recent Grading Activity"
          description="Latest evaluated student submissions and review states."
          headerRight={
            submissions.length > 0 ? (
              <button
                type="button"
                onClick={() => setActiveSection("grading-review")}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1"
              >
                <span>Open queue</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : undefined
          }
          bodyClassName="p-0"
        >
          {recentSubmissions.length === 0 ? (
            <EmptyState
              icon={ScanLine}
              title="No graded papers yet"
              description="Once you scan or upload student answer sheets, live grading results and review flags will appear here."
              actions={
                <button
                  type="button"
                  onClick={() => setActiveSection("live-scanner")}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors"
                >
                  <ScanLine className="w-4 h-4 text-blue-600" />
                  <span>Go to Scan &amp; Grade</span>
                </button>
              }
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {recentSubmissions.map((sub) => {
                const isPending =
                  sub.needsHumanReview && sub.reviewStatus !== "teacher_approved";
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSelectedReviewId(sub.id);
                      setActiveSection("grading-review");
                    }}
                    className="w-full text-left px-5 py-3.5 hover:bg-slate-50/80 transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {sub.studentName || "Candidate"}{" "}
                        <span className="font-mono text-xs font-normal text-slate-500">
                          ({sub.rollNumber})
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 truncate mt-0.5">
                        {examById.get(sub.examId) || "Examination"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      {sub.reviewStatus === "teacher_approved" ? (
                        <span className="text-sm font-bold text-slate-900 tabular-nums">
                          {sub.totalAwarded}/{sub.totalMax} ({sub.percentage}%)
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-slate-500">
                          Final grade hidden
                        </span>
                      )}
                      <StatusBadge tone={isPending ? "amber" : "emerald"}>
                        {sub.reviewStatus === "teacher_approved"
                          ? "Approved"
                          : sub.reviewStatus === "rejected"
                          ? "Rejected"
                          : "Needs Approval"}
                      </StatusBadge>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
