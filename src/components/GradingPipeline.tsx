"use client";

import React from "react";
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSearch,
  FileUp,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import type {
  PipelineActionKind,
  PipelineStage,
  PipelineStageId,
  PipelineStageStatus,
} from "@/lib/pipelineState";

const STAGE_ICONS: Record<
  PipelineStageId,
  React.ComponentType<{ className?: string }>
> = {
  upload_papers: FileUp,
  extract_match: FileSearch,
  verify_rubric: ShieldCheck,
  ai_grading: Sparkles,
  teacher_review: UserCheck,
  final_results: BarChart3,
};

function statusLabel(status: PipelineStageStatus): string {
  switch (status) {
    case "completed":
      return "Completed";
    case "processing":
      return "Processing";
    case "waiting_teacher":
      return "Awaiting teacher";
    case "failed":
      return "Failed";
    default:
      return "Pending";
  }
}

function HorizontalConnector({
  fromStatus,
  toStatus,
}: {
  fromStatus: PipelineStageStatus;
  toStatus: PipelineStageStatus;
}) {
  const isFlowing = toStatus === "processing";
  const isCompleted = fromStatus === "completed" && toStatus !== "pending";
  const isPaused = toStatus === "waiting_teacher";
  const isFailed = toStatus === "failed";

  const lineClass = isFlowing
    ? "border-blue-400"
    : isCompleted
    ? "border-emerald-400"
    : isPaused
    ? "border-amber-300"
    : isFailed
    ? "border-rose-300"
    : "border-slate-300";

  return (
    <div
      aria-hidden="true"
      className="hidden lg:flex items-center justify-center w-7 shrink-0 relative"
    >
      <div
        className={`w-full border-t-2 ${
          fromStatus === "completed" && toStatus === "completed"
            ? "border-solid border-emerald-400"
            : `border-dotted ${lineClass}`
        }`}
      />
      {isFlowing && (
        <>
          <span className="ev-particle-x absolute left-0 w-1.5 h-1.5 rounded-full bg-blue-600 shadow-sm" />
          <span className="ev-particle-x-delay absolute left-0 w-1.5 h-1.5 rounded-full bg-indigo-500 shadow-sm" />
        </>
      )}
    </div>
  );
}

function VerticalConnector({
  fromStatus,
  toStatus,
}: {
  fromStatus: PipelineStageStatus;
  toStatus: PipelineStageStatus;
}) {
  const isFlowing = toStatus === "processing";
  const isCompleted = fromStatus === "completed" && toStatus === "completed";

  return (
    <div
      aria-hidden="true"
      className="flex lg:hidden justify-start pl-6 h-5 relative"
    >
      <div
        className={`h-full border-l-2 ${
          isCompleted
            ? "border-solid border-emerald-400"
            : isFlowing
            ? "border-dotted border-blue-400"
            : toStatus === "waiting_teacher"
            ? "border-dotted border-amber-300"
            : toStatus === "failed"
            ? "border-dotted border-rose-300"
            : "border-dotted border-slate-300"
        }`}
      />
      {isFlowing && (
        <span className="ev-particle-y absolute left-[21px] top-0 w-1.5 h-1.5 rounded-full bg-blue-600" />
      )}
    </div>
  );
}

export function GradingPipeline({
  title = "Grading Workflow Pipeline",
  subtitle,
  stages,
  onAction,
  compact = false,
}: {
  title?: string;
  subtitle?: string;
  stages: PipelineStage[];
  onAction?: (kind: PipelineActionKind, stage: PipelineStage) => void;
  compact?: boolean;
}) {
  const activeStage =
    stages.find((s) => s.status === "processing") ||
    stages.find((s) => s.status === "failed") ||
    stages.find((s) => s.status === "waiting_teacher");

  const completedCount = stages.filter((s) => s.status === "completed").length;

  return (
    <section
      aria-label={title}
      className={`bg-white border border-slate-200/90 rounded-lg shadow-saas-card overflow-hidden ${
        compact ? "p-3.5 sm:p-4" : "p-4 sm:p-5"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="min-w-0">
          <h3 className="font-headline text-sm font-semibold text-slate-900">
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs text-slate-500 mt-0.5 truncate">{subtitle}</p>
          )}
        </div>
        <div
          aria-live="polite"
          className="flex items-center gap-2 text-xs font-medium text-slate-600"
        >
          <span className="tabular-nums font-semibold text-slate-800">
            {completedCount}/{stages.length} complete
          </span>
          {activeStage && (
            <span className="hidden sm:inline text-slate-400">·</span>
          )}
          {activeStage && (
            <span
              className={`hidden sm:inline font-semibold ${
                activeStage.status === "processing"
                  ? "text-blue-600"
                  : activeStage.status === "failed"
                  ? "text-rose-600"
                  : "text-amber-700"
              }`}
            >
              {activeStage.label}: {activeStage.statusText}
            </span>
          )}
        </div>
      </div>

      {/* Horizontal on Desktop (lg+), Vertical Timeline on Mobile/Tablet */}
      <ol className="flex flex-col lg:flex-row lg:items-stretch w-full">
        {stages.map((stage, idx) => {
          const BaseIcon = STAGE_ICONS[stage.id] || ClipboardCheck;
          const nextStage = stages[idx + 1];

          const cardStyles: Record<PipelineStageStatus, string> = {
            completed: "bg-emerald-50/70 border-emerald-200 text-emerald-950",
            processing:
              "bg-blue-50/80 border-blue-400 text-slate-900 ev-pipeline-active",
            waiting_teacher: "bg-amber-50/80 border-amber-300 text-amber-950",
            failed: "bg-rose-50/85 border-rose-300 text-rose-950",
            pending: "bg-slate-50/80 border-slate-200/90 text-slate-600",
          };

          const iconWrapStyles: Record<PipelineStageStatus, string> = {
            completed: "bg-emerald-100 text-emerald-700",
            processing: "bg-blue-600 text-white animate-pulse",
            waiting_teacher: "bg-amber-100 text-amber-700",
            failed: "bg-rose-100 text-rose-700",
            pending: "bg-slate-200/70 text-slate-500",
          };

          const pct =
            stage.progress && stage.progress.total > 0
              ? Math.min(
                  100,
                  Math.round(
                    (stage.progress.current / stage.progress.total) * 100
                  )
                )
              : null;

          return (
            <React.Fragment key={stage.id}>
              <li
                aria-current={
                  stage.status === "processing" ||
                  stage.status === "waiting_teacher"
                    ? "step"
                    : undefined
                }
                className="flex-1 min-w-0 flex flex-col"
              >
                <div
                  className={`h-full rounded-lg border p-3 transition-colors flex flex-col justify-between gap-2.5 ${cardStyles[stage.status]}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${iconWrapStyles[stage.status]}`}
                      >
                        {stage.status === "completed" ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : stage.status === "processing" ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : stage.status === "failed" ? (
                          <AlertCircle className="w-4 h-4" />
                        ) : (
                          <BaseIcon className="w-3.5 h-3.5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-wider opacity-70">
                          {idx + 1}. {statusLabel(stage.status)}
                        </p>
                        <h4 className="font-headline text-xs font-bold leading-tight truncate">
                          {stage.label}
                        </h4>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] leading-snug font-medium opacity-90 break-words">
                      {stage.statusText}
                    </p>

                    {stage.errorMessage && stage.status === "failed" && (
                      <p
                        role="alert"
                        className="text-[11px] text-rose-700 leading-snug break-words"
                      >
                        {stage.errorMessage}
                      </p>
                    )}

                    {pct !== null && stage.status !== "completed" && (
                      <div className="space-y-1">
                        <div className="w-full h-1.5 rounded-full bg-white/80 overflow-hidden border border-slate-200/70">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              stage.status === "failed"
                                ? "bg-rose-500"
                                : stage.status === "waiting_teacher"
                                ? "bg-amber-500"
                                : "bg-blue-600"
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p className="text-[10px] font-mono tabular-nums opacity-75">
                          {stage.progress!.current}/{stage.progress!.total}
                          {stage.progress!.unit ? ` ${stage.progress!.unit}` : ""}
                        </p>
                      </div>
                    )}

                    {stage.completedAt && stage.status === "completed" && (
                      <p className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-700/90 tabular-nums">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span>{stage.completedAt}</span>
                      </p>
                    )}
                  </div>

                  {stage.action && onAction && (
                    <button
                      type="button"
                      onClick={() => onAction(stage.action!.kind, stage)}
                      className={`mt-0.5 w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${
                        stage.status === "failed"
                          ? "bg-rose-600 hover:bg-rose-700 text-white"
                          : stage.status === "waiting_teacher"
                          ? "bg-amber-600 hover:bg-amber-700 text-white"
                          : "bg-blue-600 hover:bg-blue-700 text-white"
                      }`}
                    >
                      {stage.status === "failed" && (
                        <RefreshCw className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate">{stage.action.label}</span>
                    </button>
                  )}
                </div>

                {nextStage && (
                  <VerticalConnector
                    fromStatus={stage.status}
                    toStatus={nextStage.status}
                  />
                )}
              </li>

              {nextStage && (
                <HorizontalConnector
                  fromStatus={stage.status}
                  toStatus={nextStage.status}
                />
              )}
            </React.Fragment>
          );
        })}
      </ol>
    </section>
  );
}
