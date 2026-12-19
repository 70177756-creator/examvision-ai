import { createHash } from "node:crypto";
import {
  version,
  type DraftData,
  type Question,
  type Solution,
  type SourcePage,
} from "./draftContracts";

export function stableId(seed: string) {
  const h = createHash("sha256").update(seed).digest("hex");
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "8" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}
const normalize = (s: string | null) =>
  s?.normalize("NFKC").trim().toLowerCase() ?? "";
function key(item: Question | Solution) {
  const section = normalize(item.sectionId).replace(/^section\s+/, "");
  const number = normalize(item.questionNumber).replace(
    /^(?:question|q)\s*\.?\s*/,
    "",
  );
  const parsed = /^(\d+)(?:\s*[.(]\s*([\p{L}\d]+)\)?)?[.:]?$/u.exec(number);
  const sub = normalize(item.subQuestionNumber).replace(/^\(|\)$/g, "");
  if (!parsed || (parsed[2] && sub && parsed[2] !== sub)) return null;
  return JSON.stringify([section, parsed[1], sub || parsed[2] || ""]);
}
function source(p: SourcePage, evidence: string | null) {
  return {
    role: p.role,
    page: p.page,
    filePage: p.filePage,
    fileId: p.fileId,
    evidence,
    model: p.extractionModelId,
  };
}
function collect<T extends Question | Solution>(
  pages: SourcePage[],
  role: SourcePage["role"],
) {
  const groups: {
    id: string;
    item: T;
    refs: ReturnType<typeof source>[];
    warnings: string[];
  }[] = [];
  for (const p of pages.filter((p) => p.role === role && p.extracted)) {
    for (const [index, raw] of p.extracted!.items.entries()) {
      const part = structuredClone(raw) as T;
      const warnings = p.extracted!.warnings.length
        ? ["Check warnings on " + role + " page " + p.page]
        : [];
      if (part.uncertain || p.extracted!.unreadable)
        warnings.push("Uncertain or unreadable content");
      if (!part.evidence) warnings.push("Missing source evidence");
      const previous = groups.at(-1);
      if (
        part.continuation &&
        index === 0 &&
        previous &&
        previous.refs.at(-1)?.page === p.page - 1 &&
        key(part) &&
        key(part) === key(previous.item)
      ) {
        const first = previous.item;
        previous.refs.push(source(p, part.evidence));
        previous.warnings.push(...warnings);
        if ("questionText" in first && "questionText" in part) {
          first.questionText = [first.questionText, part.questionText]
            .filter(Boolean)
            .join("\n");
          for (const field of [
            "options",
            "equations",
            "tables",
            "diagrams",
          ] as const)
            first[field].push(...part[field]);
          if (
            first.maxMarks !== null &&
            part.maxMarks !== null &&
            first.maxMarks !== part.maxMarks
          )
            previous.warnings.push("Conflicting marks across pages");
          first.maxMarks ??= part.maxMarks;
          first.optionalGroup ??= part.optionalGroup;
        } else if ("officialAnswer" in first && "officialAnswer" in part) {
          first.officialAnswer = [first.officialAnswer, part.officialAnswer]
            .filter(Boolean)
            .join("\n");
          first.solutionSteps.push(...part.solutionSteps);
          first.criteria.push(...part.criteria);
        }
        continue;
      }
      if (part.continuation) warnings.push("Unresolved continuation");
      groups.push({
        id: stableId(p.id + ":" + index),
        item: part,
        refs: [source(p, part.evidence)],
        warnings,
      });
    }
  }
  return groups;
}

export function assembleDraft(
  examDraftId: string,
  revision: number,
  data: DraftData,
) {
  const papers = collect<Question>(data.pages, "paper");
  const solutions = collect<Solution>(data.pages, "solution");
  const used = new Set<string>();
  const extractionWarnings: string[] = [];
  const complete =
    (["paper", "solution"] as const).every((role) =>
      data.pages.some((p) => p.role === role),
    ) && data.pages.every((p) => p.state === "done");
  if (!complete)
    extractionWarnings.push(
      "Extraction incomplete. Matching waits for all pages.",
    );
  for (const p of data.pages) {
    if (p.extracted?.unreadable)
      extractionWarnings.push(p.role + " page " + p.page + " is unreadable");
    for (const warning of p.extracted?.warnings ?? [])
      extractionWarnings.push(p.role + " page " + p.page + ": " + warning);
  }
  if (!data.details.totalMarks)
    extractionWarnings.push("Confirm the examination total.");
  if (!papers.length) extractionWarnings.push("No questions extracted.");
  const reserved = new Set(Object.values(data.matches ?? {}));
  const questions = papers.map(({ item: q, id, refs, warnings }) => {
    const k = key(q);
    const candidates = solutions.filter((s) => k && key(s.item) === k);
    const duplicate = papers.filter((p) => key(p.item) === k).length > 1;
    const uncertain =
      !q.questionText ||
      !k ||
      duplicate ||
      candidates.length > 1 ||
      warnings.length ||
      candidates[0]?.warnings.length;
    const autoMatched =
      complete &&
      !uncertain &&
      candidates.length === 1 &&
      candidates[0].item.officialAnswer
        ? candidates[0]
        : undefined;
    const override = Object.prototype.hasOwnProperty.call(
      data.matches ?? {},
      id,
    );
    const chosen = override
      ? solutions.find((s) => s.id === data.matches![id])
      : autoMatched && !reserved.has(autoMatched.id)
        ? autoMatched
        : undefined;
    const matched = chosen && !used.has(chosen.id) ? chosen : undefined;
    const matchingStatus =
      !complete && !matched
        ? "pending"
        : matched
          ? "matched"
          : uncertain
            ? "ambiguous"
            : "missing";
    if (!matched)
      warnings.push(
        duplicate ? "Repeated question number" : "Solution " + matchingStatus,
      );
    if (matched) used.add(matched.id);
    if (candidates.length === 1 && !candidates[0].item.officialAnswer)
      warnings.push("Missing official answer");
    if (!q.questionText) warnings.push("Missing question text");
    if (q.maxMarks === null) warnings.push("Missing maximum marks");
    if (q.optionalGroup) warnings.push("Check optional group and total");
    if (q.questionType === "UNKNOWN") warnings.push("Uncertain question type");
    const solution = matched?.item;
    const criteria = solution?.criteria ?? [];
    const proposedCriteria = criteria.map((c) => ({
      ...c,
      origin: "official",
      approved: false,
    }));
    if (solution && !criteria.length) {
      warnings.push("No allocation supplied. Proposed checklist only.");
      for (const description of solution.solutionSteps.length
        ? solution.solutionSteps
        : [solution.officialAnswer!])
        proposedCriteria.push({
          description,
          marks: null,
          partialRule: null,
          origin: "proposed",
          approved: false,
        });
    }
    if (
      criteria.some((c) => c.marks === null) ||
      (criteria.length &&
        criteria.reduce((n, c) => n + (c.marks ?? 0), 0) !== q.maxMarks)
    )
      warnings.push("Check criterion allocation");
    if (
      !criteria.length ||
      criteria.some((c) => !c.partialRule && (c.marks === null || c.marks > 1))
    )
      warnings.push("Confirm partial credit policy");
    return {
      ...q,
      questionId: id,
      matchingSolutionId: matched?.id ?? null,
      officialAnswer: solution?.officialAnswer ?? null,
      solutionSteps: solution?.solutionSteps ?? [],
      proposedCriteria,
      matchingStatus,
      reviewRequired: data.lifecycle !== "approved",
      extractionWarnings: warnings,
      sourcePageReferences: [...refs, ...(matched?.refs ?? [])],
      extractionModelId: refs[0].model,
      extractionVersion: version,
    };
  });
  if (
    data.details.totalMarks &&
    questions.reduce((sum, q) => sum + (q.maxMarks ?? 0), 0) !==
      data.details.totalMarks
  )
    extractionWarnings.push("Question marks differ from the supplied total.");
  for (const q of data.rubric ?? [])
    if (q.manual && q.matchingSolutionId) used.add(q.matchingSolutionId);
  const unmatchedSolutions = solutions.filter((s) => !used.has(s.id));
  if (unmatchedSolutions.length)
    extractionWarnings.push(
      "Check unmatched solution entries: " + unmatchedSolutions.length,
    );
  return {
    examDraftId,
    revision,
    lifecycle: "draft" as NonNullable<DraftData["lifecycle"]>,
    ...data,
    questions,
    solutions,
    unmatchedSolutions,
    extractionWarnings,
    reviewRequired: data.lifecycle !== "approved",
    extractionVersion: version,
    complete,
    active: data.lifecycle === "approved",
  };
}
export type DraftView = ReturnType<typeof assembleDraft>;
