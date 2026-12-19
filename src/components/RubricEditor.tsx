"use client";
import { useEffect, useState } from "react";
import type { DraftView } from "@/lib/draftMatching";
import type { RubricEdit as Question } from "@/lib/draftContracts";
import { validateRubric } from "@/lib/rubricValidation";

type Criterion = Question["criteria"][number];
type View = DraftView & {
  history?: { version: number; draftId: string; approvedAt: string }[];
};
const card =
  "rounded-md border border-light-outline-variant bg-white p-4 grid gap-3 min-w-0";
const field =
  "block mt-1 w-full border border-light-outline-variant rounded p-2 bg-white";
const button =
  "rounded px-3 py-2 bg-light-primary text-white disabled:opacity-50";
const split = (s: string) => (s === "" ? [] : s.split("\n"));
const value = (s: string) => (s === "" ? null : Number(s));

function criterion(): Criterion {
  return {
    id: crypto.randomUUID(),
    description: "",
    marks: null,
    keywords: [],
    fullCreditRequirements: "",
    partialCreditConditions: [],
    alternatives: [],
    requiredFormulas: [],
    requiredUnits: [],
    allowedScoreLevels: [],
    errorCarriedForward: "",
    exactWording: false,
  };
}
function initial(d: View, source?: View["questions"][number]): Question {
  const old = d.edits.find((e) => e.questionId === source?.questionId);
  return {
    questionId: source?.questionId ?? crypto.randomUUID(),
    manual: !source,
    reviewed: false,
    manualAnswer: false,
    choose: 1,
    sectionId: source?.sectionId ?? "",
    questionNumber: source?.questionNumber ?? "",
    subQuestionNumber: source?.subQuestionNumber ?? "",
    questionText: old?.questionText ?? source?.questionText ?? "",
    questionType: source?.questionType ?? "UNKNOWN",
    maxMarks: source?.maxMarks ?? null,
    officialAnswer: old?.officialAnswer ?? source?.officialAnswer ?? "",
    solutionSteps: source?.solutionSteps ?? [],
    increment: null,
    correctOption: null,
    acceptedAnswers: [],
    options: source?.options ?? [],
    optionalGroup: source?.optionalGroup ?? "",
    matchingSolutionId: source?.matchingSolutionId ?? null,
    criteria: (source?.proposedCriteria ?? []).map((c) => ({
      ...criterion(),
      description: c.description,
      marks: c.marks,
      partialCreditConditions: c.partialRule ? [c.partialRule] : [],
    })),
  };
}
function rows(d: View) {
  const saved = d.rubric ?? [];
  return [
    ...d.questions.map(
      (q) => saved.find((r) => r.questionId === q.questionId) ?? initial(d, q),
    ),
    ...saved.filter((q) => q.manual),
  ];
}
export function RubricEditor({
  draft: d,
  busy,
  submit,
  api,
  update,
  dirty,
  back,
}: {
  draft: View;
  busy: boolean;
  submit: (task: () => Promise<void>) => void;
  api: (body?: object, id?: string) => Promise<View>;
  update: (v: View) => void;
  dirty: (v: boolean) => void;
  back: () => void;
}) {
  const [rubric, setRubric] = useState(() => rows(d));
  const [index, select] = useState(0);
  const [total, setTotal] = useState(d.details.totalMarks);
  const [reviewed, setReviewed] = useState(d.reviewed ?? false);
  const [changed, setChanged] = useState(false);
  const [levels, setLevels] = useState<Record<string, string>>({});
  const q = rubric[index];
  const original = d.questions.find((r) => r.questionId === q?.questionId);
  const locked = d.lifecycle === "approved" || d.lifecycle === "archived";
  const ref = { id: d.examDraftId, revision: d.revision };
  const unused = d.solutions.filter(
    (s) => !rubric.some((r) => r.matchingSolutionId === s.id),
  );
  const issues = validateRubric(
    {
      ...d,
      reviewed,
      details: { ...d.details, totalMarks: total },
      questions: d.questions.map((s) => ({
        ...s,
        matchingSolutionId:
          rubric.find((r) => r.questionId === s.questionId)
            ?.matchingSolutionId ?? null,
      })),
    },
    rubric,
  );
  const ready = rubric.filter(
    (r) => !issues.some((i) => i.questionId === r.questionId),
  ).length;
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    if (changed) window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);
  function touch() {
    dirty(true);
    setChanged(true);
    setReviewed(false);
  }
  function change(next: Partial<Question>) {
    touch();
    setRubric(
      rubric.map((r) => (r === q ? { ...q, reviewed: false, ...next } : r)),
    );
  }
  function match(id: string) {
    const s = d.solutions.find((x) => x.id === id);
    if (
      (q.officialAnswer ||
        q.solutionSteps.length ||
        rubric.some((r) => r.matchingSolutionId === id)) &&
      !confirm(
        "Replace the answer and steps, and clear any previous assignment? Review the existing criteria after rematching.",
      )
    )
      return;
    touch();
    setRubric(
      rubric.map((r) =>
        r === q
          ? {
              ...q,
              reviewed: false,
              manualAnswer: false,
              matchingSolutionId: id || null,
              officialAnswer: s?.item.officialAnswer ?? "",
              solutionSteps: s?.item.solutionSteps ?? [],
            }
          : r.matchingSolutionId === id
            ? {
                ...r,
                matchingSolutionId: null,
                officialAnswer: "",
                solutionSteps: [],
                reviewed: false,
              }
            : r,
      ),
    );
  }
  function finish(v: View) {
    dirty(false);
    setChanged(false);
    update(v);
  }
  async function persist(check: boolean) {
    if (
      rubric.some((r) =>
        r.criteria.some((c) =>
          c.allowedScoreLevels.some((n) => !Number.isFinite(n)),
        ),
      )
    )
      throw Error("Enter numeric allowed scores separated by commas.");
    const saved = await api({
      ...ref,
      action: "rubric",
      rubric,
      totalMarks: total,
      reviewed,
    });
    finish(saved);
    if (check)
      finish(
        await api({
          id: saved.examDraftId,
          revision: saved.revision,
          action: "validate",
        }),
      );
  }
  const discard = () => !changed || confirm("Discard unsaved changes?");
  return (
    <div className="grid gap-4 min-w-0">
      <section className={card}>
        <h3 className="font-bold text-lg">
          Marking scheme &middot; Version {d.rubricVersion ?? 1}
        </h3>
        <p role="status">
          {locked
            ? d.lifecycle
            : changed
              ? "Unsaved changes"
              : "Saved revision " + d.revision}{" "}
          &middot; {ready} of {rubric.length} questions ready
        </p>
        {d.history?.map((h) => (
          <button
            className="text-left underline"
            disabled={busy}
            key={h.draftId}
            onClick={() => {
              if (discard())
                submit(async () => finish(await api(undefined, h.draftId)));
            }}
          >
            Approved version {h.version} &middot;{" "}
            {new Date(h.approvedAt).toLocaleString()}
          </button>
        ))}
        {d.lifecycle === "approved" && (
          <button
            className={button}
            disabled={busy}
            onClick={() =>
              submit(async () =>
                finish(await api({ ...ref, action: "revise" })),
              )
            }
          >
            Create new revision
          </button>
        )}
        {!locked && !d.complete && (
          <button
            disabled={busy}
            className="underline"
            onClick={() => {
              if (discard()) {
                dirty(false);
                back();
              }
            }}
          >
            Return to extraction and retry failed pages
          </button>
        )}
        <details>
          <summary>
            Original document warnings ({d.extractionWarnings.length})
          </summary>
          {d.extractionWarnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </details>
        {rubric.some((q) => q.optionalGroup?.trim()) && (
          <p>
            Choose the required answers for each optional group in the scanner before grading.
          </p>
        )}
        <label>
          Examination total
          <input
            disabled={busy || locked}
            type="number"
            step="any"
            className={field}
            value={total ?? ""}
            onChange={(e) => {
              touch();
              setTotal(value(e.target.value));
            }}
          />
        </label>
        <nav className="flex flex-wrap gap-2" aria-label="Questions">
          {rubric.map((r, i) => (
            <button
              key={r.questionId}
              aria-current={index === i}
              className={index === i ? button : "border rounded px-3"}
              onClick={() => select(i)}
            >
              {r.sectionId} Q{r.questionNumber || i + 1}
              {r.subQuestionNumber}
            </button>
          ))}
          {!locked && (
            <button
              disabled={busy}
              className="underline"
              onClick={() => {
                touch();
                select(rubric.length);
                setRubric([...rubric, initial(d)]);
              }}
            >
              Add manual question
            </button>
          )}
        </nav>
      </section>
      {q && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <aside className={card + " self-start"}>
            <h4 className="font-bold">Original sources</h4>
            {original && (
              <>
                <p dir="auto">{original.questionText}</p>
                {[
                  ...original.equations,
                  ...original.tables,
                  ...original.diagrams,
                  ...original.options,
                ].map((s, i) => (
                  <p key={i}>{s}</p>
                ))}
                {original.sourcePageReferences.map((r, i) => (
                  <p key={i}>
                    {r.role} {r.page} &middot; {r.evidence}
                  </p>
                ))}
                {original.extractionWarnings.map((w, i) => (
                  <p className="text-amber-800" key={i}>
                    {w}
                  </p>
                ))}
              </>
            )}
            {d.solutions.map((s, i) => (
              <details key={s.id}>
                <summary>
                  Solution {i + 1} &middot; {s.item.sectionId}{" "}
                  {s.item.questionNumber}
                  {s.item.subQuestionNumber}{" "}
                  {unused.includes(s) ? "(unused)" : ""}
                </summary>
                <p>{s.item.officialAnswer}</p>
                {s.item.solutionSteps.map((t, j) => (
                  <p key={j}>{t}</p>
                ))}
                {s.item.criteria.map((c, j) => (
                  <p key={j}>
                    {c.description} ({c.marks ?? "?"}) {c.partialRule}
                  </p>
                ))}
                {s.refs.map((r, j) => (
                  <p key={j}>
                    Page {r.page} &middot; {r.evidence}
                  </p>
                ))}
              </details>
            ))}
            {d.pages.map((p) => (
              <details key={p.id}>
                <summary>
                  {p.role} page {p.page} &middot; {p.state}
                </summary>
                {p.typed ? (
                  <p className="whitespace-pre-wrap">{p.typed}</p>
                ) : p.mime === "application/pdf" ? (
                  <a className="underline" href={"/api/files/" + p.fileId}>
                    Download PDF, page {p.filePage}
                  </a>
                ) : (
                  <img
                    loading="lazy"
                    src={"/api/files/" + p.fileId}
                    alt={p.role + " page " + p.page}
                  />
                )}
              </details>
            ))}
          </aside>
          <fieldset
            disabled={busy || locked}
            className={card}
            key={q.questionId}
          >
            <legend className="font-bold">Question {index + 1}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  "sectionId",
                  "questionNumber",
                  "subQuestionNumber",
                  "optionalGroup",
                ] as const
              ).map((k, i) => (
                <label key={k}>
                  {
                    ["Section", "Question number", "Subpart", "Optional group"][
                      i
                    ]
                  }
                  <input
                    className={field}
                    value={q[k] ?? ""}
                    onChange={(e) => change({ [k]: e.target.value })}
                  />
                </label>
              ))}
              {q.optionalGroup && (
                <label>
                  Number to answer
                  <input
                    className={field}
                    type="number"
                    min={1}
                    value={q.choose}
                    onChange={(e) => change({ choose: Number(e.target.value) })}
                  />
                </label>
              )}
              <label>
                Question type
                <select
                  className={field}
                  value={q.questionType}
                  onChange={(e) =>
                    change({
                      questionType: e.target.value as Question["questionType"],
                      correctOption: null,
                    })
                  }
                >
                  {[
                    "UNKNOWN",
                    "MCQ",
                    "FILL_BLANK",
                    "SHORT_ANSWER",
                    "LONG_ANSWER",
                    "MATH",
                    "PROGRAMMING",
                  ].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              {(["maxMarks", "increment"] as const).map((k, i) => (
                <label key={k}>
                  {i ? "Score increment" : "Maximum marks"}
                  <input
                    type="number"
                    step="any"
                    className={field}
                    value={q[k] ?? ""}
                    onChange={(e) => change({ [k]: value(e.target.value) })}
                  />
                </label>
              ))}
            </div>
            <label>
              Question text
              <textarea
                className={field}
                dir="auto"
                value={q.questionText}
                onChange={(e) => change({ questionText: e.target.value })}
              />
            </label>
            <label>
              Match solution
              <select
                className={field}
                value={q.matchingSolutionId ?? ""}
                onChange={(e) => match(e.target.value)}
              >
                <option value="">No match</option>
                {d.solutions.map((s, i) => (
                  <option value={s.id} key={s.id}>
                    {i + 1}. {s.item.sectionId} {s.item.questionNumber}
                    {s.item.subQuestionNumber} &middot;{" "}
                    {s.item.officialAnswer?.slice(0, 70)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Official answer
              <textarea
                className={field}
                dir="auto"
                value={q.officialAnswer}
                onChange={(e) => change({ officialAnswer: e.target.value })}
              />
            </label>
            {!q.matchingSolutionId && (
              <label>
                <input
                  type="checkbox"
                  checked={q.manualAnswer}
                  onChange={(e) => change({ manualAnswer: e.target.checked })}
                />{" "}
                I verified this typed answer from the source
              </label>
            )}
            {q.questionType === "MCQ" && (
              <label>
                Correct option (use this letter as the official answer)
                <select
                  className={field}
                  value={q.correctOption ?? ""}
                  onChange={(e) =>
                    change({
                      correctOption: (e.target.value ||
                        null) as Question["correctOption"],
                    })
                  }
                >
                  {["", "A", "B", "C", "D"].map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              </label>
            )}
            {(["options", "solutionSteps", "acceptedAnswers"] as const).map(
              (k, i) => (
                <label key={k}>
                  {
                    ["Options in order", "Solution steps", "Accepted answers"][
                      i
                    ]
                  }{" "}
                  (one per line)
                  <textarea
                    className={field}
                    value={q[k].join("\n")}
                    onChange={(e) => change({ [k]: split(e.target.value) })}
                  />
                </label>
              ),
            )}
            <h4 className="font-semibold">
              {locked ? "Saved" : "Proposed"} criteria &middot;{" "}
              {Number(
                q.criteria
                  .reduce((sum, c) => sum + (c.marks ?? 0), 0)
                  .toFixed(3),
              )}{" "}
              / {q.maxMarks ?? "?"} allocated
            </h4>
            {q.criteria.map((c, i) => {
              const patch = (next: Partial<Criterion>) =>
                change({
                  criteria: q.criteria.map((x) =>
                    x === c ? { ...x, ...next } : x,
                  ),
                });
              return (
                <section key={c.id} className={card}>
                  <h5 className="font-bold">Criterion {i + 1}</h5>
                  {(
                    [
                      "description",
                      "fullCreditRequirements",
                      "errorCarriedForward",
                    ] as const
                  ).map((k, j) => (
                    <label key={k}>
                      {
                        [
                          "Description",
                          "Full credit requirements",
                          "Error carried forward rule",
                        ][j]
                      }
                      <textarea
                        className={field}
                        value={c[k]}
                        onChange={(e) => patch({ [k]: e.target.value })}
                      />
                    </label>
                  ))}
                  <label>
                    Criterion marks
                    <input
                      className={field}
                      type="number"
                      step="any"
                      value={c.marks ?? ""}
                      onChange={(e) => patch({ marks: value(e.target.value) })}
                    />
                  </label>
                  <label>
                    Allowed scores (comma separated, including zero and full
                    marks)
                    <input
                      className={field}
                      value={levels[c.id] ?? c.allowedScoreLevels.join(", ")}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setLevels({ ...levels, [c.id]: raw });
                        patch({
                          allowedScoreLevels: raw.trim()
                            ? raw
                                .split(",")
                                .map((s) => (s.trim() ? Number(s) : NaN))
                            : [],
                        });
                      }}
                    />
                  </label>
                  {(
                    [
                      "partialCreditConditions",
                      "alternatives",
                      "requiredFormulas",
                      "requiredUnits",
                      "keywords",
                    ] as const
                  ).map((k, j) => (
                    <label key={k}>
                      {
                        [
                          "Partial credit conditions",
                          "Alternatives",
                          "Required formulas",
                          "Required units",
                          "Keywords",
                        ][j]
                      }{" "}
                      (one per line)
                      <textarea
                        className={field}
                        value={c[k].join("\n")}
                        onChange={(e) => patch({ [k]: split(e.target.value) })}
                      />
                    </label>
                  ))}
                  <label>
                    <input
                      type="checkbox"
                      checked={c.exactWording}
                      onChange={(e) =>
                        patch({ exactWording: e.target.checked })
                      }
                    />{" "}
                    Require exact wording
                  </label>
                  <button
                    className="text-red-700"
                    onClick={() =>
                      change({ criteria: q.criteria.filter((x) => x !== c) })
                    }
                  >
                    Remove criterion
                  </button>
                </section>
              );
            })}
            <button
              className={button}
              onClick={() => change({ criteria: [...q.criteria, criterion()] })}
            >
              Add criterion
            </button>
            <label>
              <input
                type="checkbox"
                checked={q.reviewed}
                onChange={(e) => change({ reviewed: e.target.checked })}
              />{" "}
              I checked this question and resolved its source warnings
            </label>
            {q.manual && (
              <button
                onClick={() => {
                  touch();
                  setRubric(rubric.filter((x) => x !== q));
                  select(0);
                }}
              >
                Remove manual question
              </button>
            )}
          </fieldset>
        </div>
      )}
      {!locked && (
        <section className={card}>
          <label>
            <input
              type="checkbox"
              checked={reviewed}
              disabled={busy}
              onChange={(e) => {
                touch();
                setReviewed(e.target.checked);
              }}
            />{" "}
            I checked all source pages and warnings, completed missing content
            and excluded {unused.length} unused solutions
          </label>
          <div aria-live="polite">
            {issues.map((i, n) => {
              const pos = rubric.findIndex(
                (r) => r.questionId === i.questionId,
              );
              const criterion = rubric[pos]?.criteria.findIndex(
                (c) => c.id === i.criterionId,
              );
              return (
                <p key={n} className="text-amber-800">
                  {pos >= 0 && (
                    <button className="underline" onClick={() => select(pos)}>
                      Question {pos + 1}{" "}
                      {criterion >= 0 ? "criterion " + (criterion + 1) : ""}{" "}
                      &middot;{" "}
                    </button>
                  )}
                  {i.message}
                </p>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              disabled={busy}
              onClick={() => {
                if (discard())
                  submit(async () =>
                    finish(await api(undefined, d.examDraftId)),
                  );
              }}
            >
              Reload saved draft
            </button>
            <button
              className={button}
              disabled={busy}
              onClick={() => submit(() => persist(false))}
            >
              Save draft
            </button>
            <button
              className={button}
              disabled={busy}
              onClick={() => submit(() => persist(true))}
            >
              Save and validate marking scheme
            </button>
            <button
              className={button}
              disabled={
                busy ||
                changed ||
                !!issues.length ||
                d.lifecycle !== "ready_for_approval"
              }
              onClick={() => {
                if (
                  confirm(
                    "Approve this examination and permanently freeze this marking scheme?",
                  )
                )
                  submit(async () =>
                    finish(
                      await api({ ...ref, action: "approve", confirm: true }),
                    ),
                  );
              }}
            >
              Approve examination
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
