import { generateDraftRubric, type DraftView } from "./draftMatching";
import type { RubricEdit } from "./draftContracts";

export type RubricIssue = {
  code: string;
  message: string;
  questionId?: string;
  criterionId?: string;
};
const scale = (value: number | null) => Math.round((value ?? 0) * 1000);
const precise = (value: number | null) =>
  value !== null && Number.isFinite(value) && scale(value) / 1000 === value;
const normalize = (s: string | null) =>
  (s ?? "").normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
export function validateRubric(
  draft: DraftView,
  rubric: RubricEdit[] = draft.rubric ?? [],
) {
  const issues: RubricIssue[] = [];
  const ids = new Set<string>(),
    numbers = new Set<string>(),
    used = new Set<string>();
  const groups = new Map<
    string,
    { marks: number; count: number; choose: number }
  >();
  let total = 0;
  if (
    !rubric.length ||
    draft.questions.some(
      (q) => !rubric.some((r) => !r.manual && r.questionId === q.questionId),
    ) ||
    new Set(rubric.map((q) => q.questionId)).size !== rubric.length
  )
    issues.push({
      code: "coverage",
      message:
        "Include each extracted question once and at least one question.",
    });
  if (!draft.reviewed)
    issues.push({
      code: "review",
      message: "Confirm review of all sources, warnings and unused solutions.",
    });
  if (
    draft.pages.some((p) => p.state === "running") ||
    !["paper", "solution"].every((role) =>
      draft.pages.some((p) => p.role === role),
    )
  )
    issues.push({
      code: "sources",
      message: "Provide both documents and finish any running request.",
    });
  for (const q of rubric) {
    const add = (code: string, message: string, criterionId?: string) =>
      issues.push({ code, message, questionId: q.questionId, criterionId });
    const original = draft.questions.find((x) => x.questionId === q.questionId);
    if (!q.reviewed)
      add("review", "Verify question, answer, allocation and warnings.");
    if (!q.questionText.trim() || q.questionType === "UNKNOWN")
      add("question", "Enter the question and choose its type.");
    const number = normalize(q.questionNumber)
      .replace(/^(?:question|q)\s*\.?\s*/, "")
      .replace(/\s+/g, "");
    const sub = normalize(q.subQuestionNumber).replace(/[()]/g, "");
    const parsed = /^(\d+)(?:[.(]([\p{L}\d]+)\)?)?[.:]?$/u.exec(number);
    if (parsed?.[2] && sub && parsed[2] !== sub)
      add("number", "Resolve conflicting subpart labels.");
    const key = JSON.stringify([
      normalize(q.sectionId).replace(/^section /, ""),
      parsed?.[1] ?? number,
      sub || parsed?.[2] || "",
    ]);
    if (!number || numbers.has(key))
      add("number", "Use a unique number and subpart within the section.");
    numbers.add(key);
    if (!q.officialAnswer.trim()) add("answer", "Supply the official answer.");
    const match = q.matchingSolutionId;
    if (match) {
      if (
        q.manualAnswer ||
        used.has(match) ||
        !draft.solutions.some((s) => s.id === match) ||
        (!q.manual && match !== original?.matchingSolutionId)
      )
        add("match", "Select a unique solution from this draft.");
      used.add(match);
    } else if (!q.manualAnswer || original?.matchingSolutionId)
      add("match", "Match a solution or explicitly verify a typed answer.");
    const maximum = scale(q.maxMarks),
      step = scale(q.increment);
    if (!precise(q.maxMarks) || maximum <= 0)
      add(
        "marks",
        "Enter positive maximum marks with up to three decimal places.",
      );
    if (!precise(q.increment) || step <= 0 || maximum % step !== 0)
      add(
        "increment",
        "Use a positive increment that divides the maximum exactly.",
      );
    if (q.questionType === "MCQ") {
      const k = "ABCD".indexOf(q.correctOption ?? "!");
      if (
        q.options.length < 2 ||
        q.options.length > 4 ||
        k < 0 ||
        !q.options[k] ||
        q.officialAnswer.trim() !== q.correctOption ||
        new Set(q.options.map(normalize)).size !== q.options.length
      )
        add(
          "key",
          "Enter 2 to 4 distinct options and use the correct letter as the official answer.",
        );
    } else if (q.correctOption) add("key", "Remove the MCQ key.");
    if (!q.criteria.length) add("criteria", "Add at least one criterion.");
    let allocated = 0;
    const descriptions = new Set<string>();
    for (const c of q.criteria) {
      const weight = scale(c.marks),
        levels = c.allowedScoreLevels;
      if (ids.has(c.id) || descriptions.has(normalize(c.description)))
        add("duplicate", "Remove repeated criteria or IDs.", c.id);
      ids.add(c.id);
      descriptions.add(normalize(c.description));
      if (!c.description.trim() || !c.fullCreditRequirements.trim())
        add("full", "Describe the criterion and full credit conditions.", c.id);
      if (!precise(c.marks) || weight <= 0 || weight % step !== 0)
        add(
          "weight",
          "Use positive criterion marks divisible by the increment.",
          c.id,
        );
      allocated += weight;
      if (
        levels.length &&
        (!levels.includes(0) ||
          !levels.includes(c.marks ?? -1) ||
          new Set(levels).size !== levels.length ||
          levels.some(
            (v) =>
              !precise(v) ||
              v < 0 ||
              scale(v) > weight ||
              scale(v) % step !== 0,
          ))
      )
        add(
          "levels",
          "Include zero and full marks, with distinct scores on the increment.",
          c.id,
        );
      const partial = levels.length ? levels.length > 2 : weight > step;
      if (
        q.questionType === "MCQ"
          ? levels.length > 2 || c.partialCreditConditions.length > 0
          : partial !== !!c.partialCreditConditions.length
      )
        add(
          "partial",
          "Define conditions for intermediate scores only. For all or nothing, allow zero and full marks only.",
          c.id,
        );
    }
    if (allocated !== maximum)
      add("allocation", "Allocate exactly the maximum marks.");
    const group = normalize(q.optionalGroup);
    if (group) {
      const g = groups.get(group) ?? {
        marks: maximum,
        count: 0,
        choose: q.choose,
      };
      if (g.marks !== maximum || g.choose !== q.choose)
        add("group", "Options must share maximum marks and number to answer.");
      g.count++;
      groups.set(group, g);
    } else total += maximum;
  }
  for (const [name, g] of groups) {
    if (g.choose >= g.count)
      issues.push({
        code: "group",
        message: "Check how many questions to answer in group " + name,
      });
    total += g.choose * g.marks;
  }
  if (
    !precise(draft.details.totalMarks) ||
    total <= 0 ||
    total !== scale(draft.details.totalMarks)
  )
    issues.push({
      code: "total",
      message:
        "Set exam total to the required allocation of " +
        total / 1000 +
        " marks.",
    });
  return issues;
}

export type RubricReadiness = {
  ready: number;
  total: number;
  readyIds: string[];
  canApprove: boolean;
};

/** Readiness measures saved question content. Approval also requires teacher acknowledgements. */
export function getRubricReadiness(draft: DraftView): RubricReadiness {
  const saved = draft.rubric ?? generateDraftRubric(draft).rubric;
  const issues = validateRubric(draft, saved);
  const incomplete = new Set(issues.filter((issue) => issue.code !== "review").map((issue) => issue.questionId));
  const readyIds = saved.filter((question) => !incomplete.has(question.questionId)).map((question) => question.questionId);
  return {
    ready: readyIds.length,
    total: saved.length || draft.questions.length,
    readyIds,
    canApprove: !!draft.rubric && issues.length === 0 && draft.lifecycle === "ready_for_approval",
  };
}

export function readinessLabel(readiness: Pick<RubricReadiness, "ready" | "total">) {
  return readiness.ready + " of " + readiness.total + " questions ready";
}
