import type { OcrAnswerSegment } from "./answerMapping";
import type { ExamQuestion } from "@/types/exam";
import { teacherText } from "./teacherText";

const letters = ["A", "B", "C", "D"] as const;
type Choice = typeof letters[number];
const partStart = /(?:^|\n)\s*\(([a-z0-9]+)\)\s*/gi;
const optionStart = /(?:^|\s)([A-D])[.)]\s+/g;

export function studentQuestionNumber(question: ExamQuestion) {
  const [section, number, part] = question.sourceNumber ?? [];
  return [section, number || question.number, part && "(" + part + ")"].filter(Boolean).join(" ");
}

/** Older approvals store grouped MCQs as a single rubric-scored question.
 * Display a group only when the approved prompt explicitly lists options for every subpart.
 */
export function approvedMcqParts(question: ExamQuestion) {
  if (question.type !== "SHORT_ANSWER") return [];
  const text = teacherText(question.prompt);
  const labels = [...text.matchAll(partStart)];
  if (labels.length < 2 || new Set(labels.map(label => label[1].toLowerCase())).size !== labels.length) return [];
  const parts = labels.map((entry, index) => {
    const label = entry[1].toLowerCase();
    const body = text.slice(entry.index + entry[0].length, labels[index + 1]?.index).trim();
    const starts = [...body.matchAll(optionStart)];
    const options = starts.map((option, i) => ({
      letter: option[1] as Choice,
      text: body.slice(option.index + option[0].length, starts[i + 1]?.index).trim(),
    }));
    const criteria = question.rubricCriteria.filter(criterion =>
      criterion.description.trim().toLowerCase().startsWith("(" + label + ")") ||
      criterion.description.trim().toLowerCase().startsWith("part (" + label + ")"));
    return {
      label,
      prompt: body.slice(0, starts[0]?.index ?? body.length).trim(),
      options,
      maxMarks: criteria.length ? criteria.reduce((sum, criterion) => sum + criterion.weight, 0) : undefined,
    };
  });
  return parts.every(({ options }) =>
    options.length >= 2 && options.every((option, i) => option.letter === letters[i] && option.text)
  ) ? parts : [];
}

export function approvedMcqOptions(question: ExamQuestion) {
  const options = letters.flatMap(letter => {
    const text = teacherText(question.mcqOptions?.[letter]).trim();
    return text ? [{ letter, text }] : [];
  });
  return options.length ? options : letters.map(letter => ({ letter, text: "" }));
}

export function studentOption(value: string | undefined) {
  const answer = value?.trim().toUpperCase();
  if (answer === "AMBIGUOUS") return answer;
  return /^[A-D](?:$|\s*[-.):]\s)/.exec(answer ?? "")?.[0]?.[0] ?? "";
}

export function selectedMcqParts(value: string, labels: string[]) {
  const selected = new Map<string, string>();
  const unknown: string[] = [];
  for (const line of value.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^\s*\(([a-z0-9]+)\)\s+(.+)/i.exec(line);
    const label = match?.[1].toLowerCase();
    const answer = studentOption(match?.[2]);
    if (label && labels.includes(label) && answer && !selected.has(label)) selected.set(label, answer);
    else unknown.push(line);
  }
  return { selected, unknown };
}

export function confirmedStudentOption(value: string, segments: OcrAnswerSegment[]) {
  const options = new Set(segments.filter(segment =>
    !segment.crossedOut && !segment.uncertain && !segment.unreadable && segment.mappingStatus === "mapped",
  ).map(segment => studentOption(segment.selectedOption || segment.text)).filter(Boolean));
  if (options.size > 1) return "AMBIGUOUS";
  return options.values().next().value ?? studentOption(value);
}
