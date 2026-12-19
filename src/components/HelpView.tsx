"use client";

import React from "react";
import {
  BarChart3,
  BookOpen,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  FileUp,
  HelpCircle,
  ScanLine,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import {
  PageHeader,
  SectionCard,
  StatusBadge,
} from "@/components/ui/Primitives";

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Create an Exam & Upload Reference Documents",
    description:
      "Go to Exams to create a new examination, upload the official question paper (PDF or image), and attach your teacher solution or marking scheme for automatic extraction and matching.",
    icon: FileUp,
    actionLabel: "Open Exams",
    target: "create-exam" as const,
  },
  {
    step: "02",
    title: "Review & Approve the Marking Rubric",
    description:
      "Refine criterion weights, partial-credit rules, accepted alternative answers, and compulsory/optional question groups. Approve the rubric to lock an immutable version for grading.",
    icon: CheckCircle2,
    actionLabel: "Edit Rubrics",
    target: "create-exam" as const,
  },
  {
    step: "03",
    title: "Scan & Map Student Answer Sheets",
    description:
      "Open Scan & Grade to capture pages using your camera or upload images/PDFs. Crop or rotate pages as needed, confirm OCR consent, verify mapped answers, and run NVIDIA LLM grading.",
    icon: ScanLine,
    actionLabel: "Open Scan & Grade",
    target: "live-scanner" as const,
  },
  {
    step: "04",
    title: "Verify Deductions in the Review Queue",
    description:
      "Inspect criterion-level evidence, mistake explanations, and flagged low-confidence items side by side with the official solution. Adjust any mark and approve the final score.",
    icon: ClipboardCheck,
    actionLabel: "Open Review Queue",
    target: "grading-review" as const,
  },
  {
    step: "05",
    title: "Analyze & Export Results",
    description:
      "Open Results & Reports to view real class score distributions, question difficulty, and export individual PDF marksheets or class Excel workbooks.",
    icon: BarChart3,
    actionLabel: "Open Results & Reports",
    target: "analytics" as const,
  },
];

export function HelpView() {
  const { setActiveSection, openGuide } = useExamVision();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Documentation & Support"
        title="Help & Workflow Guide"
        description="Step-by-step instructions for setting up exams, scanning handwritten sheets, and verifying AI-assisted grades."
        actions={
          <button
            type="button"
            onClick={openGuide}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors shadow-saas-sm"
          >
            <BookOpen className="w-4 h-4" />
            <span>Launch Interactive Tour</span>
          </button>
        }
      />

      {/* 5-Step Workflow */}
      <SectionCard
        title="End-to-End Grading Workflow"
        description="Follow these five steps to grade a full batch of student papers accurately."
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {WORKFLOW_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="p-4 rounded-lg border border-slate-200/90 bg-slate-50/50 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="w-9 h-9 rounded-md bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100 flex items-center justify-center">
                      <Icon className="w-[18px] h-[18px]" />
                    </span>
                    <StatusBadge tone="slate">Step {item.step}</StatusBadge>
                  </div>
                  <h4 className="font-headline text-sm font-semibold text-slate-900">
                    {item.title}
                  </h4>
                  <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                    {item.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSection(item.target)}
                  className="self-start text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                >
                  {item.actionLabel} →
                </button>
              </div>
            );
          })}
        </div>
      </SectionCard>

      {/* Best Practices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <SectionCard
          title="Camera & Scanning Best Practices"
          description="Tips for crisp handwriting recognition and reliable answer mapping."
        >
          <ul className="space-y-3 text-sm text-slate-700">
            <li className="flex items-start gap-2.5">
              <Camera className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
              <span>
                Place answer sheets on a flat, well-lit surface with dark contrast around the page borders before capturing.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <FilePlus2 className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" />
              <span>
                Crop or redact sensitive student identifiers from page corners before running Vision OCR when required by your institution.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
              <span>
                If a page is skewed or rotated, apply rotation/crop corrections in Scan &amp; Grade before starting AI grading.
              </span>
            </li>
          </ul>
        </SectionCard>

        <SectionCard
          title="Frequently Asked Questions"
          description="Quick answers about rubrics, partial credit, and privacy."
        >
          <div className="space-y-4 text-sm">
            <div>
              <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                <HelpCircle className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Can I override AI-assigned marks?</span>
              </p>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Yes. Every graded paper can be edited in the Review Queue. You remain the final authority—saving edits keeps the paper pending until you explicitly approve it.
              </p>
            </div>
            <div>
              <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                <HelpCircle className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Are uploaded question papers and student sheets public?</span>
              </p>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                No. All documents are stored in private Vercel Blob storage and served through authenticated owner-checked API routes.
              </p>
            </div>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
