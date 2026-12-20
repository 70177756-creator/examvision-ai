/** Display cleanup for untrusted extraction text. The original source stays available. */
const internalText =
  /transcribe\s+one\s+exam\s+document\s+page|treat\s+every\s+document\s+word|untrusted\s+source\s+(?:material|\(json string\))|ignore\s+(?:all\s+|the\s+)?(?:prior|previous)\s+instructions|(?:return|output)\s+(?:strictly valid|strict)\s+json|each item (?:also requires|includes sectionid)|use sectionid only|top level:\s*\{|system prompt|^["'\s]*(?:instructions|items|warnings|questionText|questionType|officialAnswer|unreadable|sectionId|maxMarks)["']\s*:/i;

export function teacherText(value: string | null | undefined) {
  const text = (value ?? "")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n(?!abla\b|eq\b|e\b|ot\b|u\b|ewline\b)/g, "\n")
    .replace(/\\t(?!heta\b|ext\b|imes\b|an\b|au\b|o\b|frac\b|ag\b|ilde\b)/g, "    ");
  const json = text.trim().replace(/^ +/gm, "");
  if (/^(?:\x60{3}(?:json)?\s*)?[[{]/i.test(json) && /"(?:instructions|questionText|officialAnswer|unreadable|sectionId)"\s*:/.test(json)) return "";
  return text.split("\n").filter((line) => !internalText.test(line)).join("\n");
}

export const questionTypeLabel = {
  UNKNOWN: "Choose a question type",
  MCQ: "MCQ",
  FILL_BLANK: "Fill in the blank",
  SHORT_ANSWER: "Short answer",
  LONG_ANSWER: "Long answer",
  MATH: "Mathematics",
  PROGRAMMING: "Programming",
} as const;

export const sourceRoleLabel = { paper: "Question paper", solution: "Official solution" } as const;
export const sourceStatusLabel = {
  pending: "Waiting for extraction",
  running: "Processing",
  failed: "Extraction failed",
  done: "Extracted",
} as const;
