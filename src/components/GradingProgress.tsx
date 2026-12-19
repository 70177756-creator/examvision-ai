"use client";

import { useEffect, useRef, useState } from "react";
import type { GradingProgress, StudentSubmission } from "@/types/exam";
import { GradingPipeline } from "./GradingPipeline";
import { buildGradingRunPipeline } from "@/lib/pipelineState";

type Command = Record<string, unknown>;

async function send(command: Command): Promise<GradingProgress> {
  const response = await fetch("/api/grade", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  if (response.status === 429)
    throw new Error(
      "Rate limit reached. Resume in " +
        response.headers.get("Retry-After") +
        " seconds.",
    );
  if (response.status === 409)
    throw new Error(
      "The saved exam or answer has changed. Check the latest version before grading again.",
    );
  if (response.status === 401) throw new Error("Sign in again to resume.");
  if (!response.ok)
    throw new Error("Grading paused. Check the paper and resume saved work.");
  return response.json();
}

export function useGrading(onComplete: (paper: StudentSubmission) => void) {
  const [progress, setProgress] = useState<GradingProgress>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function run(command: Command) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError("");
    try {
      let next = await send(command);
      while (mounted.current) {
        if (next.isComplete && next.submission) {
          setProgress(undefined);
          onComplete(next.submission);
          return;
        }
        setProgress(next);
        if (next.items.some((i) => i.state === "running")) break;
        const item = next.items.find((i) => i.state === "pending");
        if (!item && !next.items.every((i) => i.result)) break;
        const updated = await send({
          runId: next.runId,
          revision: next.revision,
          questionId: item?.question.id,
          mode: item ? "step" : "finish",
        });
        if (updated.revision === next.revision) break;
        next = updated;
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Grading paused. Resume to continue.",
      );
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return { progress, busy, error, run };
}

export function GradingPanel({
  progress,
  busy,
  error,
  run,
}: ReturnType<typeof useGrading>) {
  if (!progress && !error && !busy) return null;
  const scored = progress?.items.filter((i) => i.result).length ?? 0;
  return (
    <div
      className="space-y-3 rounded-md border border-light-outline-variant bg-light-surface-container-low p-3 text-sm"
      aria-live="polite"
    >
      <GradingPipeline
        compact
        title="Live AI Grading Run"
        subtitle={progress ? `${progress.studentName} · ${scored} of ${progress.items.length} questions scored` : "Preparing grading run"}
        stages={buildGradingRunPipeline({ progress, busy, error })}
        onAction={(kind) => {
          if ((kind === "resume_grading" || kind === "retry_grading") && progress) {
            const target = progress.items.find((i) => i.state === "failed" || i.state === "pending");
            void run({
              runId: progress.runId,
              revision: progress.revision,
              questionId: target?.question.id,
              mode: target ? "step" : "finish",
            });
          }
        }}
      />
      {error && (
        <p role="alert" className="text-light-error">
          {error}
        </p>
      )}
      {busy && !progress && <p>Preparing grading...</p>}
      {progress && (
        <>
          <strong>
            {progress.studentName} &middot; {scored} of {progress.items.length}{" "}
            scored
          </strong>
          <progress
            className="w-full accent-light-primary"
            max={progress.items.length}
            value={scored}
          />
          {progress.items.some((i) => i.state === "running") && (
            <p>A question is in progress. Check again in a minute.</p>
          )}
          {progress.items
            .filter((i) => i.state === "review" || i.state === "failed")
            .map((i) => (
              <div
                key={progress.runId + i.question.id}
                className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-amber-950"
              >
                <strong>
                  Q{i.question.sourceNumber?.filter(Boolean).join(".")||i.question.number} needs review &middot; No marks assigned
                </strong>
                <p>{i.reason?.toLowerCase().replaceAll("_", " ")}</p>
                <p>{i.question.prompt}</p>
                <p className="whitespace-pre-wrap break-words">
                  Answer: {i.answer.text || "(blank)"}
                </p>
                <details>
                  <summary>Saved marking guide</summary>
                  <p>{i.question.referenceAnswer}</p>
                  {i.question.rubricCriteria.map((c) => (
                    <p key={c.id}>
                      {c.description} ({c.weight})
                    </p>
                  ))}
                </details>
                {progress.scannedPages.map((p) => (
                  <a
                    key={p.id}
                    className="block underline"
                    target="_blank"
                    rel="noreferrer"
                    href={
                      p.previewDataUrl.startsWith("/api/files/")
                        ? p.previewDataUrl
                        : undefined
                    }
                  >
                    View page {p.pageNumber}
                  </a>
                ))}
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const marks = Number(
                      new FormData(event.currentTarget).get("marks"),
                    );
                    void run({
                      mode: "manual",
                      marks,
                      runId: progress.runId,
                      revision: progress.revision,
                      questionId: i.question.id,
                    });
                  }}
                >
                  <input
                    aria-label={
                      "Teacher marks for question " + i.question.number
                    }
                    required
                    type="number"
                    name="marks"
                    min="0"
                    max={i.question.maxMarks}
                    step={i.question.markingIncrement??0.001}
                    className="w-20 rounded border p-1"
                  />{" "}
                  / {i.question.maxMarks}
                  <button
                    disabled={busy}
                    type="submit"
                    className="font-semibold underline"
                  >
                    Save teacher marks
                  </button>
                  {[
                    "PROVIDER_RATE_LIMITED",
                    "not_dispatched",
                    "PROVIDER_CONFIG_ERROR",
                    "PROVIDER_AUTH_ERROR",
                    "PROVIDER_MODEL_NOT_FOUND",
                  ].includes(i.reason ?? "") && (
                    <button
                      type="button"
                      disabled={busy}
                      className="underline"
                      onClick={() =>
                        run({
                          mode: "retry",
                          runId: progress.runId,
                          revision: progress.revision,
                          questionId: i.question.id,
                        })
                      }
                    >
                      Retry question
                    </button>
                  )}
                </form>
              </div>
            ))}
          {!busy && (
            <button
              type="button"
              className="font-bold text-light-primary underline"
              onClick={() => run({ mode: "status", runId: progress.runId })}
            >
              Resume saved grading
            </button>
          )}
        </>
      )}
    </div>
  );
}
