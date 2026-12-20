import type { ExamQuestion } from "@/types/exam";

export interface OcrAnswerSegment {
  segmentId: string;
  pageId: string;
  pageNumber: number;
  text: string;
  rawText: string;
  questionNumber?: string;
  subQuestionNumber?: string;
  sectionId?: string;
  selectedOption?: string;
  confidence: number;
  continuation: boolean;
  unreadable: boolean;
  uncertain: boolean;
  crossedOut: boolean;
  questionId?: string;
  mappingStatus: "mapped" | "ambiguous" | "unmapped";
  candidateQuestionIds: string[];
}
export type OcrCandidate = Partial<OcrAnswerSegment> & { text?: string; questionId?: string };
const norm = (v: unknown) =>
  String(v ?? "")
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase()
    .replace(/[().\s]/g, "");

const normQuestionNum = (v: unknown) => {
  const cleaned = norm(
    String(v ?? "")
      .normalize("NFKC")
      .trim()
      .replace(/^(?:question|ques|q|answer|ans|sol|solution)\s*[.#:-]?\s*/i, ""),
  );
  return /^\d+$/.test(cleaned) ? String(Number.parseInt(cleaned, 10)) : cleaned;
};

const normSection = (v: unknown) => {
  const raw = String(v ?? "").normalize("NFKC").trim();
  if (!raw) return "";
  if (/^(?:question|ques|q|answer|ans|problem|prob)\s*[.#:-]?\s*\d+/i.test(raw)) {
    return "";
  }
  return norm(raw);
};

export function mapAnswerSegments(
  candidates: OcrCandidate[],
  questions: ExamQuestion[],
  pageId: string,
  pageNumber: number,
): OcrAnswerSegment[] {
  return candidates.map((candidate, index) => {
    const explicit = questions.find((q) => q.id === candidate.questionId);
    let matches: ExamQuestion[] = explicit ? [explicit] : [];
    if (!explicit && candidate.questionNumber) {
      const n = normQuestionNum(candidate.questionNumber),
        sub = norm(candidate.subQuestionNumber),
        section = normSection(candidate.sectionId);
      matches = questions.filter((q) => {
        const [rawGroup, rawNumber, rawPart] = q.sourceNumber ?? [];
        const group = normSection(rawGroup);
        const number = normQuestionNum(rawNumber);
        const part = norm(rawPart);
        return (
          (number || normQuestionNum(q.number)) === n &&
          (!sub || part === sub) &&
          (!section || !group || group === section)
        );
      });
      // Fallback: if student answered subparts (a)..(d) of a parent-only question (part === ""),
      // map those subparts to the parent question when no subpart question exists.
      if (matches.length === 0 && sub) {
        matches = questions.filter((q) => {
          const [rawGroup, rawNumber, rawPart] = q.sourceNumber ?? [];
          const group = normSection(rawGroup);
          const number = normQuestionNum(rawNumber);
          const part = norm(rawPart);
          return (
            !part &&
            (number || normQuestionNum(q.number)) === n &&
            (!section || !group || group === section)
          );
        });
      }
    }
    const status = matches.length === 1 ? "mapped" : matches.length > 1 ? "ambiguous" : "unmapped";
    const selected = candidate.selectedOption?.toUpperCase();
    const text = String(candidate.text ?? "");
    return {
      segmentId: `${pageId}:${index}`,
      pageId,
      pageNumber,
      text,
      rawText: String(candidate.rawText ?? text),
      questionNumber: candidate.questionNumber,
      subQuestionNumber: candidate.subQuestionNumber,
      sectionId: candidate.sectionId,
      selectedOption: selected,
      confidence: Number.isFinite(candidate.confidence)
        ? Math.max(0, Math.min(1, Number(candidate.confidence)))
        : 0,
      continuation: Boolean(candidate.continuation),
      unreadable: Boolean(candidate.unreadable),
      uncertain: Boolean(candidate.uncertain),
      crossedOut: Boolean(candidate.crossedOut),
      questionId: status === "mapped" ? matches[0].id : undefined,
      mappingStatus: status,
      candidateQuestionIds: matches.map((q) => q.id),
    };
  });
}

export function combineConfirmedSegments(segments: OcrAnswerSegment[]) {
  const unresolved = segments.filter(
    (s) =>
      !s.crossedOut && (s.unreadable || s.uncertain || s.mappingStatus !== "mapped" || !s.questionId),
  );
  const byQuestion = new Map<string, OcrAnswerSegment[]>();
  for (const segment of segments) {
    if (
      segment.mappingStatus !== "mapped" ||
      segment.uncertain ||
      !segment.questionId ||
      segment.crossedOut ||
      segment.unreadable
    )
      continue;
    byQuestion.set(segment.questionId, [...(byQuestion.get(segment.questionId) ?? []), segment]);
  }
  return {
    unresolved,
    answers: Object.fromEntries(
      [...byQuestion].map(([id, items]) => [
        id,
        items
          .map((x) => {
            const t = x.text.trim();
            if (!t) return "";
            if (
              items.length > 1 &&
              x.subQuestionNumber &&
              !/^\s*\(?[a-z0-9ivx]+\s*[).:-]/i.test(t)
            ) {
              return `(${x.subQuestionNumber.trim()}) ${t}`;
            }
            return x.text;
          })
          .filter(Boolean)
          .join("\n"),
      ]),
    ),
  };
}
