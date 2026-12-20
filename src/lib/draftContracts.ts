import { z } from "zod";

const short = z.string().trim().min(1).max(100);
const line = z.string().trim().min(1).max(2000);
const long = z.string().trim().min(1).max(12000);
const marks = z.number().positive().max(100000);
const lines = z.array(line).max(30);
export const detailsSchema = z.strictObject({
  title: short,
  subject: short,
  className: short,
  instructions: z.string().trim().max(3000).default(""),
  totalMarks: marks.nullable().default(null),
});
export const roleSchema = z.enum(["paper", "solution"]);
const criterion = z.strictObject({
  description: line,
  marks: marks.nullable(),
  partialRule: line.nullable(),
});
const common = {
  sectionId: short.nullable(),
  questionNumber: short.nullable(),
  subQuestionNumber: short.nullable(),
  evidence: line.nullable(),
  uncertain: z.boolean(),
  continuation: z.boolean(),
};
const question = z.strictObject({
  ...common,
  questionText: long.nullable(),
  questionType: z.enum([
    "MCQ",
    "FILL_BLANK",
    "SHORT_ANSWER",
    "LONG_ANSWER",
    "MATH",
    "PROGRAMMING",
    "UNKNOWN",
  ]),
  maxMarks: marks.nullable(),
  options: lines,
  optionalGroup: short.nullable(),
  equations: lines,
  tables: lines,
  diagrams: lines,
});
const solution = z.strictObject({
  ...common,
  officialAnswer: long.nullable(),
  solutionSteps: lines,
  criteria: z.array(criterion).max(40),
});
const pageFields = {
  instructions: lines,
  warnings: lines,
  unreadable: z.boolean(),
};
export const paperOutput = z.strictObject({
  ...pageFields,
  items: z.array(question).max(60),
});
export const solutionOutput = z.strictObject({
  ...pageFields,
  items: z.array(solution).max(60),
});
export type Role = z.infer<typeof roleSchema>;
export type Question = z.infer<typeof question>;
export type Solution = z.infer<typeof solution>;
export const version = "examvision-reference-v1";
export const editSchema = z.strictObject({
  questionId: z.uuid(),
  questionText: z.string().max(12000),
  officialAnswer: z.string().max(12000),
});
export type DraftEdit = z.infer<typeof editSchema>;
export type SourcePage = {
  id: string;
  role: Role;
  page: number;
  filePage: number;
  fileId?: string;
  contentHash?: string;
  fileName?: string;
  fileBytes?: number;
  mime?: string;
  typed?: string;
  state: "pending" | "running" | "failed" | "done";
  reason?: string;
  attempts: number;
  latencyMs?: number;
  totalTokens?: number;
  extractionModelId?: string;
  method?: "vision" | "embedded" | "typed";
  extracted?: z.infer<typeof paperOutput> | z.infer<typeof solutionOutput>;
};
export interface DraftData {
  details: z.infer<typeof detailsSchema>;
  pages: SourcePage[];
  edits: DraftEdit[];
  pendingRemoval?: string[];
  rubric?: RubricEdit[];
  matches?: Record<string, string | null>;
  reviewed?: boolean;
  seriesId?: string;
  rubricVersion?: number;
  editedBy?: string;
  editedAt?: string;
  lifecycle?:
    | "draft"
    | "needs_review"
    | "ready_for_approval"
    | "approved"
    | "archived";
  approvedExamId?: string;
}
const editLines = z
  .array(z.string().max(2000))
  .max(30)
  .transform((items) => items.map((item) => item.trim()).filter(Boolean));
const criterionEdit = z.strictObject({
  id: z.uuid(),
  description: z.string().max(12000),
  marks: z.number().max(100000).nullable(),
  keywords: editLines,
  fullCreditRequirements: z.string().max(2000),
  partialCreditConditions: editLines,
  alternatives: editLines,
  requiredFormulas: editLines,
  requiredUnits: editLines,
  allowedScoreLevels: z
    .array(z.number().finite().nonnegative().max(100000))
    .max(100),
  errorCarriedForward: z.string().max(2000),
  exactWording: z.boolean(),
});
export const rubricQuestionSchema = z.strictObject({
  manual: z.boolean().default(false),
  reviewed: z.boolean().default(false),
  manualAnswer: z.boolean().default(false),
  choose: z.int().positive().max(200).default(1),
  questionId: z.uuid(),
  sectionId: z.string().max(100).nullable(),
  questionNumber: z.string().max(100).nullable(),
  subQuestionNumber: z.string().max(100).nullable(),
  questionText: z.string().max(12000),
  questionType: z.enum([
    "MCQ",
    "FILL_BLANK",
    "SHORT_ANSWER",
    "LONG_ANSWER",
    "MATH",
    "PROGRAMMING",
    "UNKNOWN",
  ]),
  maxMarks: z.number().max(100000).nullable(),
  officialAnswer: z.string().max(12000),
  solutionSteps: editLines,
  criteria: z.array(criterionEdit).max(40),
  increment: z.number().max(100000).nullable(),
  correctOption: z.enum(["A", "B", "C", "D"]).nullable(),
  acceptedAnswers: editLines,
  options: editLines,
  optionalGroup: z.string().max(100).nullable(),
  matchingSolutionId: z.uuid().nullable(),
});
export type RubricEdit = z.infer<typeof rubricQuestionSchema>;
export function parsePage(role: Role, text: string) {
  if (new TextEncoder().encode(text).length > 48000)
    throw Error("Invalid output");
  const raw = JSON.parse(text, (_, value) => {
    if (
      typeof value === "string" &&
      (value.includes("\0") || /[\ud800-\udfff]/u.test(value))
    )
      throw Error("Invalid text");
    return value;
  });
  const out =
    role === "paper" ? paperOutput.parse(raw) : solutionOutput.parse(raw);
  if (!out.unreadable && !out.items.length && !out.instructions.length)
    throw Error("Empty page");
  for (const item of out.items) {
    if (!out.unreadable && !item.uncertain && !item.evidence)
      throw Error("Missing evidence");
    if (
      !out.unreadable &&
      !item.uncertain &&
      ("questionText" in item
        ? !item.questionText
        : !item.officialAnswer &&
          !item.criteria.length &&
          !item.solutionSteps.length)
    )
      throw Error("Missing transcription");
  }
  return out;
}
