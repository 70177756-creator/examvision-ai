import { Exam, StudentSubmission } from "@/types/exam";

async function loadLogoBase64(): Promise<string | null> {
  try {
    const res = await fetch("/logo-256.png");
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export function computeLetterGrade(pct: number): string {
  if (pct >= 90) return "A+";
  if (pct >= 80) return "A";
  if (pct >= 70) return "B";
  if (pct >= 60) return "C";
  if (pct >= 50) return "D";
  return "F";
}

export async function downloadStudentMarksheetPDF(
  submission: StudentSubmission,
  exam: Exam | undefined
): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const logoDataUrl = await loadLogoBase64();

  // Slate Navy Top Header Band
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 595, 86, "F");

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", 34, 15, 54, 54);
  }

  doc.setTextColor(248, 250, 252);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(19);
  doc.text("ExamVision AI — Official Graded Marksheet", 100, 38);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(180, 197, 255);
  doc.text(
    `${exam?.title ?? "STEM Assessment"}  |  ${exam?.subject ?? "STEM"} · ${exam?.gradeLevel ?? ""}`,
    100,
    57
  );
  doc.text(`Generated: ${new Date().toLocaleString()}`, 100, 72);

  // Student Summary Box
  doc.setFillColor(243, 243, 254);
  doc.setDrawColor(195, 198, 215);
  doc.roundedRect(34, 104, 527, 74, 6, 6, "FD");

  doc.setTextColor(25, 27, 35);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(`Candidate Name: ${submission.studentName}`, 48, 126);
  doc.text(`Roll Number: ${submission.rollNumber}`, 48, 145);
  doc.text(
    `Verification Status: ${
      submission.reviewStatus === "teacher_approved"
        ? "Teacher Approved"
        : submission.needsHumanReview
        ? "Flagged (<80% Confidence)"
        : "AI Verified (>=80% Confidence)"
    }`,
    48,
    164
  );

  const letter = computeLetterGrade(submission.percentage);
  doc.setFontSize(16);
  doc.setTextColor(0, 74, 198);
  doc.text(
    `Score: ${submission.totalAwarded.toFixed(1)} / ${submission.totalMax.toFixed(1)} (${submission.percentage.toFixed(
      1
    )}%)`,
    340,
    134
  );
  doc.setFontSize(12);
  doc.text(
    `Grade: ${letter}   |   AI Confidence: ${(submission.overallConfidence * 100).toFixed(0)}%`,
    340,
    156
  );

  // Per-Question Rubric Breakdown Table
  const tableRows = submission.questionResults.map((qr) => {
    const satisfied = qr.criteriaResults
      .filter((c) => c.satisfied)
      .map((c) => `[+${c.awarded}/${c.weight}] ${c.description}`)
      .join("\n");
    const missing = qr.criteriaResults
      .filter((c) => !c.satisfied)
      .map((c) => `[0/${c.weight}] ${c.description}`)
      .join("\n");
    const rubricSummary = [
      satisfied ? `Satisfied:\n${satisfied}` : "",
      missing ? `Missing:\n${missing}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    return [
      `Q${qr.questionNumber}\n(${qr.questionType})`,
      qr.extractedText || "(Blank)",
      rubricSummary || qr.feedback,
      `${qr.awardedMarks.toFixed(1)} / ${qr.maxMarks.toFixed(1)}`,
      `${(qr.confidence * 100).toFixed(0)}%${qr.needsHumanReview ? "\n(Review)" : ""}`,
    ];
  });

  autoTable(doc, {
    startY: 196,
    margin: { left: 34, right: 34 },
    head: [["Q#", "Extracted Student Answer", "Rubric Criteria Breakdown", "Marks", "Confidence"]],
    body: tableRows,
    styles: { fontSize: 8.8, cellPadding: 6, valign: "top", textColor: [25, 27, 35] },
    headStyles: { fillColor: [0, 74, 198], textColor: [255, 255, 255], fontStyle: "bold" },
    alternateRowStyles: { fillColor: [250, 248, 255] },
    columnStyles: {
      0: { cellWidth: 54, fontStyle: "bold" },
      1: { cellWidth: 145 },
      2: { cellWidth: 200 },
      3: { cellWidth: 64, halign: "right", fontStyle: "bold" },
      4: { cellWidth: 64, halign: "center" },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 500;
  doc.setFontSize(9);
  doc.setTextColor(115, 118, 134);
  doc.text(
    "ExamVision AI Automated Grading Platform — Deterministic Rubric & Symbolic Math Verification",
    34,
    Math.min(815, finalY + 28)
  );

  const safeRoll = submission.rollNumber.replace(/[^a-zA-Z0-9_-]/g, "_");
  doc.save(`ExamVision_Marksheet_${safeRoll}.pdf`);
}

export async function downloadClassSummaryPDF(
  exam: Exam,
  submissions: StudentSubmission[]
): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const logoDataUrl = await loadLogoBase64();

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 595, 84, "F");
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", 34, 15, 52, 52);
  }

  doc.setTextColor(248, 250, 252);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(`ExamVision AI — Class Result Gazette`, 98, 38);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(180, 197, 255);
  doc.text(`${exam.title}  |  ${exam.subject} (${exam.gradeLevel})`, 98, 57);

  const avgPct =
    submissions.length > 0
      ? submissions.reduce((acc, s) => acc + s.percentage, 0) / submissions.length
      : 0;
  const reviewCount = submissions.filter((s) => s.needsHumanReview && s.reviewStatus !== "teacher_approved").length;

  doc.setTextColor(25, 27, 35);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(
    `Students Graded: ${submissions.length}    |    Class Average: ${avgPct.toFixed(
      1
    )}%    |    Pending Human Review: ${reviewCount}`,
    34,
    110
  );

  autoTable(doc, {
    startY: 126,
    margin: { left: 34, right: 34 },
    head: [["Roll No", "Student Name", "Marks", "Percentage", "Grade", "AI Confidence", "Status"]],
    body: submissions.map((s) => [
      s.rollNumber,
      s.studentName,
      `${s.totalAwarded.toFixed(1)} / ${s.totalMax.toFixed(1)}`,
      `${s.percentage.toFixed(1)}%`,
      computeLetterGrade(s.percentage),
      `${(s.overallConfidence * 100).toFixed(0)}%`,
      s.reviewStatus === "teacher_approved"
        ? "Approved"
        : s.needsHumanReview
        ? "Needs Review"
        : "AI Verified",
    ]),
    styles: { fontSize: 9.2, cellPadding: 6 },
    headStyles: { fillColor: [0, 74, 198], textColor: [255, 255, 255], fontStyle: "bold" },
    alternateRowStyles: { fillColor: [243, 243, 254] },
  });

  const safeTitle = exam.title.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32);
  doc.save(`ExamVision_Class_Marksheet_${safeTitle}.pdf`);
}

export async function downloadClassResultsExcel(
  exams: Exam[],
  submissions: StudentSubmission[],
  selectedExamId?: string
): Promise<void> {
  const XLSX = await import("xlsx");
  const filteredSubs =
    selectedExamId && selectedExamId !== "all"
      ? submissions.filter((s) => s.examId === selectedExamId)
      : submissions;

  const examMap = new Map(exams.map((e) => [e.id, e]));

  const summaryRows = filteredSubs.map((s) => {
    const ex = examMap.get(s.examId);
    return {
      "Roll Number": s.rollNumber,
      "Student Name": s.studentName,
      Exam: ex?.title ?? s.examId,
      Subject: ex?.subject ?? "STEM",
      "Awarded Marks": Number(s.totalAwarded.toFixed(2)),
      "Total Marks": Number(s.totalMax.toFixed(2)),
      "Percentage (%)": Number(s.percentage.toFixed(2)),
      "Letter Grade": computeLetterGrade(s.percentage),
      "AI Confidence (%)": Number((s.overallConfidence * 100).toFixed(1)),
      "Needs Human Review": s.needsHumanReview ? "YES" : "NO",
      "Review Status": s.reviewStatus,
      "Submitted At": s.submittedAt,
    };
  });

  const questionRows: Record<string, string | number>[] = [];
  for (const s of filteredSubs) {
    const ex = examMap.get(s.examId);
    for (const qr of s.questionResults) {
      questionRows.push({
        "Roll Number": s.rollNumber,
        "Student Name": s.studentName,
        Exam: ex?.title ?? s.examId,
        "Question #": `Q${qr.questionNumber}`,
        Type: qr.questionType,
        "Extracted OCR / Answer": qr.extractedText,
        "Awarded Marks": Number(qr.awardedMarks.toFixed(2)),
        "Max Marks": Number(qr.maxMarks.toFixed(2)),
        "Confidence (%)": Number((qr.confidence * 100).toFixed(1)),
        "Flagged (<80%)": qr.needsHumanReview ? "YES" : "NO",
        "Satisfied Rubric Criteria": qr.criteriaResults
          .filter((c) => c.satisfied)
          .map((c) => c.description)
          .join("; "),
        "Missing Rubric Criteria": qr.criteriaResults
          .filter((c) => !c.satisfied)
          .map((c) => c.description)
          .join("; "),
      });
    }
  }

  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  const wsQuestions = XLSX.utils.json_to_sheet(questionRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, "Class_Results");
  XLSX.utils.book_append_sheet(wb, wsQuestions, "Per_Question_Rubrics");

  XLSX.writeFile(wb, "ExamVision_Class_Result_Sheet.xlsx");
}
