import { Exam, StudentSubmission } from "@/types/exam";

export function questionReport(q: StudentSubmission["questionResults"][number], exam?: Exam) {
  const source=exam?.questions?.find(item=>item.id===q.questionId);
  const a=q.assessment;
  const label="Q"+(source?.sourceNumber?.filter(Boolean).join(".")||q.questionNumber);
  const official=a?.referenceAnswer||source?.referenceAnswer||source?.correctOption||source?.acceptedBlanks?.join(" / ")||"Unavailable";
  const evaluation=[
    ...q.criteriaResults.map(c=>"["+c.awarded+"/"+c.weight+"] "+c.description),
    q.teacherOverridden?"Teacher override: "+q.awardedMarks+"/"+q.maxMarks:"",
    a?"AI assessment: "+a.awardedMarks+"/"+a.maxMarks+" ("+a.modelId+")":"",
    ...(a?.criteriaResults??[]).map(c=>c.criterionDescription+" "+c.awardedMarks+"/"+c.maxMarks+" ? "+c.explanation+" "+c.studentEvidence),
    ...(a?.mistakes??[]).map(m=>"Mistake: "+m.description+" "+m.correction),
    ...(a?.deductions??[]).map(d=>"-"+d.marksDeducted+" ? "+d.reason+" ? "+d.correction),
    a?.feedback||q.feedback,
    ...(a?.reviewReasons??[])
  ].filter(Boolean).join("\n");
  return {label,official,evaluation};
}

async function loadLogoBase64(): Promise<string | null> {
  try {
    const res = await fetch("/logo-256.png?v=3");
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
  exam: Exam | undefined,
  output?: (bytes: ArrayBuffer) => void
): Promise<void> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  await loadFont(doc);
  const logoDataUrl = await loadLogoBase64();

  // Slate Navy Top Header Band
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 595, 86, "F");

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", 34, 15, 54, 54);
  }

  doc.setTextColor(248, 250, 252);
  doc.setFont("DejaVu", "bold");
  doc.setFontSize(19);
  doc.text("ExamVision AI — Official Graded Marksheet", 100, 38);

  doc.setFont("DejaVu", "normal");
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
  doc.setFont("DejaVu", "bold");
  doc.setFontSize(11);
  doc.text(`Candidate Name: ${submission.studentName}`, 48, 126);
  doc.text(`Roll Number: ${submission.rollNumber}`, 48, 145);
  doc.text(
    `Status: ${
      submission.reviewStatus === "teacher_approved"
        ? "Teacher Approved"
        : submission.needsHumanReview
        ? "Pending Review"
        : "Verified"
    }`,
    48,
    164
  );

  const letter = computeLetterGrade(submission.percentage);
  doc.setFontSize(16);
  doc.setTextColor(0, 74, 198);
  doc.text(
    `Score: ${submission.totalAwarded.toFixed(2)} / ${submission.totalMax.toFixed(2)} (${submission.percentage.toFixed(
      1
    )}%)`,
    340,
    134
  );
  doc.setFontSize(12);
  doc.text(`Grade: ${letter}`, 340, 156);

  // Per-Question Rubric Breakdown Table
  const tableRows = submission.questionResults.map((qr) => {
    const {label,official,evaluation}=questionReport(qr,exam);
    return [
      label,
      "Student: "+(qr.extractedText||"(Blank)")+"\nOfficial: "+official,
      evaluation,
      qr.awardedMarks.toFixed(3).replace(/0$/,"")+" / "+qr.maxMarks.toFixed(3).replace(/0$/,""),
      submission.reviewStatus.replaceAll("_"," "),

    ];
  });

  autoTable(doc, {
    startY: 196,
    margin: { left: 34, right: 34 },
    head: [["Q#", "Answers", "Marking Breakdown", "Marks", "Status"]],
    body: tableRows,
    styles: { font: "DejaVu", fontSize: 8.8, cellPadding: 6, valign: "top", textColor: [25, 27, 35] },
    headStyles: { fillColor: [0, 74, 198], textColor: [255, 255, 255], fontStyle: "bold" },
    alternateRowStyles: { fillColor: [250, 248, 255] },
    columnStyles: {
      0: { cellWidth: 54, fontStyle: "bold" },
      1: { cellWidth: 145 },
      2: { cellWidth: 200.28 },
      3: { cellWidth: 64, halign: "right", fontStyle: "bold" },
      4: { cellWidth: 64, halign: "center" },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 500;
  doc.setFontSize(9);
  doc.setTextColor(115, 118, 134);
  doc.text(
    "ExamVision AI — Official Student Marksheet",
    34,
    Math.min(815, finalY + 28)
  );

  const safeRoll = submission.rollNumber.replace(/[^a-zA-Z0-9_-]/g, "_");
  if (output) return output(doc.output("arraybuffer"));
  doc.save(`ExamVision_Marksheet_${safeRoll}.pdf`);
}

export async function downloadClassSummaryPDF(
  exam: Exam,
  submissions: StudentSubmission[],
  output?: (bytes: ArrayBuffer) => void
): Promise<void> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  await loadFont(doc);
  const logoDataUrl = await loadLogoBase64();

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 595, 84, "F");
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", 34, 15, 52, 52);
  }

  doc.setTextColor(248, 250, 252);
  doc.setFont("DejaVu", "bold");
  doc.setFontSize(18);
  doc.text(`ExamVision AI — Class Result Sheet`, 98, 38);
  doc.setFont("DejaVu", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(180, 197, 255);
  doc.text(`${exam.title}  |  ${exam.subject} (${exam.gradeLevel})`, 98, 57);

  const avgPct =
    submissions.length > 0
      ? submissions.reduce((acc, s) => acc + s.percentage, 0) / submissions.length
      : 0;
  const reviewCount = submissions.filter((s) => s.needsHumanReview && s.reviewStatus !== "teacher_approved").length;

  doc.setTextColor(25, 27, 35);
  doc.setFont("DejaVu", "bold");
  doc.setFontSize(11);
  doc.text(
    `Students Graded: ${submissions.length}    |    Class Average: ${avgPct.toFixed(
      1
    )}%    |    Pending Review: ${reviewCount}`,
    34,
    110
  );

  autoTable(doc, {
    startY: 126,
    margin: { left: 34, right: 34 },
    head: [["Roll No", "Student Name", "Marks", "Percentage", "Grade", "Status"]],
    body: submissions.map((s) => [
      s.rollNumber,
      s.studentName,
      `${s.totalAwarded.toFixed(2)} / ${s.totalMax.toFixed(2)}`,
      `${s.percentage.toFixed(1)}%`,
      computeLetterGrade(s.percentage),
      s.reviewStatus === "teacher_approved"
        ? "Approved"
        : s.needsHumanReview
        ? "Pending Review"
        : "Verified",
    ]),
    styles: { font: "DejaVu", fontSize: 9.2, cellPadding: 6 },
    headStyles: { fillColor: [0, 74, 198], textColor: [255, 255, 255], fontStyle: "bold" },
    alternateRowStyles: { fillColor: [243, 243, 254] },
  });

  const safeTitle = exam.title.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32);
  if (output) return output(doc.output("arraybuffer"));
  doc.save(`ExamVision_Class_Marksheet_${safeTitle}.pdf`);
}

export async function downloadClassResultsExcel(
  exams: Exam[],
  submissions: StudentSubmission[],
  selectedExamId?: string
): Promise<void> {
  const workbook = await classWorkbook(exams, submissions, selectedExamId);
  await workbook.toFile("ExamVision_Class_Result_Sheet.xlsx");
}

export async function classWorkbook(exams: Exam[], submissions: StudentSubmission[], selectedExamId?: string) {
  const { default: write } = await import("write-excel-file/browser");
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
      "Needs Review": s.needsHumanReview ? "YES" : "NO",
      Status: s.reviewStatus === "teacher_approved" ? "Approved" : s.needsHumanReview ? "Pending Review" : "Verified",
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
        "Question #": questionReport(qr,ex).label,
        "Official Answer": questionReport(qr,ex).official,
        "Evaluation": questionReport(qr,ex).evaluation,
        "Teacher Override": qr.teacherOverridden?"YES":"NO",
        "Review Status": s.reviewStatus,
        "Rubric": qr.assessment?.rubricVersion??"",
        Type: qr.questionType,
        "Student Answer": qr.extractedText,
        "Awarded Marks": Number(qr.awardedMarks.toFixed(2)),
        "Max Marks": Number(qr.maxMarks.toFixed(2)),
        "Needs Review": qr.needsHumanReview ? "YES" : "NO",
        "Awarded Marking Points": qr.criteriaResults
          .filter((c) => c.satisfied)
          .map((c) => c.description)
          .join("; "),
        "Missed Marking Points": qr.criteriaResults
          .filter((c) => !c.satisfied)
          .map((c) => c.description)
          .join("; "),
      });
    }
  }

  function sheet(name: string, rows: Record<string, string | number>[]) {
    return { sheet: name, data: [Object.keys(rows[0] || {}), ...rows.map(row => Object.values(row))] };
  }
  return write([sheet("Class_Results", summaryRows), sheet("Per_Question_Rubrics", questionRows)]);
}

async function loadFont(doc: import("jspdf").jsPDF) {
  const res = await fetch("/fonts/DejaVuSans.ttf");
  if (!res.ok) throw new Error("Export font unavailable");
  const bytes = new Uint8Array(await res.arrayBuffer());
  let font = "";
  for (let i = 0; i < bytes.length; i += 8192) font += String.fromCharCode(...bytes.subarray(i, i+8192));
  doc.addFileToVFS("DejaVuSans.ttf", btoa(font));
  for (const style of ["normal", "bold"]) doc.addFont("DejaVuSans.ttf", "DejaVu", style);
}
