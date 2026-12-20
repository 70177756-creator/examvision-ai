import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildExamPrepPipeline,
  buildGradingRunPipeline,
  buildReviewPipeline,
  buildScannerPipeline,
} from "../src/lib/pipelineState.ts";

test("Exam preparation pipeline maps pending, processing, failure+retry, waiting_teacher, and approved states", () => {
  const empty = buildExamPrepPipeline({});
  assert.equal(empty.length, 6);
  assert.equal(empty[0].status, "waiting_teacher");
  assert.equal(empty[1].status, "pending");

  const extracting = buildExamPrepPipeline({
    step: 4,
    operation: "extract",
    message: "Reading solution page 1",
    draft: {
      examDraftId: "d1",
      revision: 2,
      title: "Physics Midterm",
      updatedAt: "2026-12-19T12:00:00Z",
      complete: false,
      pages: [
        { id: "p1", role: "paper", page: 1, state: "done" },
        { id: "p2", role: "solution", page: 1, state: "running" },
      ],
    },
  });
  assert.equal(extracting[0].status, "completed");
  assert.equal(extracting[1].status, "processing");
  assert.deepEqual(extracting[1].progress, { current: 1, total: 2, unit: "pages" });

  const failedExtract = buildExamPrepPipeline({
    step: 4,
    error: "OCR timeout",
    draft: {
      examDraftId: "d1",
      revision: 3,
      title: "Physics Midterm",
      updatedAt: "2026-12-19T12:01:00Z",
      complete: false,
      pages: [
        { id: "p1", role: "paper", page: 1, state: "done" },
        { id: "p2", role: "solution", page: 1, state: "failed", attempts: 1 },
      ],
    },
  });
  assert.equal(failedExtract[0].status, "completed");
  assert.equal(failedExtract[1].status, "failed");
  assert.equal(failedExtract[1].action?.kind, "retry_extract");

  const waitingRubric = buildExamPrepPipeline({
    step: 4,
    draft: {
      examDraftId: "d1",
      revision: 4,
      title: "Physics Midterm",
      updatedAt: "2026-12-19T12:02:00Z",
      complete: true,
      lifecycle: "draft",
      pages: [{ id: "p1", role: "paper", page: 1, state: "done" }],
    },
  });
  assert.equal(waitingRubric[2].status, "waiting_teacher");
  assert.equal(waitingRubric[2].action?.label, "Review rubric");
});

test("Scanner pipeline requires page confirmation and resolved OCR mappings and reports upload failures", () => {
  const dup = buildScannerPipeline({
    exam: {
      id: "e1",
      title: "Math",
      subject: "Math",
      gradeLevel: "11",
      term: "Fall",
      createdAt: "2026-12-19T12:00:00Z",
      totalMarks: 10,
      questions: [],
      approval: { version: 1, digest: "abc", draftId: "d1" },
    },
    scannedPages: [
      {
        id: "sp1",
        pageNumber: 1,
        capturedAt: "2026-12-19T12:05:00Z",
        source: "camera-auto",
        previewDataUrl: "/api/files/1",
        sharpnessScore: 80,
        confidence: 0.7,
        passedQualityGate: true,
        needsHumanReview: true,
        issues: [],
        ocrStatus: "complete",
        duplicateWarning: "near",
      },
    ],
    pagesConfirmed: false,
    ocrBusy: false,
    unresolved: 1,
    gradingBusy: false,
  });
  assert.equal(dup[0].status, "waiting_teacher");
  assert.equal(dup[0].statusText, "Confirm page order");
  assert.equal(dup[1].status, "waiting_teacher");
  assert.equal(dup[1].action?.kind, "review_ocr");
  assert.equal(dup[2].status, "completed");

  const uploadFail = buildScannerPipeline({
    scannedPages: [],
    pagesConfirmed: false,
    ocrBusy: false,
    uploadError: "Upload timed out",
    gradingBusy: false,
  });
  assert.equal(uploadFail[0].status, "failed");
  assert.equal(uploadFail[0].statusText, "Upload timed out");
});

test("Grading run & review pipelines preserve partial progress on timeout and block Final Results until teacher approval", () => {
  const timeoutRun = buildGradingRunPipeline({
    busy: false,
    error: "Grading paused. Check the paper and resume saved work.",
    progress: {
      runId: "r1",
      revision: 2,
      studentName: "Amina",
      isComplete: false,
      scannedPages: [],
      items: [
        { question: { id: "q1", number: 1 }, answer: { text: "x=2" }, state: "done", result: { awardedMarks: 5 } },
        { question: { id: "q2", number: 2 }, answer: { text: "x=4" }, state: "pending" },
      ],
    },
  });
  assert.equal(timeoutRun[3].status, "failed");
  assert.deepEqual(timeoutRun[3].progress, { current: 1, total: 2, unit: "questions" });
  assert.equal(timeoutRun[3].action?.kind, "resume_grading");

  const pendingReview = buildReviewPipeline({
    submission: {
      id: "s1",
      examId: "e1",
      studentName: "Amina",
      rollNumber: "R-101",
      submittedAt: "2026-12-19T12:10:00Z",
      totalAwarded: 8,
      totalMax: 10,
      percentage: 80,
      overallConfidence: 0.85,
      needsHumanReview: true,
      reviewStatus: "needs_review",
      scannedPages: [],
      questionResults: [{ questionId: "q1", needsHumanReview: true }],
    },
  });
  assert.equal(pendingReview[4].status, "waiting_teacher");
  assert.equal(pendingReview[5].status, "pending");

  const approvedReview = buildReviewPipeline({
    submission: {
      id: "s1",
      examId: "e1",
      studentName: "Amina",
      rollNumber: "R-101",
      submittedAt: "2026-12-19T12:12:00Z",
      totalAwarded: 8,
      totalMax: 10,
      percentage: 80,
      overallConfidence: 0.92,
      needsHumanReview: false,
      reviewStatus: "teacher_approved",
      scannedPages: [],
      questionResults: [{ questionId: "q1", needsHumanReview: false }],
    },
  });
  assert.equal(approvedReview[4].status, "completed");
  assert.equal(approvedReview[5].status, "completed");
});

test("GradingPipeline supports mobile vertical timeline, desktop horizontal flow, accessibility, and prefers-reduced-motion", () => {
  const component = readFileSync("src/components/GradingPipeline.tsx", "utf8");
  const css = readFileSync("src/app/globals.css", "utf8");
  assert.ok(component.includes('<ol className="ev-stages">'));
  assert.ok(component.includes("aria-current"));
  assert.ok(component.includes('aria-live="polite"'));
  assert.ok(component.includes("data-status={stage.status}"));
  assert.ok(css.includes("prefers-reduced-motion: reduce"));
  assert.ok(css.includes("@container"));
  assert.ok(css.includes('[data-status="processing"]::before'));
  assert.ok(css.includes("stage-flow"));
  assert.ok(css.includes(".ev-pipeline-active"));
});
