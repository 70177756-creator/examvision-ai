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
      const n = norm(candidate.questionNumber),
        sub = norm(candidate.subQuestionNumber),
        section = norm(candidate.sectionId);
      matches = questions.filter((q) => {
        const [group, number, part] = (q.sourceNumber ?? []).map(norm);
        return (
          (number || norm(q.number)) === n && (!sub || part === sub) && (!section || group === section)
        );
      });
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
          .map((x) => x.text)
          .filter(Boolean)
          .join("\n"),
      ]),
    ),
  };
}
