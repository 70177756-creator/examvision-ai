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
    const detail = await res.json().catch(() => null);
    throw Error(
      detail?.code && typeof detail.error === "string"
        ? detail.error
        : res.status === 413
          ? "Upload too large. Check the file limit."
          : "Document service unavailable. Check saved progress before retrying.",
    );
  }
  return res.json();
}

export function ExamDraftView({
  initialFiles,
  resumeKey,
  onClose,
  onApproved,
  onScan,
}: {
  initialFiles?: File[];
  resumeKey?: string;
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
  const [resume] = useState(() => {
    if (!resumeKey || initialFiles?.length) return;
    try {
      return JSON.parse(sessionStorage.getItem(resumeKey) ?? "null") as {
        id: string;
        step: number;
      } | null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (resumeKey && draft && step > 1) {
      try {
        sessionStorage.setItem(
          resumeKey,
          JSON.stringify({ id: draft.examDraftId, step }),
        );
      } catch {}
    }
  }, [resumeKey, draft, step]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setListError("");
    api()
      .then(async (r) => {
        if (!active) return;
        setList(r.drafts);
        if (
          resume &&
          r.drafts.some((d: { id: string }) => d.id === resume.id)
        ) {
          const saved: DraftView = await api(undefined, resume.id);
          if (!active) return;
          setDraft(saved);
          const paper = saved.pages.some((p) => p.role === "paper");
          const both = paper && saved.pages.some((p) => p.role === "solution");
          setStep(
            saved.lifecycle === "approved" || saved.rubric
              ? 5
              : !paper
                ? 2
                : resume.step === 2
                  ? 2
                  : !both || resume.step === 3
                    ? 3
                    : resume.step === 5
                      ? 5
                      : 4,
          );
        }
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
  }, [loadAttempt, resume]);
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
      if (files.length || typed.trim()) setRetry(true);
      setError(
        e instanceof TypeError
          ? "Connection interrupted. Check saved progress before retrying."
          : e instanceof Error
            ? e.message
            : "Reopen this draft to resume.",
      );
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
  const [replaceId, setReplaceId] = useState<string>();
  const replacePicker = useRef<HTMLInputElement>(null);
  const requestId = useRef("");
  const [retry, setRetry] = useState(false);
  const canChange =
    !!draft &&
    !draft.rubric &&
    !draft.edits.length &&
    !pages.some((p) => p.state === "running") &&
    draft.lifecycle !== "approved" &&
    draft.lifecycle !== "archived";
  const sources = pages.filter((p) => p.role === role && p.filePage === 1);
  const otherCount = pages.filter((p) => p.role !== role).length;
  const mayContinue = !!count && !files.length && !selectionError && !busy;
  function chooseReplacement(selected: File[]) {
    if (!replaceId) return;
    try {
      if (selected.length !== 1) throw Error("Select one replacement file.");
      const kept = pages.filter(
        (p) => p.role === role && p.fileId !== replaceId,
      ).length;
      setFiles(checkedFiles(selected, limits, kept));
      setSelectionError("");
      setError("");
    } catch (e) {
      setSelectionError((e as Error).message);
    }
  }
  async function persist(details?: object) {
    if (!files.length && !(step === 3 && typed.trim()))
      throw Error("Choose a document before saving.");
    setOperation("upload");
    const uploading = files;
    let d = draft;
    if (!requestId.current) requestId.current = crypto.randomUUID();
    if (!d && resumeKey) {
      // A refresh after commit but before the HTTP response can recover the
      // draft by its request ID. Only IDs from the owner's list are resumed.
      try {
        sessionStorage.setItem(
          resumeKey,
          JSON.stringify({ id: requestId.current, step: 2 }),
        );
      } catch {}
    }
    if (
      step === 3 &&
      typed.trim() &&
      count + uploading.length + 1 > limits.pages &&
      !replaceId
    )
      throw Error(
        "Include the typed solution when counting the allowed pages.",
      );
    for (const [i, file] of uploading.entries()) {
      setMessage(
        (retry ? "Retrying" : "Uploading") +
          " and processing file " +
          (i + 1) +
          " of " +
          uploading.length +
          "…",
      );
      const body = new FormData();
      body.set("id", d?.examDraftId ?? requestId.current);
      body.set("role", role);
      body.set("revision", String(d?.revision ?? 0));
      body.set("file", file);
      if (!d && details) body.set("details", JSON.stringify(details));
      if (replaceId) body.set("replaceId", replaceId);
      const next: DraftView = await save(body);
      if (!next.pages.some((p) => p.role === role && p.fileId))
        throw Error("No pages were saved. Check the document and retry.");
      d = next;
      setFiles(uploading.slice(i + 1));
      setReplaceId(undefined);
      if (step === 1) setStep(2);
    }
    if (d && step === 3 && typed.trim()) {
      d = await save({ ...ref(d), action: "typed", text: typed });
      setTyped("");
    }
    setMessage(
      role === "paper"
        ? "Question paper saved privately."
        : "Official solution saved privately.",
    );
    setRetry(false);
  }
  const limitsText = (
    <p className="text-xs text-slate-600">
      PDF, JPEG, PNG or WebP · up to {limits.bytes / 1_000_000} MB per file and{" "}
      {limits.pages} pages per document. Select in reading order. Remove
      personal details before uploading.
    </p>
  );

  function selectFiles(selected: File[]) {
    setReplaceId(undefined);
    setRetry(false);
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
          {selectionError}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => setSelectionError("")}
          >
            Dismiss
          </button>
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
              setReplaceId(undefined);
              setRetry(false);
              setError("");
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
    if (retryId) {
      setMessage("Retrying extraction…");
      d = await save({
        ...ref(d),
        action: "extract",
        pageId: retryId,
        retry: true,
      });
    } else if (d.pages.some((p) => p.state === "running")) {
      const p = d.pages.find((p) => p.state === "running")!;
      d = await save({ ...ref(d), action: "extract", pageId: p.id });
    }
    // Pause the batch on provider failure. Retrying consumes another request.
    while (
      !d.complete &&
      !d.pages.some((p) => p.state === "failed" && p.attempts < 3)
    ) {
      const next = d.pages.find((p) => p.state === "pending");
      if (!next || d.pages.some((p) => p.state === "running")) break;
      setMessage("Reading " + next.role + " page " + next.page);
      const current = d.revision;
      d = await save({ ...ref(d), action: "extract", pageId: next.id });
      if (
        current === d.revision ||
        d.pages.some((p) => p.id === next.id && p.state === "failed")
      )
        break;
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
        <label className={panel}>
          Question paper
          {limitsText}
          <ReferencePicker
            inputRef={picker}
            disabled={busy || loading}
            label="Question paper"
            select={selectFiles}
          />
        </label>
      )}
      <GradingPipeline
        title="Exam Preparation Pipeline"
        subtitle={
          draft?.details.title ??
          "Select a question paper, then enter examination details"
        }
        disabled={busy || loading || (step > 1 && step < 4 && !canChange)}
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
      {step === 1 && !loading && (
        <>
          {selection}
          {files.length > 0 && (
            <p>
              Question paper selected. Enter the details below, then create the
              private draft to save the paper.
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
                          : !d.pages.some((p) => p.role === "paper")
                            ? 2
                            : d.pages.some((p) => p.role === "solution")
                              ? 4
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
              void run(() =>
                persist({
                  ...Object.fromEntries(data),
                  totalMarks: Number(data.get("totalMarks")) || null,
                }),
              );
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
              disabled={busy || loading || !!listError || !files.length}
            >
              {busy
                ? "Processing question paper…"
                : retry
                  ? "Retry creating private draft"
                  : "Create private draft"}
            </button>
          </form>
        </>
      )}
      {draft && (step === 2 || step === 3) && (
        <section key={role} className={panel} aria-busy={busy}>
          <h3 className="text-lg font-bold">{steps[step - 1]}</h3>
          <div role="status" className="font-medium">
            {count ? (
              <>
                {count} {count === 1 ? "page" : "pages"} saved privately
              </>
            ) : (
              "No document saved yet."
            )}
            {otherCount > 0 && (
              <>
                {" "}
                · {otherCount} {role === "paper" ? "solution" : "paper"}{" "}
                {otherCount === 1 ? "page" : "pages"} saved
              </>
            )}
          </div>
          {sources.map((source) => {
            const group = pages.filter((p) =>
              source.fileId ? p.fileId === source.fileId : p.id === source.id,
            );
            const failed = group.find((p) => p.state === "failed");
            const status = failed
              ? "Extraction failed"
              : group.every((p) => p.state === "done")
                ? "Extracted"
                : group.some((p) => p.state === "running")
                  ? "Processing"
                  : "Ready for extraction";
            return (
              <article
                key={source.id}
                className="grid min-w-0 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4"
              >
                <strong className="[overflow-wrap:anywhere]">
                  {source.fileName ??
                    (source.typed ? "Typed solution" : "Saved document")}
                </strong>
                <p>
                  {source.fileBytes
                    ? Math.ceil(source.fileBytes / 1000) + " KB · "
                    : null}
                  {group.length} {group.length === 1 ? "page" : "pages"} ·{" "}
                  {status}
                </p>
                <div className="flex flex-wrap items-center gap-4">
                  {source.fileId && (
                    <a
                      className="underline"
                      href={"/api/files/" + source.fileId}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Download original
                    </a>
                  )}
                  {canChange && source.fileId && (
                    <>
                      <button
                        type="button"
                        disabled={busy || !!files.length}
                        className="font-semibold text-light-primary"
                        onClick={() => {
                          setReplaceId(source.fileId);
                          replacePicker.current?.click();
                        }}
                      >
                        Replace{" "}
                        {role === "paper"
                          ? "question paper"
                          : "official solution"}
                      </button>
                      <button
                        type="button"
                        disabled={busy || !!files.length}
                        className="font-semibold text-red-700"
                        onClick={() => {
                          if (
                            !confirm(
                              "Remove this document and its pages from this draft?",
                            )
                          )
                            return;
                          void run(async () => {
                            await save({
                              ...ref(draft),
                              action: "remove",
                              fileId: source.fileId,
                            });
                            setReplaceId(undefined);
                            setSelectionError("");
                            setMessage("Document removed from draft.");
                          });
                        }}
                      >
                        Remove
                      </button>
                    </>
                  )}
                  {failed && failed.attempts < 3 && otherCount > 0 && (
                    <button
                      className="underline"
                      disabled={busy}
                      onClick={() =>
                        void run(() => processPages(draft, failed.id))
                      }
                    >
                      Retry extraction
                    </button>
                  )}
                </div>
              </article>
            );
          })}
          {canChange && (
            <>
              <ReferencePicker
                hidden
                inputRef={replacePicker}
                single
                label="Replacement file"
                disabled={busy}
                select={chooseReplacement}
              />
              {limitsText}
              <label className="grid min-w-0 gap-2 font-semibold">
                {count ? "Add pages" : steps[step - 1]}
                <ReferencePicker
                  inputRef={picker}
                  disabled={busy}
                  label={steps[step - 1]}
                  select={selectFiles}
                />
              </label>
              {replaceId && !!files.length && (
                <p>
                  Saving will replace the selected document. Its saved pages
                  will remain available until then.
                </p>
              )}
              {selection}
              {step === 3 && !pages.some((p) => p.attempts) && (
                <label>
                  Or type an official solution with question numbers
                  <textarea
                    className={field}
                    rows={5}
                    maxLength={12000}
                    dir="auto"
                    disabled={busy}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                  />
                </label>
              )}
              {(!!files.length || (step === 3 && !!typed.trim())) && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => void run(() => persist())}
                >
                  {busy
                    ? "Processing…"
                    : retry
                      ? "Retry upload"
                      : replaceId
                        ? "Save replacement"
                        : role === "paper"
                          ? "Save question paper"
                          : "Save official solution"}
                </button>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-4">
            {step === 3 && (
              <button
                disabled={busy || !!files.length || !!typed.trim()}
                onClick={() => {
                  setSelectionError("");
                  setError("");
                  setMessage("");
                  setStep(2);
                }}
              >
                Back to paper
              </button>
            )}
            <button
              className={button}
              disabled={
                !mayContinue || !!typed.trim() || (step === 3 && !otherCount)
              }
              onClick={() => {
                setError("");
                setMessage("");
                setReplaceId(undefined);
                setStep(step + 1);
              }}
            >
              {step === 2
                ? "Continue to official solution"
                : "Continue to extraction"}
            </button>
          </div>
        </section>
      )}
      {draft?.pendingRemoval?.length ? (
        <p role="alert">
          The document is detached. Private storage cleanup is pending.{" "}
          <button
            disabled={busy}
            className="underline"
            onClick={() =>
              void run(async () => {
                await save({ ...ref(draft), action: "cleanup" });
              })
            }
          >
            Retry cleanup
          </button>
        </p>
      ) : null}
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
            Extraction uses the saved sources. Keep this screen open or resume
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
            {canChange && (
              <button disabled={busy} onClick={() => setStep(3)}>
                Back to solutions
              </button>
            )}
            {pages.some((p) => p.state === "failed" && p.attempts < 3) ? (
              <p role="alert">
                Extraction paused. Retry the failed page or review manually.
              </p>
            ) : (
              pages.some(
                (p) => p.state === "pending" || p.state === "running",
              ) && (
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => void run(() => processPages(draft))}
                >
                  {pages.some((p) => p.attempts)
                    ? "Check and resume"
                    : "Start extraction"}
                </button>
              )
            )}
          </div>
        </section>
      )}
      <div aria-live="polite">
        {message || (busy ? "Saving progress..." : "")}
        {error && (
          <p role="alert" className="text-red-700">
            {error}{" "}
            {draft && !dirty && (
              <button
                disabled={busy}
                className="underline"
                onClick={() =>
                  void run(async () => {
                    await save(undefined, draft.examDraftId);
                    setRetry(false);
                  })
                }
              >
                Reload saved progress
              </button>
            )}
          </p>
        )}
      </div>
      {pages.length > 0 && step >= 4 && (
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
          onScan={onScan}
        />
      )}
    </div>
  );
}
