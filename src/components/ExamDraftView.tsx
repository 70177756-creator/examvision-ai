"use client";
import { useEffect, useRef, useState } from "react";
import {
  ReferencePicker,
  checkedFiles,
  defaultLimits,
} from "./ReferencePicker";
import { RubricEditor } from "./RubricEditor";
import { GradingPipeline } from "./GradingPipeline";
import { buildExamPrepPipeline } from "@/lib/pipelineState";
import type { DraftView } from "@/lib/draftMatching";

const steps = [
  "Examination details",
  "Question paper",
  "Official solution",
  "Extracting documents",
  "Review extracted questions",
];
const button =
  "rounded bg-light-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const field =
  "mt-1 block w-full rounded border border-light-outline-variant bg-white p-2 text-sm font-normal";
const panel =
  "rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-4 sm:p-6 shadow-sm grid gap-4 min-w-0";
const ref = (d: DraftView) => ({ id: d.examDraftId, revision: d.revision });
async function api(body?: object, id = "") {
  const res = await fetch(
    "/api/drafts" + (id ? "?id=" + encodeURIComponent(id) : ""),
    body
      ? {
          method: "POST",
          ...(body instanceof FormData
            ? { body }
            : {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              }),
        }
      : { cache: "no-store" },
  );
  if (!res.ok) {
    const messages: Record<number, string> = {
      400: "Check your fields or export the file as a standard PDF, PNG, JPEG or WebP.",
      503: "Document service unavailable. Reopen this draft to check what was saved before retrying.",
      401: "Sign in again to resume this draft.",
      408: "Document processing timed out. Check saved pages or retry with a smaller file.",
      409: "Draft changed. Reopen it to load the saved version.",
      413: "Limit exceeded. Reduce file size, dimensions, pages or edit length.",
      429: "Processing limit reached. Wait and resume this draft.",
    };
    throw Error(
      messages[res.status] ||
        "Request failed. Reopen the draft to check saved progress before retrying.",
    );
  }
  return res.json();
}

export function ExamDraftView({
  initialFiles,
  onClose,
  onApproved,
  onScan,
}: {
  initialFiles?: File[];
  onClose: () => void;
  onApproved?: () => Promise<void>;
  onScan?: (id: string) => Promise<void>;
}) {
  const [list, setList] = useState<
    {
      id: string;
      title: string;
      updatedAt: string;
      version?: number;
      lifecycle?: string;
    }[]
  >([]);
  const [draft, setDraft] = useState<DraftView>();
  const [step, setStep] = useState(1);
  const picker = useRef<HTMLInputElement>(null);
  const [limits, setLimits] = useState(defaultLimits);
  const [files, setFiles] = useState<File[]>(initialFiles ?? []);
  const pendingFiles = useRef(initialFiles);
  const [selectionError, setSelectionError] = useState("");
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [operation, setOperation] = useState<"upload" | "extract">();
  const locked = useRef(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setListError("");
    api()
      .then((r) => {
        if (!active) return;
        setList(r.drafts);
        const nextLimits = r.limits ?? defaultLimits;
        setLimits(nextLimits);
        if (pendingFiles.current?.length) {
          try {
            setFiles(checkedFiles(pendingFiles.current, nextLimits, 0));
          } catch (e) {
            setFiles([]);
            setSelectionError((e as Error).message);
          }
        }
      })
      .catch(() => {
        if (active)
          setListError("Could not load saved drafts or upload limits.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadAttempt]);
  useEffect(() => {
    if (!busy && !dirty && !files.length && !typed.trim()) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, dirty, files, typed]);
  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await task();
    } catch (e) {
      setMessage("");
      setError(e instanceof Error ? e.message : "Reopen this draft to resume.");
    } finally {
      locked.current = false;
      setOperation(undefined);
      setBusy(false);
    }
  }
  async function save(body?: object, id?: string): Promise<DraftView> {
    const result = await api(body, id);
    setDraft(result);
    return result;
  }
  const pages = draft?.pages ?? [];
  const done = pages.filter((p) => p.state === "done").length;
  const role = step === 3 ? "solution" : "paper";
  const count = pages.filter((p) => p.role === role).length;
  function selectFiles(selected: File[]) {
    setError("");
    try {
      const validated = checkedFiles(selected, limits, count);
      pendingFiles.current = validated;
      setFiles(validated);
      setSelectionError("");
    } catch (e) {
      setSelectionError(
        (e as Error).message +
          (files.length ? " Your previous selection is still queued." : ""),
      );
    }
  }
  const selection = (
    <div className="grid min-w-0 gap-2" aria-live="polite">
      {selectionError && (
        <p role="alert" className="text-red-700">
          {selectionError}
        </p>
      )}
      {files.map((file, index) => (
        <div
          key={index}
          className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 p-3"
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {file.name} ({Math.ceil(file.size / 1000)} KB)
          </span>
          <button
            type="button"
            disabled={busy}
            aria-label={"Remove " + file.name}
            className="font-semibold text-red-700"
            onClick={() => {
              pendingFiles.current = files.filter((_, i) => i !== index);
              setFiles(pendingFiles.current);
              setSelectionError("");
            }}
          >
            Remove
          </button>
        </div>
      ))}
    </div>
  );
  async function processPages(d: DraftView, retryId?: string) {
    setOperation("extract");
    setStep(4);
    if (retryId)
      d = await save({
        ...ref(d),
        action: "extract",
        pageId: retryId,
        retry: true,
      });
    else if (d.pages.some((p) => p.state === "running")) {
      const p = d.pages.find((p) => p.state === "running")!;
      d = await save({ ...ref(d), action: "extract", pageId: p.id });
    }
    while (!d.complete) {
      const next = d.pages.find((p) => p.state === "pending");
      if (!next || d.pages.some((p) => p.state === "running")) break;
      setMessage("Reading " + next.role + " page " + next.page);
      const current = d.revision;
      d = await save({ ...ref(d), action: "extract", pageId: next.id });
      if (current === d.revision) break;
    }
    setMessage("");
    if (d.complete) setStep(5);
  }
  return (
    <div className="grid gap-4 text-sm text-light-on-surface break-words">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">Import examination</h2>
        <button
          disabled={busy}
          className="text-light-primary font-semibold"
          onClick={() => {
            if (
              (!dirty && !files.length && !typed.trim()) ||
              confirm("Discard unsaved changes and file selections?")
            )
              onClose();
          }}
        >
          Back to examinations
        </button>
      </header>
      {step === 1 && (
        <ReferencePicker
          hidden
          inputRef={picker}
          label="Choose question paper"
          select={selectFiles}
        />
      )}
      <GradingPipeline
        title="Exam Preparation Pipeline"
        subtitle={
          draft?.details.title ??
          "Select a question paper, then enter examination details"
        }
        disabled={busy}
        stages={buildExamPrepPipeline({
          draft,
          step,
          operation,
          message,
          error,
          dirty,
          queued: files.length,
          canScan: !!onScan,
        })}
        onAction={(kind) => {
          if (kind === "retry_extract" && draft) {
            const failed = draft.pages.find(
              (p) => p.state === "failed" && p.attempts < 3,
            );
            if (failed) void run(() => processPages(draft, failed.id));
          } else if (
            kind === "scan_papers" &&
            draft?.approvedExamId &&
            onScan
          ) {
            void run(() => onScan(draft.approvedExamId!));
          } else if (kind === "upload_papers") {
            picker.current?.click();
          } else if (kind === "approve_rubric") {
            setStep(5);
          }
        }}
      />
      {loading && <p role="status">Loading saved drafts…</p>}
      {listError && (
        <p role="alert">
          {listError}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => setLoadAttempt((n) => n + 1)}
          >
            Try again
          </button>
        </p>
      )}
      <ol className="grid grid-cols-1 sm:grid-cols-5 gap-1">
        {steps.map((name, i) => (
          <li
            key={name}
            aria-current={i === step - 1 ? "step" : undefined}
            className={
              "rounded p-2 text-xs font-semibold " +
              (step === i + 1
                ? "bg-light-primary text-white"
                : "bg-light-surface-container-low")
            }
          >
            {i + 1}. {name}
          </li>
        ))}
      </ol>
      {draft && (
        <p>
          <strong>{draft.details.title}</strong> &middot;{" "}
          {draft.details.subject} / {draft.details.className} &middot;{" "}
          {draft.lifecycle?.replaceAll("_", " ")}
        </p>
      )}
      {step === 1 && (
        <>
          {selection}
          {files.length > 0 && (
            <p>
              Question paper selected. Enter the details below, then save the
              paper in your private draft.
            </p>
          )}
          {list.length > 0 && !files.length && (
            <label>
              Resume a saved draft
              <select
                className={field}
                value=""
                disabled={busy}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id)
                    void run(async () => {
                      const d = await save(undefined, id);
                      setSelectionError("");
                      setStep(
                        d.complete || d.rubric
                          ? 5
                          : d.pages.some((p) => p.role === "solution")
                            ? 4
                            : d.pages.some((p) => p.role === "paper")
                              ? 3
                              : 2,
                      );
                    });
                }}
              >
                <option value="">Select draft</option>
                {list.map((d) => (
                  <option value={d.id} key={d.id}>
                    {d.title} v{d.version ?? 1} ({d.lifecycle ?? "draft"}) /{" "}
                    {new Date(d.updatedAt).toLocaleString()}
                  </option>
                ))}
              </select>
            </label>
          )}
          <form
            className={panel}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              void run(async () => {
                await save({
                  action: "create",
                  details: {
                    ...Object.fromEntries(data),
                    totalMarks: Number(data.get("totalMarks")) || null,
                  },
                });
                setStep(2);
              });
            }}
          >
            {Object.entries({
              title: "Examination title",
              subject: "Subject",
              className: "Class or semester",
            }).map(([key, label]) => (
              <label key={key}>
                {label}
                <input className={field} required name={key} maxLength={100} />
              </label>
            ))}
            <label>
              Total marks (optional)
              <input
                className={field}
                name="totalMarks"
                type="number"
                step="any"
                min="0.01"
                max="100000"
              />
            </label>
            <label>
              Instructions (optional)
              <textarea
                className={field}
                name="instructions"
                maxLength={3000}
              />
            </label>
            <button
              className={button}
              disabled={busy || loading || !!listError}
            >
              Create private draft
            </button>
          </form>
        </>
      )}
      {draft && (step === 2 || step === 3) && (
        <section key={role} className={panel}>
          <h3 className="font-bold text-lg">
            {steps[step - 1]} &middot; {count} pages saved
          </h3>
          <p>
            Upload in reading order. PDF, JPG, PNG or WebP up to{" "}
            {limits.bytes / 1_000_000} MB per file and {limits.pages} pages per
            document. Choosing again replaces the pending selection. Remove
            personal details first. Page images go to NVIDIA during extraction.
          </p>
          <ReferencePicker
            inputRef={picker}
            disabled={busy}
            label={steps[step - 1]}
            select={selectFiles}
          />
          {selection}
          {step === 3 && (
            <label>
              Or type an official solution with question numbers
              <textarea
                className={field}
                rows={6}
                maxLength={12000}
                dir="auto"
                disabled={busy}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </label>
          )}
          <div className="flex gap-3 flex-wrap">
            {step === 3 && (
              <button
                disabled={busy || !!files.length}
                onClick={() => {
                  setSelectionError("");
                  setError("");
                  setStep(2);
                }}
              >
                Back to paper
              </button>
            )}
            <button
              className={button}
              disabled={
                busy ||
                (!count && !files.length && !(step === 3 && typed.trim()))
              }
              onClick={() =>
                void run(async () => {
                  setOperation("upload");
                  setSelectionError("");
                  let d = draft;
                  if (
                    count +
                      files.length +
                      Number(step === 3 && !!typed.trim()) >
                    limits.pages
                  )
                    throw Error("Too many pages for this document.");
                  for (const [i, file] of files.entries()) {
                    if (file.size > limits.bytes)
                      throw Error(
                        "Compress " + file.name + " to the file size limit.",
                      );
                    setMessage("Uploading " + (i + 1) + " of " + files.length);
                    const body = new FormData();
                    body.set("file", file);
                    body.set("role", role);
                    body.set("id", d.examDraftId);
                    body.set("revision", String(d.revision));
                    const revision = d.revision;
                    d = await save(body);
                    setFiles(files.slice(i + 1));
                    if (revision === d.revision)
                      throw Error(
                        "That file was already saved. Check the source pages below before continuing.",
                      );
                  }
                  if (step === 3 && typed.trim()) {
                    await save({ ...ref(d), action: "typed", text: typed });
                    setTyped("");
                  }
                  setStep(step + 1);
                  setMessage("");
                })
              }
            >
              Save and continue
            </button>
          </div>
        </section>
      )}
      {draft && step === 4 && (
        <section className={panel}>
          <h3 className="font-bold">
            Extracting documents &middot; {done} of {pages.length} pages read
          </h3>
          <progress
            className="w-full accent-light-primary"
            max={pages.length}
            aria-label="Pages extracted"
            value={done}
          />
          <p>
            Starting locks the source pages. Keep this screen open or resume
            later. After interruption, wait 75 seconds and check progress.
            Retrying a failed page may use additional NVIDIA tokens.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              disabled={busy || pages.some((p) => p.state === "running")}
              onClick={() => setStep(5)}
            >
              Review or enter manually
            </button>
            {!draft.rubric && !pages.some((p) => p.attempts) && (
              <button disabled={busy} onClick={() => setStep(3)}>
                Back to solutions
              </button>
            )}
            <button
              className={button}
              disabled={busy}
              onClick={() => void run(() => processPages(draft))}
            >
              {pages.some((p) => p.attempts)
                ? "Check and resume"
                : "Start extraction"}
            </button>
          </div>
        </section>
      )}
      <div aria-live="polite">
        {message || (busy ? "Saving progress..." : "")}
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
      </div>
      {pages.length > 0 && (
        <section className={panel}>
          <h3 className="font-semibold">Source pages</h3>
          {pages.map((p) => (
            <div key={p.id}>
              <strong>
                {p.role} {p.page}
              </strong>{" "}
              &middot; {p.state} {p.method}{" "}
              {p.fileId && (
                <a
                  className="underline text-light-primary"
                  href={"/api/files/" + p.fileId}
                  target="_blank"
                  rel="noreferrer"
                >
                  Original file (page {p.filePage})
                </a>
              )}
              {p.extracted && step === 4 && (
                <details>
                  <summary>Saved extraction</summary>
                  {p.extracted.items.map((item, i) => (
                    <p dir="auto" key={i}>
                      {item.questionNumber} {item.subQuestionNumber} &middot;{" "}
                      {"questionText" in item
                        ? item.questionText
                        : item.officialAnswer}
                    </p>
                  ))}
                  {p.extracted.unreadable && <p>Unreadable page</p>}
                  {p.extracted.warnings.map((warning, i) => (
                    <p key={i}>{warning}</p>
                  ))}
                </details>
              )}
              {p.typed && (
                <details>
                  <summary>Typed source</summary>
                  <p dir="auto" className="whitespace-pre-wrap">
                    {p.typed}
                  </p>
                </details>
              )}
              {p.extracted?.instructions.map((line, i) => (
                <p key={i} dir="auto">
                  {line}
                </p>
              ))}
              {step === 4 && p.state === "failed" && (
                <p className="text-red-700">
                  {p.reason}{" "}
                  {p.attempts < 3 ? (
                    <button
                      className="underline"
                      disabled={busy}
                      onClick={() => void run(() => processPages(draft!, p.id))}
                    >
                      Retry page
                    </button>
                  ) : (
                    "Retry limit reached. Start a new draft with a clearer page."
                  )}
                </p>
              )}
            </div>
          ))}
        </section>
      )}
      {draft?.approvedExamId && draft.lifecycle === "approved" && onScan && (
        <button
          className={button}
          disabled={busy}
          onClick={() => void run(() => onScan(draft.approvedExamId!))}
        >
          Scan papers for this approved examination
        </button>
      )}
      {draft && step === 5 && (
        <RubricEditor
          key={draft.examDraftId + ":" + draft.revision + ":" + reload}
          draft={draft}
          busy={busy}
          submit={(task) => void run(task)}
          api={api}
          update={(v) => {
            setDraft(v);
            if (v.lifecycle === "approved")
              void onApproved?.().catch(() =>
                setError("Approved. Refresh to load the new examination."),
              );
            setReload((n) => n + 1);
          }}
          dirty={setDirty}
          back={() => setStep(4)}
        />
      )}
    </div>
  );
}
