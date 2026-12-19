"use client";

import React from "react";
import {
  CheckCircle2,
  Lock,
  LogOut,
  Shield,
  ShieldCheck,
  Sparkles,
  User,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import {
  PageHeader,
  SectionCard,
  StatusBadge,
} from "@/components/ui/Primitives";

export function SettingsView() {
  const { currentUser, logout, setActiveSection } = useExamVision();
  const isAdmin = currentUser?.role === "admin";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Account & Workspace"
        title="Settings"
        description="Review your educator account profile, AI grading safeguards, and session security controls."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Account Profile */}
        <SectionCard
          className="lg:col-span-7"
          title="Educator Profile"
          description="Your authenticated workspace identity and permissions."
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Full Name
              </p>
              <p className="text-sm font-semibold text-slate-900 mt-1 flex items-center gap-2">
                <User className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>{currentUser?.name || "—"}</span>
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Email Address
              </p>
              <p className="text-sm font-medium text-slate-900 mt-1 truncate">
                {currentUser?.email || "—"}
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Role
              </p>
              <div className="mt-1.5">
                <StatusBadge tone={isAdmin ? "indigo" : "blue"}>
                  {isAdmin ? "Administrator" : "Teacher"}
                </StatusBadge>
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Department
              </p>
              <p className="text-sm font-medium text-slate-900 mt-1">
                {currentUser?.department || "General Faculty"}
              </p>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            {isAdmin ? (
              <button
                type="button"
                onClick={() => setActiveSection("owner-admin")}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-sm font-semibold transition-colors"
              >
                <Shield className="w-4 h-4" />
                <span>Open Administration Console</span>
              </button>
            ) : (
              <p className="text-xs text-slate-500">
                Your exams, rubrics, and student scans are strictly isolated to your teacher account.
              </p>
            )}

            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-sm font-semibold transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </SectionCard>

        {/* AI Grading & Security Posture */}
        <SectionCard
          className="lg:col-span-5"
          title="AI Grading & Data Privacy"
          description="Active architecture safeguards protecting examination integrity."
        >
          <ul className="flex flex-col gap-3 text-sm text-slate-700">
            <li className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold text-slate-900">
                  LLM-Only Rubric Evaluation
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Powered by NVIDIA NIM pretrained models with criterion-level evidence grounding and partial-credit validation.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold text-slate-900">
                  Private Document Storage
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Question papers, teacher solutions, and scanned student sheets are stored privately and served only to their owner.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold text-slate-900">
                  Roll-Number PII Masking &amp; Human Review
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Student identifiers are pseudonymized before AI calls, and uncertain extractions are routed to your Review Queue.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold text-slate-900">
                  Automated Session Hygiene
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Expired authentication sessions and one-time codes are automatically purged on a private daily schedule.
                </p>
              </div>
            </li>
          </ul>
        </SectionCard>
      </div>
    </div>
  );
}
