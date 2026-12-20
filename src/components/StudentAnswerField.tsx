import type { ExamQuestion } from "@/types/exam";
import type { OcrAnswerSegment } from "@/lib/answerMapping";
import { QUESTION_TYPE_LABELS } from "@/lib/labels";
import { approvedMcqOptions, approvedMcqParts, confirmedStudentOption, selectedMcqParts, studentOption, studentQuestionNumber } from "@/lib/studentQuestion";
import { teacherText } from "@/lib/teacherText";

function Options({ label, options, value, select }: {
  label: string;
  options: { letter: string; text: string }[];
  value: string;
  select: (value: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <ul className="grid gap-1 text-xs text-slate-700">
        {options.map(option => <li key={option.letter} className="ev-preview !text-xs">{option.letter}. {option.text}</li>)}
      </ul>
      <label className="grid gap-1 text-xs font-semibold">
        {label}
        <select aria-label={label} className="ev-form" value={value} onChange={event => select(event.target.value)}>
          <option value="">No option confirmed</option>
          {options.map(option => <option key={option.letter} value={option.letter}>{option.letter}{option.text ? " · " + option.text : ""}</option>)}
          <option value="AMBIGUOUS">Unclear or multiple options</option>
        </select>
      </label>
    </div>
  );
}

export function StudentAnswerField({ question, value, onChange, segments }: {
  question: ExamQuestion;
  value: string;
  onChange: (value: string) => void;
  segments: OcrAnswerSegment[];
}) {
  const number = studentQuestionNumber(question);
  const parts = approvedMcqParts(question);
  const isMcq = question.type === "MCQ" || parts.length > 0;
  const { selected, unknown } = selectedMcqParts(value, parts.map(part => part.label));
  for (const part of parts) {
    const evidence = segments.filter(segment => !segment.crossedOut && !segment.uncertain &&
      !segment.unreadable && segment.subQuestionNumber?.replace(/[()]/g, "").trim().toLowerCase() === part.label);
    if (!selected.has(part.label) && evidence.length === 1) {
      const option = studentOption(evidence[0].selectedOption || evidence[0].text);
      if (option) selected.set(part.label, option);
    }
  }
  // A single OCR subpart can be represented as an unlabelled answer by legacy aggregation.
  // Once its label is confirmed from its segment, avoid appending the same line twice.
  const remaining = unknown.length === 1 && selected.size === 1 && studentOption(unknown[0]) === [...selected.values()][0]
    ? [] : unknown;
  return (
    <section aria-label={"Question " + number + " answer"} className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
        <span>Question {number} · {isMcq ? "MCQ" : QUESTION_TYPE_LABELS[question.type]}</span>
        <span className="tabular-nums text-light-primary">{question.maxMarks} {question.maxMarks === 1 ? "mark" : "marks"}</span>
      </div>
      {parts.length > 0 ? (
        <>
          {parts.map(part => (
            <fieldset key={part.label} className="grid gap-2 rounded-md border border-slate-200 p-3">
              <legend className="px-1 text-xs font-semibold">
                Part ({part.label}){part.maxMarks != null && " · " + part.maxMarks + (part.maxMarks === 1 ? " mark" : " marks")}
              </legend>
              <p className="ev-preview !text-xs">{part.prompt}</p>
              <Options label={"Student option for part (" + part.label + ")"} options={part.options}
                value={selected.get(part.label) ?? ""}
                select={(option) => {
                  if (option) selected.set(part.label, option);
                  else selected.delete(part.label);
                  onChange([...parts.flatMap(item => {
                    const choice = selected.get(item.label);
                    return choice ? ["(" + item.label + ") " + choice] : [];
                  }), ...remaining].join("\n"));
                }} />
            </fieldset>
          ))}
          {remaining.length > 0 && <p className="ev-preview !text-xs text-amber-800">Check unassigned answer text{"\n"}{remaining.join("\n")}</p>}
        </>
      ) : (
        <>
          <p className="ev-preview !text-xs">{teacherText(question.prompt)}</p>
          {isMcq ? <Options label={"Student option for question " + number} options={approvedMcqOptions(question)}
            value={confirmedStudentOption(value, segments)} select={onChange} />
            : <textarea className="ev-form" aria-label={"Student answer for question " + number}
              rows={2} value={value} onChange={event => onChange(event.target.value)}
              placeholder="Read the saved page with OCR or type the student's answer." />}
        </>
      )}
    </section>
  );
}
