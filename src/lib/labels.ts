import { QuestionType, ScannedPageRecord } from "@/types/exam";

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  MCQ: "Multiple Choice",
  FILL_BLANK: "Fill in the Blank",
  SHORT_ANSWER: "Short Answer",
  LONG_ANSWER: "Long Answer",
  PROGRAMMING: "Programming",
  MATH: "Math / Numerical",
};

/** Turns technical page-quality codes into plain language for teachers. */
export function describePageIssues(pages: ScannedPageRecord[]): string | null {
  const issues = pages.flatMap((p) => p.issues || []);
  if (issues.length === 0) return null;
  const blurry = issues.some((i) => /sharp|blur/i.test(i));
  const dark = issues.some((i) => /dark|bright|exposure|contrast/i.test(i));
  const edges = issues.some((i) => /edge|contour|boundary|corner|page/i.test(i));
  const parts: string[] = [];
  if (blurry) parts.push("looked blurry");
  if (dark) parts.push("had poor lighting");
  if (edges) parts.push("had page edges cut off");
  const what = parts.length > 0 ? parts.join(", ") : "were hard to read";
  return `Some scanned pages ${what}. Please double-check the student's answers below.`;
}
