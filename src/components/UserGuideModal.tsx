"use client";

import React, { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  FilePlus2,
  Flag,
  HelpCircle,
  LayoutDashboard,
  ScanLine,
  X,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { useVintraModalEntrance } from "@/lib/motion";
import { NavSection } from "@/types/exam";

interface GuideStep {
  badge: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  targetSection?: NavSection;
  targetButtonLabel?: string;
  bullets: { heading: string; detail: string }[];
}

const GUIDE_STEPS: GuideStep[] = [
  {
    badge: "Welcome",
    title: "How ExamVision AI Works",
    subtitle:
      "Grade handwritten answer sheets in four simple steps — from setting up your exam to downloading finished marksheets.",
    icon: HelpCircle,
    bullets: [
      {
        heading: "1. Create your exam & marking scheme",
        detail:
          "Add questions (Multiple Choice, Fill in the Blank, Short Answer, or Math) and set exact marks for each point.",
      },
      {
        heading: "2. Scan student answer sheets",
        detail:
          "Use your phone or laptop camera (or upload photos/PDFs) and select Read with NVIDIA OCR on each reviewed page.",
      },
      {
        heading: "3. Review flagged answers",
        detail:
          "Any unclear handwriting or borderline answer is placed in Review Papers so you always have the final say.",
      },
      {
        heading: "4. Download marksheets & class reports",
        detail:
          "Export individual student PDF marksheets, class summary PDFs, and Excel (.xlsx) result sheets.",
      },
    ],
  },
  {
    badge: "Tab 1 · Dashboard",
    title: "Your Home Overview",
    subtitle:
      "The Dashboard shows your active exams, total papers graded, class average, and any papers waiting for your review.",
    icon: LayoutDashboard,
    targetSection: "dashboard",
    targetButtonLabel: "Go to Dashboard",
    bullets: [
      {
        heading: "Quick-action buttons (top right)",
        detail:
          "Use 'New Exam' to create a test paper or 'Scan Papers' to jump straight into scanning student sheets.",
      },
      {
        heading: "Summary cards",
        detail:
          "See Active Exams, Papers Graded, Class Average, and Papers to Review at a glance. Click 'Papers to Review' to open pending checks.",
      },
      {
        heading: "Your Exams table",
        detail:
          "Click 'Scan Paper' next to any exam in the table to start grading sheets for that specific test.",
      },
    ],
  },
  {
    badge: "Tab 2 · Exams & Marking",
    title: "Set Up Questions & Marking Points",
    subtitle:
      "Create an exam paper once, define how marks are awarded, and reuse it for your entire class.",
    icon: FilePlus2,
    targetSection: "create-exam",
    targetButtonLabel: "Create Your First Exam",
    bullets: [
      {
        heading: "+ New Exam",
        detail:
          "Enter the exam title, subject, and class/grade level (for example, 'Midterm Physics — Grade 11').",
      },
      {
        heading: "Four question types",
        detail:
          "Click '+ Multiple Choice', '+ Fill in the Blank', '+ Short Answer', or '+ Math / Numerical' to add questions.",
      },
      {
        heading: "Marking points & weights",
        detail:
          "Break each question into clear marking points (e.g. 'Correct formula — 2 marks', 'Correct unit — 1 mark') and click 'Save Exam'.",
      },
    ],
  },
  {
    badge: "Tab 3 · Scan Papers",
    title: "Capture Handwritten Sheets",
    subtitle:
      "Scan multi-page student papers hands-free with your camera, or upload existing photos and PDFs.",
    icon: ScanLine,
    targetSection: "live-scanner",
    targetButtonLabel: "Open Scanner",
    bullets: [
      {
        heading: "Auto-capture camera mode",
        detail:
          "Tap 'Start Camera' and hold the page steady for ~1 second. A green flash confirms capture — flip to the next page to continue.",
      },
      {
        heading: "Upload Photo or PDF",
        detail:
          "Already photographed the sheets? Click 'Upload Photo / PDF' to select one or multiple files from your device.",
      },
      {
        heading: "Enter student details & click 'Grade Paper'",
        detail:
          "Fill in the Student Name and Roll Number, verify the extracted answers, and press 'Grade Paper'. Each question saves separately. Use Resume to continue an interrupted paper. Check unscored answers and enter teacher marks if needed.",
      },
    ],
  },
  {
    badge: "Tab 4 & 5 · Review & Results",
    title: "Approve Marks & Export Reports",
    subtitle:
      "Check any uncertain answers, adjust marks with one click, and download official class result sheets.",
    icon: BarChart3,
    targetSection: "analytics",
    targetButtonLabel: "View Results & Reports",
    bullets: [
      {
        heading: "Review Papers tab",
        detail:
          "Edit any misread handwriting and click 'Re-grade Answer', toggle individual marking points on/off, or enter a custom mark and click 'Approve Paper'.",
      },
      {
        heading: "Results & Reports tab",
        detail:
          "Inspect score distribution and the hardest questions across your class to spot topics students struggled with.",
      },
      {
        heading: "One-click PDF & Excel downloads",
        detail:
          "Download individual student PDF marksheets, a full Class Result Sheet (PDF), or an Excel (.xlsx) workbook.",
      },
    ],
  },
];

export function UserGuideModal() {
  const { guideOpen, closeGuide, setActiveSection } = useExamVision();
  const [stepIdx, setStepIdx] = useState(0);
  const cardRef = useRef<HTMLDivElement | null>(null);
  useVintraModalEntrance(cardRef, guideOpen);

  if (!guideOpen) return null;

  const step = GUIDE_STEPS[stepIdx];
  const Icon = step.icon;
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === GUIDE_STEPS.length - 1;

  const handleClose = () => {
    setStepIdx(0);
    closeGuide();
  };

  const handleJump = (section: NavSection) => {
    setActiveSection(section);
    handleClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-guide-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
    >
      <div
        ref={cardRef}
        className="bg-white rounded-lg border border-light-outline-variant shadow-2xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Top dark header */}
        <div className="bg-sidebar text-on-sidebar px-6 py-5 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <span className="w-10 h-10 rounded-md bg-light-primary-container/25 text-sky-300 flex items-center justify-center shrink-0 mt-0.5">
              <Icon className="w-5 h-5" />
            </span>
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                {step.badge} · Step {stepIdx + 1} of {GUIDE_STEPS.length}
              </span>
              <h2 id="user-guide-title" className="font-headline text-xl font-bold leading-snug">
                {step.title}
              </h2>
              <p className="text-xs text-sidebar-muted leading-relaxed">{step.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close guide"
            className="p-1.5 rounded text-sidebar-muted hover:text-white hover:bg-sidebar-surface transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step dots bar */}
        <div className="px-6 pt-4 flex items-center gap-1.5">
          {GUIDE_STEPS.map((s, idx) => (
            <button
              key={s.badge}
              type="button"
              onClick={() => setStepIdx(idx)}
              aria-label={`Go to guide step ${idx + 1}`}
              className={`h-1.5 rounded-full transition-all ${
                idx === stepIdx
                  ? "w-8 bg-light-primary"
                  : "w-3 bg-light-surface-container-highest hover:bg-light-outline-variant"
              }`}
            />
          ))}
        </div>

        {/* Step content */}
        <div className="p-6 overflow-y-auto flex flex-col gap-3">
          {step.bullets.map((b) => (
            <div
              key={b.heading}
              className="p-3.5 rounded-md bg-light-surface-container-low border border-light-outline-variant/70 flex items-start gap-3"
            >
              <CheckCircle2 className="w-4 h-4 text-light-emerald shrink-0 mt-0.5" />
              <div className="flex flex-col gap-0.5">
                <p className="text-sm font-semibold text-light-on-surface">{b.heading}</p>
                <p className="text-xs text-light-on-surface-variant leading-relaxed">
                  {b.detail}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Footer controls */}
        <div className="px-6 py-4 bg-light-surface border-t border-light-outline-variant flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleClose}
            className="text-xs font-semibold text-light-on-surface-variant hover:text-light-on-surface"
          >
            Skip guide (reopen anytime via &ldquo;User Guide&rdquo;)
          </button>

          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 px-3 py-2 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low text-xs font-semibold"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}

            {step.targetSection && step.targetButtonLabel && (
              <button
                type="button"
                onClick={() => handleJump(step.targetSection!)}
                className="px-3.5 py-2 rounded border border-light-primary text-light-primary hover:bg-light-surface-container-low text-xs font-semibold"
              >
                {step.targetButtonLabel}
              </button>
            )}

            {!isLast ? (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(GUIDE_STEPS.length - 1, i + 1))}
                className="inline-flex items-center gap-1 px-4 py-2 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs font-semibold shadow-sm"
              >
                <span>Next</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleJump("create-exam")}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-light-emerald text-white hover:opacity-95 text-xs font-semibold shadow-sm"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Start Using App</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
