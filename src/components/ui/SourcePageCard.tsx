import type { SourcePage } from "@/lib/draftContracts";
import { sourceRoleLabel, sourceStatusLabel, teacherText } from "@/lib/teacherText";
import { StatusBadge } from "./Primitives";

export function SourcePageCard({
  page, technical, retry, busy,
}: {
  page: SourcePage;
  technical?: boolean;
  retry?: () => void;
  busy?: boolean;
}) {
  const fileName = page.fileName || sourceRoleLabel[page.role];
  const snippets = (page.extracted?.items ?? []).map((item) => ({
    number: teacherText(item.questionNumber),
    subpart: teacherText(item.subQuestionNumber),
    text: teacherText("questionText" in item ? item.questionText : item.officialAnswer),
  })).filter((item) => item.text.trim());
  const notes = (page.extracted?.instructions ?? []).map(teacherText).filter((text) => text.trim());
  const warnings = (page.extracted?.warnings ?? []).map(teacherText).filter((text) => text.trim());
  return (
    <article className="grid min-w-0 gap-3 rounded-md border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{fileName}</p>
          <p className="text-sm text-slate-600">{sourceRoleLabel[page.role]} · Page {page.filePage}</p>
        </div>
        <StatusBadge tone={page.state === "done" ? "emerald" : page.state === "failed" ? "rose" : "blue"}>
          {sourceStatusLabel[page.state]}
        </StatusBadge>
      </div>
      {page.extracted?.unreadable && <p className="text-sm text-amber-800">Some content could not be read. Check the original page.</p>}
      {warnings.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-amber-800">
          {warnings.map((warning, index) => <li key={index}>{warning}</li>)}
        </ul>
      )}
      {page.extracted && (
        <details>
          <summary className="font-semibold">Extracted text preview</summary>
          <div className="grid gap-3 rounded-md bg-slate-50 p-3 mt-2">
            {snippets.map((item, index) => (
              <div key={index}>
                {item.number && <p className="text-xs font-semibold text-slate-600">Question {item.number}{item.subpart ? " (" + item.subpart + ")" : ""}</p>}
                <p className="ev-preview" dir="auto">{item.text}</p>
              </div>
            ))}
            {notes.map((note, index) => <p className="ev-preview" dir="auto" key={index}>{note}</p>)}
            {!snippets.length && !notes.length && <p className="text-sm text-slate-600">No readable preview. Check the original page.</p>}
            {page.extracted.items.some((item) => item.uncertain) && (
              <p className="text-sm font-medium text-amber-800">Low confidence in some entries</p>
            )}
          </div>
        </details>
      )}
      {page.typed && !page.extracted && <p className="ev-preview" dir="auto">{teacherText(page.typed)}</p>}
      <div className="flex flex-wrap items-center gap-3">
        {page.fileId && (
          <a className="ev-secondary" href={"/api/files/" + page.fileId + (page.mime === "application/pdf" ? "#page=" + page.filePage : "")} target="_blank" rel="noreferrer">
            Open original page
          </a>
        )}
        {page.state === "failed" && (
          retry && page.attempts < 3
            ? <button type="button" className="ev-primary" disabled={busy} onClick={retry}>Retry page</button>
            : <span className="text-sm text-rose-800">{page.attempts >= 3 ? "Retry limit reached. Review the original and enter the content manually." : "Return to extraction to retry this page."}</span>
        )}
      </div>
      {technical && page.extracted && (
        <details>
          <summary className="text-xs text-slate-600">Technical details</summary>
          <pre className="mt-2 max-h-52 overflow-auto rounded-md bg-slate-100 p-3 text-xs" tabIndex={0}>{JSON.stringify(page.extracted, null, 2)}</pre>
        </details>
      )}
    </article>
  );
}
