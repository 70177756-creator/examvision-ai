"use client";

import React, { useState } from "react";
import {
  Check,
  Plus,
  Save,
  ScanLine,
  Trash2,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { Exam, ExamQuestion, QuestionType, RubricCriterion } from "@/types/exam";

const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  MCQ: "MCQ (OMR Bubble)",
  FILL_BLANK: "Fill-in-the-Blank",
  SHORT_ANSWER: "Short Answer (Rubric)",
  MATH: "Math / Symbolic (SymPy)",
};

export function ExamManagerView() {
  const {
    exams,
    saveExam,
    setActiveSection,
    setSelectedScannerExamId,
  } = useExamVision();

  const [selectedId, setSelectedId] = useState<string>(exams[0]?.id || "new");
  const existingExam = exams.find((e) => e.id === selectedId);

  const [title, setTitle] = useState<string>(
    existingExam?.title || "FBISE Physics Part-II Pre-Board Exam"
  );
  const [subject, setSubject] = useState<string>(existingExam?.subject || "Physics");
  const [gradeLevel, setGradeLevel] = useState<string>(
    existingExam?.gradeLevel || "Grade 12 (FSc Part-II)"
  );
  const [questions, setQuestions] = useState<ExamQuestion[]>(
    existingExam?.questions || []
  );

  const loadExamIntoEditor = (id: string) => {
    setSelectedId(id);
    if (id === "new") {
      setTitle("");
      setSubject("Physics");
      setGradeLevel("Grade 11 (FSc Part-I)");
      setQuestions([
        {
          id: `q-${Date.now()}`,
          number: 1,
          type: "SHORT_ANSWER",
          prompt: "",
          maxMarks: 5,
          referenceAnswer: "",
          rubricCriteria: [
            {
              id: `crit-${Date.now()}`,
              description: "Defines core concept accurately",
              keywords: ["concept"],
              weight: 3,
            },
            {
              id: `crit-${Date.now() + 1}`,
              description: "Includes formula or physical unit",
              keywords: ["formula"],
              weight: 2,
            },
          ],
        },
      ]);
      return;
    }
    const found = exams.find((e) => e.id === id);
    if (found) {
      setTitle(found.title);
      setSubject(found.subject);
      setGradeLevel(found.gradeLevel);
      setQuestions(JSON.parse(JSON.stringify(found.questions)));
    }
  };

  const addQuestion = (type: QuestionType) => {
    const nextNum = questions.length + 1;
    const baseId = `q-${Date.now()}`;
    const defaultMax = type === "MCQ" || type === "FILL_BLANK" ? 2 : 5;
    const newQ: ExamQuestion = {
      id: baseId,
      number: nextNum,
      type,
      prompt: "",
      maxMarks: defaultMax,
      mcqOptions:
        type === "MCQ" ? { A: "Option A", B: "Option B", C: "Option C", D: "Option D" } : undefined,
      correctOption: type === "MCQ" ? "B" : undefined,
      acceptedBlanks: type === "FILL_BLANK" ? [""] : undefined,
      referenceAnswer: type === "MCQ" ? "B" : "",
      rubricCriteria: [
        {
          id: `${baseId}-c1`,
          description:
            type === "MCQ"
              ? "Selects correct MCQ bubble"
              : type === "FILL_BLANK"
              ? "Matches required blank term"
              : type === "MATH"
              ? "Algebraically equivalent final symbolic expression"
              : "Satisfies primary conceptual rubric point",
          keywords: [],
          weight: defaultMax,
        },
      ],
    };
    setQuestions((prev) => [...prev, newQ]);
  };

  const updateQuestion = (qId: string, patch: Partial<ExamQuestion>) => {
    setQuestions((prev) =>
      prev.map((q) => (q.id === qId ? { ...q, ...patch } : q))
    );
  };

  const removeQuestion = (qId: string) => {
    setQuestions((prev) =>
      prev
        .filter((q) => q.id !== qId)
        .map((q, idx) => ({ ...q, number: idx + 1 }))
    );
  };

  const addCriterion = (qId: string) => {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== qId) return q;
        const nextCrit: RubricCriterion = {
          id: `crit-${Date.now()}`,
          description: "",
          keywords: [],
          weight: 1.0,
        };
        const updatedCriteria = [...q.rubricCriteria, nextCrit];
        const newMax = Number(
          updatedCriteria.reduce((acc, c) => acc + Number(c.weight || 0), 0).toFixed(2)
        );
        return { ...q, rubricCriteria: updatedCriteria, maxMarks: newMax };
      })
    );
  };

  const updateCriterion = (
    qId: string,
    critId: string,
    patch: Partial<RubricCriterion>
  ) => {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== qId) return q;
        const updatedCriteria = q.rubricCriteria.map((c) =>
          c.id === critId ? { ...c, ...patch } : c
        );
        const newMax = Number(
          updatedCriteria.reduce((acc, c) => acc + Number(c.weight || 0), 0).toFixed(2)
        );
        return { ...q, rubricCriteria: updatedCriteria, maxMarks: newMax };
      })
    );
  };

  const removeCriterion = (qId: string, critId: string) => {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id !== qId || q.rubricCriteria.length <= 1) return q;
        const updatedCriteria = q.rubricCriteria.filter((c) => c.id !== critId);
        const newMax = Number(
          updatedCriteria.reduce((acc, c) => acc + Number(c.weight || 0), 0).toFixed(2)
        );
        return { ...q, rubricCriteria: updatedCriteria, maxMarks: newMax };
      })
    );
  };

  const totalExamMarks = questions.reduce((acc, q) => acc + Number(q.maxMarks || 0), 0);

  const handleSaveExam = async () => {
    const id = selectedId === "new" ? `exam-${Date.now()}` : selectedId;
    const examObj: Exam = {
      id,
      title: title.trim() || "Untitled STEM Exam",
      subject: subject.trim() || "STEM",
      gradeLevel: gradeLevel.trim() || "Grade 11",
      term: "Fall Term",
      createdAt: existingExam?.createdAt || new Date().toISOString(),
      totalMarks: Number(totalExamMarks.toFixed(2)),
      questions,
    };
    await saveExam(examObj);
    setSelectedId(id);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Top Exam Switcher & New Exam Button */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {exams.map((ex) => (
            <button
              key={ex.id}
              type="button"
              onClick={() => loadExamIntoEditor(ex.id)}
              className={`px-3.5 py-2 rounded text-xs sm:text-sm font-semibold border transition-colors ${
                selectedId === ex.id
                  ? "bg-light-primary text-white border-light-primary"
                  : "bg-light-surface-container-low text-light-on-surface border-light-outline-variant hover:bg-light-surface-container"
              }`}
            >
              {ex.title}
            </button>
          ))}
          <button
            type="button"
            onClick={() => loadExamIntoEditor("new")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs sm:text-sm font-semibold border transition-colors ${
              selectedId === "new"
                ? "bg-light-emerald text-white border-light-emerald"
                : "bg-white text-light-primary border-dashed border-light-primary hover:bg-light-surface-container-low"
            }`}
          >
            <Plus className="w-4 h-4" />
            <span>New Exam Blueprint</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSaveExam}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-sm font-semibold shadow-sm"
          >
            <Save className="w-4 h-4" />
            <span>Save Exam &amp; Rubrics</span>
          </button>
          {selectedId !== "new" && (
            <button
              type="button"
              onClick={() => {
                setSelectedScannerExamId(selectedId);
                setActiveSection("live-scanner");
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low text-sm font-semibold"
            >
              <ScanLine className="w-4 h-4 text-light-primary" />
              <span>Scan for This Exam</span>
            </button>
          )}
        </div>
      </section>

      {/* Exam Metadata Card */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="md:col-span-2 flex flex-col gap-1">
          <label className="text-xs font-semibold text-light-on-surface-variant">
            Exam Title
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. FBISE Physics Part-I Midterm"
            className="px-3 py-2 rounded border border-light-outline-variant text-sm focus:outline-none focus:border-light-primary"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-light-on-surface-variant">
            Subject
          </label>
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Physics / Chemistry / Math"
            className="px-3 py-2 rounded border border-light-outline-variant text-sm focus:outline-none focus:border-light-primary"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-light-on-surface-variant">
            Grade / Board &amp; Total Marks
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={gradeLevel}
              onChange={(e) => setGradeLevel(e.target.value)}
              className="w-full px-3 py-2 rounded border border-light-outline-variant text-sm focus:outline-none focus:border-light-primary"
            />
            <span className="shrink-0 px-2.5 py-2 rounded bg-light-secondary-container text-light-primary font-mono text-xs font-bold">
              {totalExamMarks.toFixed(1)} pts
            </span>
          </div>
        </div>
      </section>

      {/* Questions & Granular Rubric Builder */}
      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-light-on-surface">
            Questions &amp; Granular Rubric Weights ({questions.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {(["MCQ", "FILL_BLANK", "SHORT_ANSWER", "MATH"] as QuestionType[]).map(
              (qType) => (
                <button
                  key={qType}
                  type="button"
                  onClick={() => addQuestion(qType)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-white border border-light-outline-variant hover:border-light-primary text-xs font-semibold text-light-on-surface"
                >
                  <Plus className="w-3.5 h-3.5 text-light-primary" />
                  <span>+ {QUESTION_TYPE_LABELS[qType]}</span>
                </button>
              )
            )}
          </div>
        </div>

        {questions.map((q) => (
          <article
            key={q.id}
            className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant pb-3">
              <div className="flex items-center gap-2.5">
                <span className="px-2.5 py-1 rounded bg-sidebar text-white font-mono text-xs font-bold">
                  Q{q.number}
                </span>
                <select
                  value={q.type}
                  onChange={(e) =>
                    updateQuestion(q.id, { type: e.target.value as QuestionType })
                  }
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-xs font-semibold bg-light-surface-container-low"
                >
                  {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((t) => (
                    <option key={t} value={t}>
                      {QUESTION_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
                <span className="text-xs font-semibold text-light-primary bg-light-secondary-container px-2.5 py-1 rounded">
                  Weight Sum: {q.maxMarks.toFixed(1)} marks
                </span>
              </div>

              <button
                type="button"
                onClick={() => removeQuestion(q.id)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-light-error hover:underline"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove</span>
              </button>
            </div>

            {/* Question Prompt */}
            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold text-light-on-surface-variant">
                Question Prompt
              </label>
              <textarea
                rows={2}
                value={q.prompt}
                onChange={(e) => updateQuestion(q.id, { prompt: e.target.value })}
                placeholder="Enter exam question statement..."
                className="px-3 py-2 rounded border border-light-outline-variant text-sm focus:outline-none focus:border-light-primary"
              />
            </div>

            {/* Type-specific Reference Answer Controls */}
            {q.type === "MCQ" && (
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 bg-light-surface-container-low p-3.5 rounded">
                {(["A", "B", "C", "D"] as const).map((opt) => (
                  <div key={opt} className="flex flex-col gap-1">
                    <label className="text-[11px] font-bold text-light-on-surface-variant">
                      Option {opt}
                    </label>
                    <input
                      type="text"
                      value={q.mcqOptions?.[opt] ?? ""}
                      onChange={(e) =>
                        updateQuestion(q.id, {
                          mcqOptions: {
                            A: q.mcqOptions?.A ?? "",
                            B: q.mcqOptions?.B ?? "",
                            C: q.mcqOptions?.C ?? "",
                            D: q.mcqOptions?.D ?? "",
                            [opt]: e.target.value,
                          },
                        })
                      }
                      className="px-2.5 py-1.5 rounded border border-light-outline-variant text-xs bg-white"
                    />
                  </div>
                ))}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold text-light-emerald">
                    Correct Key
                  </label>
                  <select
                    value={q.correctOption || "B"}
                    onChange={(e) =>
                      updateQuestion(q.id, {
                        correctOption: e.target.value as "A" | "B" | "C" | "D",
                        referenceAnswer: e.target.value,
                      })
                    }
                    className="px-2.5 py-1.5 rounded border border-emerald-600 text-xs font-bold bg-white"
                  >
                    <option value="A">Option A</option>
                    <option value="B">Option B</option>
                    <option value="C">Option C</option>
                    <option value="D">Option D</option>
                  </select>
                </div>
              </div>
            )}

            {q.type === "FILL_BLANK" && (
              <div className="flex flex-col gap-1 bg-light-surface-container-low p-3.5 rounded">
                <label className="text-xs font-semibold text-light-on-surface-variant">
                  Accepted Blank Answers (comma-separated synonyms/units)
                </label>
                <input
                  type="text"
                  value={(q.acceptedBlanks || [q.referenceAnswer]).join(", ")}
                  onChange={(e) => {
                    const list = e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean);
                    updateQuestion(q.id, {
                      acceptedBlanks: list,
                      referenceAnswer: list[0] || "",
                    });
                  }}
                  placeholder="e.g. displacement, total displacement"
                  className="px-3 py-1.5 rounded border border-light-outline-variant text-sm bg-white"
                />
              </div>
            )}

            {(q.type === "SHORT_ANSWER" || q.type === "MATH") && (
              <div className="flex flex-col gap-1 bg-light-surface-container-low p-3.5 rounded">
                <label className="text-xs font-semibold text-light-on-surface-variant">
                  {q.type === "MATH"
                    ? "Reference Symbolic Expression / Equation (Verified by SymPy)"
                    : "Reference Instructor Model Answer (Encoded by Sentence-Transformers)"}
                </label>
                <input
                  type="text"
                  value={q.referenceAnswer}
                  onChange={(e) =>
                    updateQuestion(q.id, { referenceAnswer: e.target.value })
                  }
                  placeholder={
                    q.type === "MATH"
                      ? "e.g. 3*x^2 + 2  or  (v - u)/t"
                      : "Enter ideal reference response..."
                  }
                  className={`px-3 py-2 rounded border border-light-outline-variant text-sm bg-white ${
                    q.type === "MATH" ? "font-mono" : ""
                  }`}
                />
              </div>
            )}

            {/* Granular Rubric Criteria Editor with Exact Mark Weights */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant">
                  Granular Rubric Criteria &amp; Exact Mark Weights
                </span>
                <button
                  type="button"
                  onClick={() => addCriterion(q.id)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-light-primary hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Rubric Criterion</span>
                </button>
              </div>

              <div className="flex flex-col gap-2">
                {q.rubricCriteria.map((crit, cIdx) => (
                  <div
                    key={crit.id}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-light-surface p-2.5 rounded border border-light-outline-variant"
                  >
                    <div className="sm:col-span-6 flex items-center gap-2">
                      <Check className="w-4 h-4 text-light-emerald shrink-0" />
                      <input
                        type="text"
                        value={crit.description}
                        onChange={(e) =>
                          updateCriterion(q.id, crit.id, {
                            description: e.target.value,
                          })
                        }
                        placeholder={`Criterion #${cIdx + 1} description`}
                        className="w-full px-2.5 py-1.5 rounded border border-light-outline-variant text-xs bg-white"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <input
                        type="text"
                        value={crit.keywords.join(", ")}
                        onChange={(e) =>
                          updateCriterion(q.id, crit.id, {
                            keywords: e.target.value
                              .split(",")
                              .map((k) => k.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="Keywords (comma-separated)"
                        className="w-full px-2.5 py-1.5 rounded border border-light-outline-variant text-xs bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2 flex items-center justify-end gap-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        value={crit.weight}
                        onChange={(e) =>
                          updateCriterion(q.id, crit.id, {
                            weight: Math.max(0.25, Number(e.target.value) || 0.5),
                          })
                        }
                        aria-label="Criterion weight"
                        className="w-16 px-2 py-1.5 rounded border border-light-outline-variant text-xs font-mono font-bold text-right bg-white"
                      />
                      <span className="text-[11px] font-semibold text-light-on-surface-variant">
                        pts
                      </span>
                      {q.rubricCriteria.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeCriterion(q.id, crit.id)}
                          aria-label="Delete criterion"
                          className="p-1 text-light-error hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
