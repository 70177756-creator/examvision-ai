"use client";

import { ocrProblems, retryHint, retrySeconds, type OcrFailure } from "@/lib/ocrRecovery";
import { requestStudentOcr, StudentOcrError } from "@/lib/studentOcrRequest";
import { confirmedStudentOption } from "@/lib/studentQuestion";
import { StudentAnswerField } from "./StudentAnswerField";
import { Modal } from "@/components/ui/Primitives";

import { GradingPanel, useGrading } from "./GradingProgress";
import { GradingPipeline } from "./GradingPipeline";
import { BatchStudentGrader } from "./BatchStudentGrader";
import { buildScannerPipeline } from "@/lib/pipelineState";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  CheckCircle2,
  CreditCard,
  FilePlus2,
  FileUp,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  RotateCcw,
  RotateCw,
  ScanLine,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { QUESTION_TYPE_LABELS } from "@/lib/labels";
import { ScannedPageRecord } from "@/types/exam";
import type { UserQuotaSnapshot } from "@/lib/appConfig";
import {
  cameraErrorMessage,
  captureGuidance,
  fingerprintMatch,
  frameDifference,
  frameMetrics,
  removePage,
  reorderPages,
  replacePage,
  shouldCapture,
  requestCamera,
  postFormWithProgress,
} from "@/lib/scannerCore.mjs";
import type { OcrAnswerSegment } from "@/lib/answerMapping";
import { combineConfirmedSegments, mapAnswerSegments } from "@/lib/answerMapping";

type AutoScanPhase = "IDLE" | "WAITING_STEADY" | "HOLDING_STEADY" | "CAPTURED_WAIT_FLIP";

const SAMPLE_W = 160;
const SAMPLE_H = 120;
const MOTION_STEADY_MAX = 6.8;
const DUPLICATE_DIFF_MIN = 13.0;
const MIN_SHARPNESS_SCORE = 11.5;
const STEADY_REQUIRED_MS = 1000;
type CropEditorState = {
  pageId: string;
  rotation: 0 | 90 | 180 | 270;
  corners: { x: number; y: number }[];
  brightness: number;
  contrast: number;
  grayscale: boolean;
  sharpen: boolean;
};

export function LiveScannerView() {
  const {
    exams,
    currentUser,
    quota,
    setQuota,
    selectedScannerExamId,
    setSelectedScannerExamId,
    addSubmissionLocal,
    setActiveSection,
    setSelectedReviewId,
    notify,
  } = useExamVision();

  const approvedExams = exams.filter((exam) => exam.approval);
  const currentExam = exams.find((e) => e.id === selectedScannerExamId) || approvedExams[0] || exams[0];
  const [batchBusy, setBatchBusy] = useState(false);
  const examChangeBlocked = batchBusy;


  const videoRef = useRef<HTMLVideoElement | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const prevLumaRef = useRef<Float32Array | null>(null);
  const lastCapturedLumaRef = useRef<Float32Array | null>(null);
  const steadyStartRef = useRef<number | null>(null);
  const waitingForFlipRef = useRef<boolean>(false);
  const flipCandidateRef = useRef<Float32Array | null>(null);
  const flipCandidateFramesRef = useRef(0);
  const busyCapturingRef = useRef<boolean>(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState("");
  const [torchEnabled, setTorchEnabled] = useState(false);

  const [scanPhase, setScanPhase] = useState<AutoScanPhase>("IDLE");
  const [steadyProgress, setSteadyProgress] = useState<number>(0);
  const [isFrameClear, setIsFrameClear] = useState<boolean>(true);
  const [frameMessage, setFrameMessage] = useState("Position the answer page inside the frame.");
  const [greenFlashKey, setGreenFlashKey] = useState<number>(0);

  const [scannedPages, setScannedPages] = useState<ScannedPageRecord[]>([]);
  const [studentName, setStudentName] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [optionalSelections, setOptionalSelections] = useState<Record<string, string[]>>({});
  const [allSegments, setAnswerSegments] = useState<OcrAnswerSegment[]>([]);
  const answerSegments = scannedPages.flatMap((page) =>
    allSegments.filter((s) => s.pageId === page.id).map((s) => ({ ...s, pageNumber: page.pageNumber })),
  );
  const confirmation = combineConfirmedSegments(answerSegments);
  const [saving, setSaving] = useState(false);
  const [mappingRevision, setMappingRevision] = useState<Record<string, number>>({});
  const [selectedSegments, setSelectedSegments] = useState<string[]>([]);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [quotaAlert, setQuotaAlert] = useState<string | null>(null);
  const [unfinished, setUnfinished] = useState<{ id: string; name: string; exam_id: string }[]>([]);
  const grading = useGrading((paper) => {
    addSubmissionLocal(paper);
    setSelectedReviewId(paper.id);
    if (
      paper.examId === currentExam?.id &&
      paper.studentName === studentName.trim() &&
      paper.rollNumber === rollNumber.trim()
    ) {
      sessionStorage.removeItem("examvision-scanner-draft-v1");
      setAnswerSegments([]);
      setMappingRevision({});
      setSelectedSegments([]);
      setPagesConfirmed(false);
      uploadedFileKeys.current.clear();
      setScannedPages([]);
      setStudentName("");
      setRollNumber("");
      setAnswerDrafts({});
      setOptionalSelections({});
    }
    notify(paper.needsHumanReview ? "Grading saved. Teacher review required." : "Grading complete.");
    setActiveSection("grading-review");
  });
  const isGrading = grading.busy;
  const [runsError, setRunsError] = useState(false);
  const [runsAttempt, setRunsAttempt] = useState(0);
  useEffect(() => {
    if (isGrading || !currentUser) return;
    const controller = new AbortController();
    setRunsError(false);
    fetch("/api/grade", { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const { runs } = await res.json();
        if (!Array.isArray(runs)) throw Error();
        if (!controller.signal.aborted) setUnfinished(runs);
      })
      .catch(() => { if (!controller.signal.aborted) setRunsError(true); });
    return () => controller.abort();
  }, [isGrading, currentUser, runsAttempt]);
  const [isScanningFile, setIsScanningFile] = useState(false);
  const [uploadFailures, setUploadFailures] = useState<
    { id: string; file: File; message: string; replaceId?: string }[]
  >([]);
  const [cameraCaptureFailure, setCameraCaptureFailure] = useState<{
    dataUrl: string;
    requestId: string;
    source: "camera-auto" | "camera-manual";
    pageNumber: number;
  } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    name: string;
    percent: number;
    index: number;
    total: number;
  } | null>(null);
  const uploadedFileKeys = useRef(new Set<string>());
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const [pagesConfirmed, setPagesConfirmed] = useState(false);
  const [restoredPages, setRestoredPages] = useState<ScannedPageRecord[]>([]);
  const [restoreDone, setRestoreDone] = useState(false);
  const [cropEditor, setCropEditor] = useState<CropEditorState | null>(null);
  const [compareOriginalId, setCompareOriginalId] = useState<string | null>(null);
  const [processingPageId, setProcessingPageId] = useState<string | null>(null);
  const [ocrPageId, setOcrPageId] = useState<string | null>(null);
  const ocrRequest = useRef<AbortController | null>(null);
  const [ocrTime, setOcrTime] = useState(Date.now);
  const [ocrFailure, setOcrFailure] = useState<Record<string, OcrFailure>>({});
  const waitingForOcr = Object.values(ocrFailure).some(failure => retrySeconds(failure.retryAt, ocrTime) > 0);
  useEffect(() => {
    if (!waitingForOcr) return;
    const tick = window.setInterval(() => setOcrTime(Date.now()), 500);
    return () => window.clearInterval(tick);
  }, [waitingForOcr]);
  useEffect(() => () => ocrRequest.current?.abort(), []);

  useEffect(() => {
    if (restoreDone || exams.length === 0 || !currentUser) return;
    try {
      const saved = sessionStorage.getItem("examvision-scanner-draft-v1");
      if (saved) {
        const draft = JSON.parse(saved) as {
          ownerId?: string;
          examId?: string;
          studentName?: string;
          rollNumber?: string;
          pages?: ScannedPageRecord[];
          manual?: Record<string, string>;
          optional?: Record<string, string[]>;
        };
        if (
          draft.ownerId === currentUser.id &&
          draft.examId &&
          exams.some((e) => e.id === draft.examId) &&
          Array.isArray(draft.pages)
        ) {
          if (
            draft.examId !== currentExam?.id &&
            !window.confirm(
              "Resume the unfinished scan from a different examination? Cancel to discard that tab draft.",
            )
          ) {
            sessionStorage.removeItem("examvision-scanner-draft-v1");
            setRestoreDone(true);
            return;
          }
          setSelectedScannerExamId(draft.examId);
          setAnswerDrafts(draft.manual ?? {});
          setOptionalSelections(draft.optional ?? {});
          setStudentName(draft.studentName ?? "");
          setRollNumber(draft.rollNumber ?? "");
          const restored = draft.pages
              .filter((p) => p.previewDataUrl?.startsWith("/api/files/"))
              .map((p, i) => ({ ...p, pageNumber: i + 1 }));
          setRestoredPages(restored);
          setScannedPages(restored);
        } else sessionStorage.removeItem("examvision-scanner-draft-v1");
      }
    } catch {
      sessionStorage.removeItem("examvision-scanner-draft-v1");
    }
    setRestoreDone(true);
  }, [exams, restoreDone, setSelectedScannerExamId, currentUser, currentExam?.id]);

  useEffect(() => {
    if (!restoreDone) return;
    if (!scannedPages.length && !Object.keys(answerDrafts).length) {
      sessionStorage.removeItem("examvision-scanner-draft-v1");
      return;
    }
    sessionStorage.setItem(
      "examvision-scanner-draft-v1",
      JSON.stringify({
        ownerId: currentUser?.id,
        examId: currentExam?.id,
        studentName,
        rollNumber,
        pages: scannedPages,
        manual: answerDrafts,
        optional: optionalSelections,
      }),
    );
  }, [
    restoreDone,
    scannedPages,
    answerDrafts,
    optionalSelections,
    currentExam?.id,
    studentName,
    rollNumber,
    currentUser?.id,
  ]);

  useEffect(() => {
    if (!restoredPages.length) return;
    let active = true;
    setSaving(true);
    void Promise.all(
      restoredPages.map(async (page) => {
        const r = await fetch("/api/scan/pages/" + page.id + "/answers", { cache: "no-store" });
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!active) return;
        const ref = "/api/files/" + data.corrected_document_id;
        const last = data.ocr_history?.at(-1);
        if (data.ocr_status === "failed" && last?.kind === "ocr_failure" && Object.hasOwn(ocrProblems, last.code)) {
          setOcrTime(Date.now());
          setOcrFailure(prev => ({ ...prev, [page.id]: last }));
        }
        const saved: OcrAnswerSegment[] = data.teacher_answers_revision
          ? data.teacher_answers
          : (data.ocr_history?.filter((entry: { result?: unknown }) => entry.result).at(-1)?.result?.segments ?? []);
        setScannedPages((prev) =>
          prev.map((p) =>
            p.id === page.id
              ? {
                  ...p,
                  previewDataUrl: ref,
                  warpedDataUrl: ref,
                  ocrStatus: data.ocr_status,
                  ocrVersion: data.ocr_version,
                  transformations: data.transformations,
                }
              : p,
          ),
        );
        setAnswerSegments((prev) => [
          ...prev.filter((s) => s.pageId !== page.id),
          ...saved.map((s, i) => ({
            ...s,
            pageId: page.id,
            segmentId: s.segmentId.startsWith("pending:") ? page.id + ":" + i : s.segmentId,
            uncertain: s.uncertain || (!data.teacher_answers_revision && data.ocr_status !== "complete"),
          })),
        ]);
        setMappingRevision((prev) => ({ ...prev, [page.id]: Number(data.teacher_answers_revision) }));
      }),
    )
      .then(() => {
        if (active) setSaving(false);
      })
      .catch(() => {
        if (active) notify("Could not restore every page. Reload before grading or clear the scan.");
      });
    return () => {
      active = false;
    };
  }, [restoredPages, notify]);

  const applyExtractedAnswers = useCallback(
    (
      ocr: {
        usedVisionApi?: boolean;
        answersByQuestionId?: Record<
          string,
          {
            text?: string;
            selectedOption?: string;
            ocrConfidence?: number;
            questionNumber?: string;
            subQuestionNumber?: string;
            sectionId?: string;
            continuation?: boolean;
            uncertain?: boolean;
            unreadable?: boolean;
            crossedOut?: boolean;
          }
        >;
        segments?: OcrAnswerSegment[];
        error?: string;
      } | null,
      pageId?: string,
      pageNumber = 1,
    ) => {
      if (!ocr) {
        setScanNotice(
          "Review each page and crop out identifiers before using NVIDIA OCR, or enter answers manually.",
        );
        return;
      }
      if (ocr.usedVisionApi && ocr.answersByQuestionId) {
        const extracted = ocr.answersByQuestionId;
        const segments = ocr.segments?.length
          ? ocr.segments.map((s) => ({ ...s, pageId: pageId ?? s.pageId, pageNumber }))
          : mapAnswerSegments(
              Object.values(extracted),
              currentExam?.questions ?? [],
              pageId ?? "unassigned",
              pageNumber,
            );
        setAnswerSegments((prev) => {
          const untouched = prev.filter((s) => s.pageId !== pageId);
          const edited = prev.filter(
            (s) =>
              s.pageId === pageId &&
              (s.text !== s.rawText ||
                s.questionId !== segments.find((n) => n.segmentId === s.segmentId)?.questionId ||
                s.mappingStatus !== segments.find((n) => n.segmentId === s.segmentId)?.mappingStatus),
          );
          const edits = new Set(edited.map((s) => s.segmentId));
          return [...untouched, ...segments.filter((s) => !edits.has(s.segmentId)), ...edited];
        });
        setScanNotice(
          segments.length
            ? "Handwritten answers extracted. Review them before grading."
            : "No answers detected. Use manual entry or correct the image.",
        );
      } else if (ocr.error) {
        setScanNotice("Page captured — you can type or adjust answers below before grading.");
      }
    },
    [currentExam?.questions],
  );

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
    setScanPhase("IDLE");
    setSteadyProgress(0);
    prevLumaRef.current = null;
    steadyStartRef.current = null;
    waitingForFlipRef.current = false;
    flipCandidateRef.current = null;
    flipCandidateFramesRef.current = 0;
    setTorchEnabled(false);
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const refreshCameraDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === "videoinput",
      );
      setCameraDevices(devices);
      if (devices[0]) setSelectedCameraId(current => current || devices[0].deviceId);
    } catch {
      setCameraError("Could not list cameras. Check camera permissions or upload an image.");
    }
  }, []);

  const startCamera = async (
    preferredFacing: "environment" | "user" = facingMode,
    deviceId = selectedCameraId,
  ) => {
    setCameraError(null);
    if (!currentExam || !studentName.trim() || !rollNumber.trim()) {
      setCameraError(
        "Select an approved examination and enter the student name and roll number before scanning.",
      );
      return;
    }
    stopCamera();
    try {
      const request = async (useDevice: boolean) =>
        requestCamera(navigator.mediaDevices, {
          video: {
            ...(useDevice && deviceId
              ? { deviceId: { exact: deviceId } }
              : { facingMode: { ideal: preferredFacing } }),
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
      let stream: MediaStream;
      try {
        stream = await request(!!deviceId);
      } catch (error) {
        if (deviceId)
          stream = await requestCamera(navigator.mediaDevices, {
            video: { facingMode: { ideal: preferredFacing } },
            audio: false,
          });
        else throw error;
      }
      streamRef.current = stream;
      const activeDevice = stream.getVideoTracks()[0]?.getSettings().deviceId;
      if (activeDevice) setSelectedCameraId(activeDevice);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      setScanPhase("WAITING_STEADY");
      await refreshCameraDevices();
    } catch (error) {
      setCameraError(cameraErrorMessage(error));
    }
  };

  useEffect(() => {
    if (!cameraActive || !navigator.mediaDevices?.addEventListener) return;
    const refresh = () => void refreshCameraDevices();
    navigator.mediaDevices.addEventListener("devicechange", refresh);
    return () => navigator.mediaDevices.removeEventListener("devicechange", refresh);
  }, [cameraActive, refreshCameraDevices]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0] as
      | (MediaStreamTrack & {
          applyConstraints: (c: MediaTrackConstraints) => Promise<void>;
          getCapabilities?: () => MediaTrackCapabilities & { torch?: boolean };
        })
      | undefined;
    if (
      !track?.applyConstraints ||
      !(track.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined)?.torch
    ) {
      notify("Flashlight control is not supported by this camera.");
      return;
    }
    try {
      await track.applyConstraints({ advanced: [{ torch: !torchEnabled } as MediaTrackConstraintSet] });
      setTorchEnabled((v) => !v);
    } catch {
      notify("The camera could not change flashlight mode.");
    }
  };

  const captureCurrentVideoFrame = useCallback(
    async (
      mode: "camera-auto" | "camera-manual",
      lumaSnapshot?: Float32Array,
      sharpnessMetric?: number,
    ) => {
      const video = videoRef.current;
      const capCanvas = captureCanvasRef.current;
      if (
        cameraCaptureFailure ||
        !video ||
        !capCanvas ||
        video.videoWidth === 0 ||
        busyCapturingRef.current
      ) {
        return;
      }
      busyCapturingRef.current = true;
      let retryDataUrl = "";
      const requestId = crypto.randomUUID();
      const nextPageNum = scannedPages.length + 1;
      try {
        const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
        capCanvas.width = Math.round(video.videoWidth * scale);
        capCanvas.height = Math.round(video.videoHeight * scale);
        const ctx = capCanvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, capCanvas.width, capCanvas.height);
        const dataUrl = capCanvas.toDataURL("image/jpeg", 0.88);
        retryDataUrl = dataUrl;
        let capturedLuma = lumaSnapshot;
        if (!capturedLuma) {
          const c = document.createElement("canvas");
          c.width = SAMPLE_W;
          c.height = SAMPLE_H;
          const cctx = c.getContext("2d", { willReadFrequently: true });
          if (cctx) {
            cctx.drawImage(capCanvas, 0, 0, SAMPLE_W, SAMPLE_H);
            capturedLuma = frameMetrics(
              cctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data,
              SAMPLE_W,
              SAMPLE_H,
            ).luma;
          }
        }
        if (capturedLuma) lastCapturedLumaRef.current = new Float32Array(capturedLuma);
        waitingForFlipRef.current = true;
        flipCandidateRef.current = null;
        flipCandidateFramesRef.current = 0;
        steadyStartRef.current = null;
        setSteadyProgress(0);
        setScanPhase("CAPTURED_WAIT_FLIP");
        setGreenFlashKey((k) => k + 1);

        setScanNotice("Saving captured page privately...");
        const res = await fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": requestId },
          body: JSON.stringify({
            examId: currentExam?.id,
            imageBase64: dataUrl,
            source: mode,
            pageNumber: nextPageNum,
            sharpnessScore: (sharpnessMetric ?? 25) * 8.5,
          }),
        });
        const data = await res.json();
        if (res.status === 402 || data.quotaExceeded) {
          if (data.quota) setQuota(data.quota);
          setQuotaAlert(
            data.error || "Daily free scan quota reached. Upgrade your plan to keep scanning.",
          );
          setScanNotice(null);
          stopCamera();
          notify("Free daily scan limit reached — tap Upgrade Plan to continue.");
          return;
        }
        if (!res.ok) {
          setCameraCaptureFailure({ dataUrl, requestId, source: mode, pageNumber: nextPageNum });
          setScanNotice(
            "Page upload failed or is still processing. Retry this same capture before scanning another page.",
          );
          notify(
            res.status === 409
              ? "This page is still processing. Retry shortly."
              : "Page upload failed. Retry the captured page.",
          );
          return;
        }
        if (res.ok) {
          setCameraCaptureFailure(null);
          setQuotaAlert(null);
          if (data.quota) setQuota(data.quota);
          if (data.pages?.length) {
            setPagesConfirmed(false);
            setScannedPages((prev) => [
              ...prev,
              ...pagesWithDuplicateWarnings(
                data.pages.map((p: ScannedPageRecord, i: number) => ({
                  ...p,
                  pageNumber: prev.length + i + 1,
                })),
                prev,
              ),
            ]);
          }
          applyExtractedAnswers(data.ocr, data.pages?.[0]?.id, nextPageNum);
          notify(`Page #${nextPageNum} captured — flip to the next page or grade now.`);
        }
      } catch {
        if (retryDataUrl)
          setCameraCaptureFailure({
            dataUrl: retryDataUrl,
            requestId,
            source: mode,
            pageNumber: nextPageNum,
          });
        setScanNotice(
          "Page upload was interrupted. Retry this same capture or use the image upload option.",
        );
      } finally {
        busyCapturingRef.current = false;
      }
    },
    [
      cameraCaptureFailure,
      applyExtractedAnswers,
      currentExam?.id,
      notify,
      scannedPages.length,
      setQuota,
      stopCamera,
    ],
  );

  const retryCameraCapture = async () => {
    const failed = cameraCaptureFailure;
    if (!failed || busyCapturingRef.current) return;
    busyCapturingRef.current = true;
    setScanNotice("Retrying the same captured page...");
    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": failed.requestId },
        body: JSON.stringify({
          examId: currentExam?.id,
          imageBase64: failed.dataUrl,
          source: failed.source,
          pageNumber: failed.pageNumber,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setScanNotice(data.message || data.error || "Page is still processing. Retry shortly.");
        return;
      }
      if (data.pages?.length) {
        setScannedPages((p) => [
          ...p,
          ...pagesWithDuplicateWarnings(
            data.pages.map((page: ScannedPageRecord, i: number) => ({
              ...page,
              pageNumber: p.length + i + 1,
            })),
            p,
          ),
        ]);
        setPagesConfirmed(false);
      }
      applyExtractedAnswers(data.ocr ?? null, data.pages?.[0]?.id, failed.pageNumber);
      setCameraCaptureFailure(null);
      setScanNotice("Page saved. Turn to the next page when ready.");
    } catch {
      setScanNotice("Retry could not reach the scan service. Try again or upload the image.");
    } finally {
      busyCapturingRef.current = false;
    }
  };

  useEffect(() => {
    if (!cameraActive) return;

    const interval = setInterval(() => {
      const video = videoRef.current;
      const canvas = analysisCanvasRef.current;
      if (!video || !canvas || video.readyState < 2 || video.videoWidth === 0) {
        return;
      }
      canvas.width = SAMPLE_W;
      canvas.height = SAMPLE_H;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
      const metrics = frameMetrics(ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data, SAMPLE_W, SAMPLE_H);
      const currLuma = metrics.luma;
      const motionDiff = frameDifference(currLuma, prevLumaRef.current);
      prevLumaRef.current = currLuma;
      const steady = motionDiff <= MOTION_STEADY_MAX;
      const guidance = captureGuidance({
        metrics,
        motion: motionDiff,
        sharpnessMin: MIN_SHARPNESS_SCORE,
        stableMax: MOTION_STEADY_MAX,
      });
      setIsFrameClear(guidance.ready);
      setFrameMessage(guidance.message);

      if (!autoCaptureEnabled || busyCapturingRef.current) return;

      if (waitingForFlipRef.current) {
        const diffFromLastCapture = frameDifference(currLuma, lastCapturedLumaRef.current);
        if (diffFromLastCapture >= DUPLICATE_DIFF_MIN && steady) {
          const candidateDiff = frameDifference(currLuma, flipCandidateRef.current);
          if (candidateDiff <= MOTION_STEADY_MAX) flipCandidateFramesRef.current++;
          else {
            flipCandidateRef.current = new Float32Array(currLuma);
            flipCandidateFramesRef.current = 1;
          }
        } else {
          flipCandidateRef.current = null;
          flipCandidateFramesRef.current = 0;
        }
        if (flipCandidateFramesRef.current >= 3) {
          waitingForFlipRef.current = false;
          flipCandidateRef.current = null;
          flipCandidateFramesRef.current = 0;
          steadyStartRef.current = null;
          setScanPhase("WAITING_STEADY");
        }
        return;
      }

      if (guidance.ready) {
        const now = performance.now();
        if (steadyStartRef.current === null) {
          steadyStartRef.current = now;
        }
        const elapsed = now - steadyStartRef.current;
        const pct = Math.min(100, Math.round((elapsed / STEADY_REQUIRED_MS) * 100));
        setSteadyProgress(pct);
        setScanPhase("HOLDING_STEADY");

        if (elapsed >= STEADY_REQUIRED_MS) {
          if (
            shouldCapture({
              auto: autoCaptureEnabled,
              waitingForPageChange: waitingForFlipRef.current,
              ready: guidance.ready,
              stableForMs: elapsed,
              requiredMs: STEADY_REQUIRED_MS,
            })
          )
            captureCurrentVideoFrame("camera-auto", currLuma, metrics.sharpness);
        }
      } else {
        steadyStartRef.current = null;
        setSteadyProgress(0);
        setScanPhase("WAITING_STEADY");
      }
    }, 110);

    return () => clearInterval(interval);
  }, [autoCaptureEnabled, cameraActive, captureCurrentVideoFrame]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    if (!currentExam || !studentName.trim() || !rollNumber.trim()) {
      notify("Select an examination and identify the student before adding pages.");
      e.target.value = "";
      return;
    }
    setIsScanningFile(true);
    setScanNotice("Saving uploaded pages privately...");
    try {
      let addedCount = 0;
      const fileList = Array.from(files);
      for (const [fileIndex, file] of fileList.entries()) {
        const entry = {
          id: crypto.randomUUID(),
          file,
          message: "",
          replaceId: fileIndex === 0 ? (replaceTargetId ?? undefined) : undefined,
        };
        const fileKey = `${file.name}:${file.size}:${file.lastModified}`;
        if (!entry.replaceId && uploadedFileKeys.current.has(fileKey)) {
          notify(`${file.name} was already added; duplicate upload skipped.`);
          continue;
        }
        if (entry.replaceId && file.type === "application/pdf") {
          setUploadFailures((p) => [
            ...p,
            {
              ...entry,
              message: "Replace one page with an image file; use PDF upload to append pages.",
            },
          ]);
          continue;
        }
        const fd = new FormData();
        fd.append("file", file);
        if (currentExam?.id) fd.append("examId", currentExam.id);
        let response: {
          ok: boolean;
          status: number;
          data: {
            pages?: ScannedPageRecord[];
            quota?: UserQuotaSnapshot;
            quotaExceeded?: boolean;
            error?: string;
            ocr?: Parameters<typeof applyExtractedAnswers>[0];
          };
        };
        try {
          response = await postFormWithProgress(
            fd,
            (percent) =>
              setUploadProgress({
                name: file.name,
                percent,
                index: fileIndex + 1,
                total: fileList.length,
              }),
            undefined,
            entry.id,
          );
        } catch (error) {
          setUploadFailures((p) => [
            ...p,
            {
              ...entry,
              message: error instanceof Error ? error.message : "Upload failed. Retry this file.",
            },
          ]);
          continue;
        }
        const res = { ok: response.ok, status: response.status };
        const data = response.data;
        if (res.status === 402 || data.quotaExceeded) {
          if (data.quota) setQuota(data.quota);
          setQuotaAlert(
            data.error || "Daily free scan quota reached. Upgrade your plan to keep scanning.",
          );
          setScanNotice(null);
          notify("Free daily scan limit reached — tap Upgrade Plan to continue.");
          break;
        }
        if (!res.ok) {
          const message =
            res.status === 429
              ? "Too many scans. Wait before retrying."
              : data.error || "Upload failed. Retry this file.";
          setUploadFailures((p) => [...p, { ...entry, message }]);
          notify(message);
          continue;
        }
        if (res.ok) {
          setQuotaAlert(null);
          if (data.quota) setQuota(data.quota);
          if (data.pages?.length) {
            addedCount += data.pages.length;
            if (entry.replaceId && data.pages.length === 1)
              setScannedPages((prev) =>
                replacePage(prev, entry.replaceId!, { ...data.pages![0], rotation: 0 }),
              );
            else if (entry.replaceId)
              setUploadFailures((p) => [
                ...p,
                { ...entry, message: "Replace a page with a single image, not a multi-page PDF." },
              ]);
            else {
              setScannedPages((prev) => [
                ...prev,
                ...pagesWithDuplicateWarnings(
                  data.pages!.map((p: ScannedPageRecord, idx: number) => ({
                    ...p,
                    pageNumber: prev.length + idx + 1,
                  })),
                  prev,
                ),
              ]);
              setPagesConfirmed(false);
            }
            setPagesConfirmed(false);
            setGreenFlashKey((k) => k + 1);
          }
          applyExtractedAnswers(data.ocr ?? null, data.pages?.[0]?.id, scannedPages.length + 1);
          uploadedFileKeys.current.add(fileKey);
          setUploadFailures((p) => p.filter((x) => x.id !== entry.id));
        }
      }
      if (addedCount > 0) notify(`Added ${addedCount} page(s).`);
    } finally {
      setIsScanningFile(false);
      setUploadProgress(null);
      setReplaceTargetId(null);
      e.target.value = "";
    }
  };

  const retryFailedUpload = async (id: string) => {
    const entry = uploadFailures.find((item) => item.id === id);
    if (!entry || isScanningFile || !currentExam) return;
    if (entry.replaceId && entry.file.type === "application/pdf") {
      notify("A replacement page must be a single image file.");
      return;
    }
    const fd = new FormData();
    fd.append("file", entry.file);
    fd.append("examId", currentExam.id);
    setIsScanningFile(true);
    setUploadProgress({ name: entry.file.name, percent: 0, index: 1, total: 1 });
    try {
      const response = await postFormWithProgress<{
        pages?: ScannedPageRecord[];
        error?: string;
        quota?: UserQuotaSnapshot;
        quotaExceeded?: boolean;
        ocr?: Parameters<typeof applyExtractedAnswers>[0];
      }>(
        fd,
        (percent) => setUploadProgress({ name: entry.file.name, percent, index: 1, total: 1 }),
        undefined,
        entry.id,
      );
      if (response.status === 402 || response.data.quotaExceeded) {
        if (response.data.quota) setQuota(response.data.quota);
        setQuotaAlert(response.data.error || "Page quota reached.");
        throw new Error(response.data.error || "Page quota reached.");
      }
      if (!response.ok) throw new Error(response.data.error || `Retry failed (${response.status}).`);
      const pages = response.data.pages ?? [];
      if (entry.replaceId) {
        if (pages.length !== 1) throw new Error("Replacement must contain exactly one image page.");
        setScannedPages((p) => replacePage(p, entry.replaceId!, { ...pages[0], rotation: 0 }));
      } else if (pages.length) {
        setScannedPages((p) => [
          ...p,
          ...pagesWithDuplicateWarnings(
            pages.map((page, i) => ({ ...page, pageNumber: p.length + i + 1 })),
            p,
          ),
        ]);
        setPagesConfirmed(false);
      }
      applyExtractedAnswers(
        response.data.ocr ?? null,
        response.data.pages?.[0]?.id,
        scannedPages.length + 1,
      );
      uploadedFileKeys.current.add(`${entry.file.name}:${entry.file.size}:${entry.file.lastModified}`);
      setPagesConfirmed(false);
      setUploadFailures((p) => p.filter((x) => x.id !== id));
    } catch (error) {
      setUploadFailures((p) =>
        p.map((x) =>
          x.id === id ? { ...x, message: error instanceof Error ? error.message : "Retry failed." } : x,
        ),
      );
    } finally {
      setIsScanningFile(false);
      setUploadProgress(null);
    }
  };

  const pagesWithDuplicateWarnings = (incoming: ScannedPageRecord[], existing: ScannedPageRecord[]) =>
    incoming.map((page, index) => {
      const match = [...existing, ...incoming.slice(0, index)]
        .map((previous) => fingerprintMatch(page.duplicateFingerprint, previous.duplicateFingerprint))
        .find(Boolean);
      return match ? { ...page, duplicateWarning: match as "exact" | "near" } : page;
    });
  const updateAnswerSegment = (segmentId: string, patch: Partial<OcrAnswerSegment>) =>
    setAnswerSegments((prev) => prev.map((s) => (s.segmentId === segmentId ? { ...s, ...patch } : s)));
  const saveAnswerMappings = async () => {
    setSaving(true);
    try {
      if (!currentExam) throw new Error("Choose an examination before saving mappings.");
      for (const page of scannedPages) {
        const segments = answerSegments.filter((s) => s.pageId === page.id);
        if (!segments.length) continue;
        const response = await fetch(`/api/scan/pages/${page.id}/answers`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            examId: currentExam.id,
            revision: mappingRevision[page.id] ?? 0,
            segments,
          }),
        });
        if (response.status === 409)
          throw new Error("Mapping changed in another tab. Reload saved answers before continuing.");
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not save answer corrections.");
        setMappingRevision((prev) => ({ ...prev, [page.id]: data.revision }));
      }
      notify("Answer mappings saved securely.");
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not save answer corrections.");
      return false;
    } finally {
      setSaving(false);
    }
  };
  const mergeSelectedSegments = () => {
    const chosen = answerSegments.filter((s) => selectedSegments.includes(s.segmentId));
    if (chosen.length < 2 || new Set(chosen.map((s) => s.pageId)).size > 1) {
      notify("Select at least two segments from the same page to merge.");
      return;
    }
    const first = chosen[0];
    const merged = {
      ...first,
      segmentId: crypto.randomUUID(),
      text: chosen.map((s) => s.text).join("\n"),
      rawText: chosen.map((s) => s.rawText).join("\n"),
      uncertain: chosen.some((s) => s.uncertain),
      mappingStatus: chosen.every((s) => s.questionId === first.questionId)
        ? first.mappingStatus
        : ("ambiguous" as const),
      questionId: chosen.every((s) => s.questionId === first.questionId) ? first.questionId : undefined,
    };
    setAnswerSegments((prev) => [
      ...prev.filter((s) => !selectedSegments.includes(s.segmentId)),
      merged,
    ]);
    setSelectedSegments([]);
  };
  const splitSegment = (segment: OcrAnswerSegment) => {
    const pieces = segment.text
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (pieces.length < 2) {
      notify("Add a line break between answer parts before splitting.");
      return;
    }
    setAnswerSegments((prev) => [
      ...prev.filter((s) => s.segmentId !== segment.segmentId),
      ...pieces.map((text, i) => ({
        ...segment,
        segmentId: `${segment.segmentId}-${i + 1}`,
        text,
        rawText: text,
      })),
    ]);
  };

  const beginImageEdit = (page: ScannedPageRecord) =>
    setCropEditor({
      pageId: page.id,
      rotation: 0,
      corners: [],
      brightness: 0,
      contrast: 1,
      grayscale: false,
      sharpen: false,
    });
  const addCropCorner = (event: React.MouseEvent<HTMLImageElement>) => {
    if (!cropEditor || cropEditor.corners.length >= 4) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const point = {
      x: Number(((event.clientX - rect.left) / rect.width).toFixed(5)),
      y: Number(((event.clientY - rect.top) / rect.height).toFixed(5)),
    };
    setCropEditor({ ...cropEditor, corners: [...cropEditor.corners, point] });
  };
  const saveImageCorrection = async () => {
    if (!cropEditor) return;
    const page = scannedPages.find((p) => p.id === cropEditor.pageId);
    if (!page) return;
    setProcessingPageId(page.id);
    try {
      const response = await fetch(`/api/scan/pages/${page.id}/process`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          rotation: cropEditor.rotation,
          corners: cropEditor.corners.length ? cropEditor.corners : undefined,
          adjustments: {
            brightness: cropEditor.brightness,
            contrast: cropEditor.contrast,
            grayscale: cropEditor.grayscale,
            sharpen: cropEditor.sharpen,
          },
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Image correction failed.");
      setScannedPages((prev) =>
        prev.map((p) =>
          p.id === page.id
            ? {
                ...p,
                originalDataUrl: result.originalDataUrl ?? p.originalDataUrl,
                previewDataUrl: result.correctedDataUrl,
                warpedDataUrl: result.correctedDataUrl,
                rotation: 0,
                transformations: result.transformations,
                processingStatus: "corrected",
                ocrStatus: "stale",
                needsHumanReview: result.quality?.needsHumanReview ?? p.needsHumanReview,
                passedQualityGate: result.quality?.passedQualityGate ?? p.passedQualityGate,
                sharpnessScore: result.quality?.sharpnessScore ?? p.sharpnessScore,
                confidence: result.quality?.confidence ?? p.confidence,
                issues: result.quality?.issues ?? p.issues,
              }
            : p,
        ),
      );
      setAnswerSegments((prev) =>
        prev.map((s) => (s.pageId === page.id ? { ...s, uncertain: true } : s)),
      );
      setPagesConfirmed(false);
      setCropEditor(null);
      notify(
        "Corrected image saved privately. OCR is marked stale; rerun it after reviewing the result.",
      );
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "Image correction failed. The original is preserved.",
      );
    } finally {
      setProcessingPageId(null);
    }
  };
  const retryPageOcr = async (page: ScannedPageRecord) => {
    if (!currentExam || ocrRequest.current || retrySeconds(ocrFailure[page.id]?.retryAt ?? 0)) return;
    if (!window.confirm("Send this page to NVIDIA for transcription? Crop out names and roll numbers first. You can also type answers manually.")) return;
    const controller = new AbortController();
    ocrRequest.current = controller;
    setOcrPageId(page.id);
    setScanNotice(null);
    const remember = (failure: OcrFailure) => {
      setOcrTime(Date.now());
      setOcrFailure(prev => ({ ...prev, [page.id]: failure }));
    };
    try {
      const result = await requestStudentOcr(page, currentExam.id, remember, controller.signal);
      setScannedPages(prev => prev.map(p => p.id === page.id ? { ...p, ocrStatus: "complete", ocrVersion: result.ocrVersion } : p));
      setOcrFailure(prev => {
        const next = { ...prev };
        delete next[page.id];
        return next;
      });
      applyExtractedAnswers(result.ocr, page.id, page.pageNumber);
      setScanNotice("Page read. Check the extracted answers before grading.");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof StudentOcrError) remember(error.failure);
      setScannedPages(prev => prev.map(p => p.id === page.id ? { ...p, ocrStatus: "failed" } : p));
      if (!(error instanceof StudentOcrError)) setScanNotice("Could not read the page. The saved image is available for manual review.");
    } finally {
      ocrRequest.current = null;
      setOcrPageId(null);
    }
  };

  const handleGradeSubmission = async () => {
    if (!currentExam) return;
    if (busyCapturingRef.current) {
      notify("Wait for the current capture to finish.");
      return;
    }
    if (saving || ocrPageId || processingPageId || isScanningFile) return;
    if (cameraCaptureFailure || uploadFailures.length) {
      notify("Retry or dismiss failed uploads before grading.");
      return;
    }
    const unresolved = confirmation.unresolved.length > 0;
    if (unresolved) {
      notify(
        "Confirm each mapping, transcribe unreadable answers or explicitly exclude irrelevant regions.",
      );
      return;
    }
    if (scannedPages.length && !pagesConfirmed) {
      notify("Review and confirm the complete page order before grading.");
      return;
    }
    if (!studentName.trim() || !rollNumber.trim()) {
      notify("Please enter both the Student Name and Roll Number.");
      return;
    }
    const groups = new Map<string, typeof currentExam.questions>();
    for (const q of currentExam.questions)
      if (q.optionalGroup) groups.set(q.optionalGroup, [...(groups.get(q.optionalGroup) ?? []), q]);
    for (const [name, items] of groups) {
      const choose = items[0]?.optionalChoose ?? 0;
      if ((optionalSelections[name]?.length ?? 0) !== choose) {
        notify(`Select exactly ${choose} question(s) from optional group ${name}.`);
        return;
      }
    }
    const selectedOptional = new Set(Object.values(optionalSelections).flat());
    const mappedAnswers = confirmation.answers;
    stopCamera();
    const answersPayload: Record<
      string,
      {
        text: string;
        selectedOption?: string;
        ocrConfidence?: number;
        sourcePageIds?: string[];
        sourceSegmentIds?: string[];
      }
    > = {};
    for (const q of currentExam.questions) {
      if (q.optionalGroup && !selectedOptional.has(q.id)) continue;
      const val = answerDrafts[q.id] ?? mappedAnswers[q.id] ?? "";

      const evidence =
        answerDrafts[q.id] !== undefined
          ? []
          : answerSegments.filter(
              (s) =>
                s.questionId === q.id &&
                s.mappingStatus === "mapped" &&
                !s.uncertain &&
                !s.unreadable &&
                !s.crossedOut,
            );
      const qConf = evidence.length ? Math.min(...evidence.map((s) => s.confidence)) : undefined;
      const sourcePageIds = [...new Set(evidence.map((s) => s.pageId))],
        sourceSegmentIds = evidence.map((s) => s.segmentId);
      answersPayload[q.id] =
        q.type === "MCQ"
          ? { text: val, selectedOption: confirmedStudentOption(val, evidence), ocrConfidence: qConf, sourcePageIds, sourceSegmentIds }
          : { text: val, ocrConfidence: qConf, sourcePageIds, sourceSegmentIds };
    }

    if (scannedPages.some(page => page.ocrStatus === "failed") && Object.entries(answersPayload).some(
      ([id, answer]) => !answer.text.trim() && answerDrafts[id] === undefined,
    )) {
      notify("Extraction failed on a saved page. Enter the verified answers or explicitly mark each missing answer blank.");
      return;
    }

    const blanks = Object.values(answersPayload).filter((a) => !a.text.trim()).length;
    if (
      !window.confirm(
        "Grade " +
          Object.keys(answersPayload).length +
          " selected answers for " +
          studentName +
          "? " +
          blanks +
          " will be submitted as blank. Check manual overrides before continuing.",
      )
    )
      return;
    if (answerSegments.length && !(await saveAnswerMappings())) return;
    await grading.run({
      examId: currentExam.id,
      studentName: studentName.trim(),
      rollNumber: rollNumber.trim(),
      scannedPages,
      answers: answersPayload,
      optionalSelections,
    });
  };

  if (exams.length === 0) {
    return (
      <div className="bg-light-surface-container-lowest border border-dashed border-light-outline-variant rounded-md p-10 text-center flex flex-col items-center gap-4">
        <div className="w-12 h-12 rounded-full bg-light-secondary-container text-light-primary flex items-center justify-center">
          <FilePlus2 className="w-6 h-6" />
        </div>
        <div className="flex flex-col gap-1 max-w-md">
          <h2 className="font-headline text-lg font-semibold text-light-on-surface">
            Create an exam before scanning papers
          </h2>
          <p className="text-sm text-light-on-surface-variant">
            ExamVision AI needs to know your questions and marking points so it can read and grade each
            student&apos;s answer sheet accurately.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setActiveSection("create-exam")}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-sm font-semibold shadow-sm"
        >
          <FilePlus2 className="w-4 h-4" />
          <span>Create Your First Exam</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="ev-card rounded-lg p-4 sm:p-5 grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] sm:items-center">
        <div>
          <h2 className="font-headline text-lg font-bold">Choose an examination</h2>
          <p className="mt-1 text-sm text-slate-600">
            {approvedExams.length ? "Select an approved exam for batch grading. Its source documents and rubric are reused automatically."
              : "Approve an imported marking scheme to enable batch upload. Saved manual exams remain available below."}
          </p>
        </div>
        <label className="grid gap-1 text-sm font-semibold">
          Examination
          <select className="ev-form" aria-label="Examination" value={currentExam?.id || ""}
            disabled={examChangeBlocked || scannedPages.length > 0 || isScanningFile || cameraActive ||
              !!cameraCaptureFailure || uploadFailures.length > 0 || isGrading}
            onChange={(event) => {
              setSelectedScannerExamId(event.target.value);
              setOptionalSelections({});
              setAnswerDrafts({});
            }}>
            {approvedExams.length > 0 && (
              <optgroup label="Approved exams">
                {approvedExams.map((exam) => <option value={exam.id} key={exam.id}>{exam.title} · Rubric v{exam.approval?.version}</option>)}
              </optgroup>
            )}
            {exams.some((exam) => !exam.approval) && (
              <optgroup label="Manual exams">
                {exams.filter((exam) => !exam.approval).map((exam) => <option value={exam.id} key={exam.id}>{exam.title}</option>)}
              </optgroup>
            )}
          </select>
        </label>
      </section>
      <GradingPipeline
        disabled={grading.busy || saving || isScanningFile}
        title="Scan & Grade Pipeline"
        subtitle={
          currentExam
            ? `${currentExam.title}${studentName ? ` · ${studentName}` : ""}`
            : "Select an approved exam to begin scanning"
        }
        stages={buildScannerPipeline({
          exam: currentExam,
          scannedPages,
          pagesConfirmed,
          ocrBusy: ocrPageId !== null,
          unresolved: confirmation.unresolved.length,
          uploading: isScanningFile,
          uploadError:
            (cameraCaptureFailure ? "Camera capture failed. Retry capture." : null) ||
            uploadFailures[0]?.message ||
            quotaAlert,
          gradingProgress: grading.progress,
          gradingBusy: grading.busy,
          gradingError: grading.error,
        })}
        onAction={(kind) => {
          if (kind === "approve_rubric") setActiveSection("create-exam");
          if (kind === "approve_paper") setActiveSection("grading-review");
          if (kind === "open_results") setActiveSection("analytics");
          if (kind === "review_ocr") {
            document.getElementById("scan-answer-review")?.focus();
          }
          if (kind === "resume_grading" && grading.progress)
            void grading.run({runId: grading.progress.runId, mode:"status"});
        }}
      />
      {currentExam?.approval && (
        <BatchStudentGrader key={currentExam.id} exam={currentExam} onBusyChange={setBatchBusy}
          onReviewPaper={(paper) => {
            if (scannedPages.length || cameraActive || isScanningFile || isGrading ||
                cameraCaptureFailure || uploadFailures.length || Object.keys(answerDrafts).length) {
              notify("Finish or clear the open single-paper scan before reviewing a batch paper.");
              return;
            }
            setStudentName(paper.studentName);
            setRollNumber(paper.rollNumber);
            setOptionalSelections(paper.optionalSelections ?? {});
            setScannedPages(paper.pages);
            setRestoredPages(paper.pages);
            setPagesConfirmed(false);
            document.getElementById("scan-answer-review")?.focus();
          }} />
      )}
      <h2 className="font-headline text-lg font-bold">Scan or review one paper</h2>
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left 7 Cols: Camera Viewfinder + Photo/PDF Upload */}
      <section className="min-w-0 lg:col-span-7 flex flex-col gap-4">
        {quotaAlert && (
          <div className="bg-amber-50 border border-amber-300 rounded-md p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 shadow-xs">
            <div className="flex flex-col gap-0.5 max-w-md">
              <strong className="text-sm">Scan Limit Reached</strong>
              <span>{quotaAlert}</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveSection("settings")}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 text-white hover:bg-blue-700 font-semibold text-xs shadow-sm"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>View Account Settings</span>
            </button>
            {cameraActive && cameraDevices.length > 1 && (
              <select
                aria-label="Camera device"
                value={selectedCameraId}
                onChange={(e) => {
                  setSelectedCameraId(e.target.value);
                  void startCamera(facingMode, e.target.value);
                }}
                className="max-w-44 px-2 py-2 rounded border border-light-outline-variant text-xs"
              >
                {cameraDevices.map((device, i) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || `Camera ${i + 1}`}
                  </option>
                ))}
              </select>
            )}
            {cameraActive && (
              <button
                type="button"
                onClick={() => void toggleTorch()}
                className="px-3 py-2 rounded border border-light-outline-variant text-xs font-semibold"
              >
                {torchEnabled ? "Turn flashlight off" : "Flashlight"}
              </button>
            )}
          </div>
        )}

        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {!cameraActive ? (
              <button
                type="button"
                onClick={() => startCamera(facingMode)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded bg-light-primary text-white hover:bg-light-primary-container text-sm font-semibold shadow-sm"
              >
                <Camera className="w-4 h-4" />
                <span>Start Camera</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCamera}
                className="inline-flex items-center gap-2 px-4 py-2 rounded bg-light-error text-white text-sm font-semibold"
              >
                <CameraOff className="w-4 h-4" />
                <span>Stop Camera</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                const next = facingMode === "environment" ? "user" : "environment";
                setFacingMode(next);
                if (cameraActive) {
                  setSelectedCameraId("");
                  startCamera(next, "");
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-light-outline-variant text-xs font-semibold hover:bg-light-surface-container-low"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{facingMode === "environment" ? "Rear Camera" : "Front Camera"}</span>
            </button>
          </div>

          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={autoCaptureEnabled}
                onChange={(e) => setAutoCaptureEnabled(e.target.checked)}
                className="rounded text-light-primary"
              />
              <span>Auto-Capture (~1s steady)</span>
            </label>
            <span className="px-3 py-1 rounded-full bg-sidebar text-white font-mono text-xs font-bold tabular-nums">
              Pages: {scannedPages.length}
            </span>
            {quota && currentUser?.role !== "admin" && (
              <button
                type="button"
                onClick={() => setActiveSection("settings")}
                className="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/80 font-mono text-[11px] font-semibold tabular-nums hover:bg-indigo-100"
                title="Remaining page scan quota"
              >
                {quota.remaining}/{quota.limit} scans left
              </button>
            )}
          </div>
        </div>

        {/* Camera Viewport */}
        <div className="relative rounded-md overflow-hidden bg-slate-950 aspect-[4/3] border-2 border-slate-800 shadow-md flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`w-full h-full object-cover ${cameraActive ? "block" : "hidden"}`}
          />

          <canvas ref={analysisCanvasRef} className="hidden" />
          <canvas ref={captureCanvasRef} className="hidden" />

          {cameraActive && (
            <div className="pointer-events-none absolute inset-6 border-2 border-dashed border-sky-400/75 rounded-md">
              <div className="absolute left-0 right-0 h-0.5 bg-cyan-400/80 shadow-[0_0_10px_#22d3ee] animate-scan-laser" />
            </div>
          )}

          {greenFlashKey > 0 && (
            <div
              key={greenFlashKey}
              className="pointer-events-none absolute inset-0 bg-emerald-400 animate-capture-flash flex items-center justify-center"
            >
              <span className="px-4 py-2 rounded-full bg-emerald-950/90 text-emerald-200 font-bold text-sm shadow-lg">
                ✓ Page #{scannedPages.length} Captured! Flip to Next Page
              </span>
            </div>
          )}

          {!cameraActive && (
            <div className="p-6 text-center max-w-md flex flex-col items-center gap-3 text-slate-300">
              <img
                src="/logo-256.png?v=3"
                alt="Scanner"
                className="w-16 h-16 object-contain opacity-95"
              />
              <h3 className="font-headline text-base font-semibold text-white">
                Hands-Free Page Scanner
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Press <strong>Start Camera</strong> and hold each page steady inside the frame for 1
                second. It captures automatically, avoids duplicates, and waits for you to flip to the
                next page.
              </p>
              {cameraError && (
                <p className="text-xs text-amber-300 bg-amber-950/60 border border-amber-700/60 rounded px-3 py-2">
                  {cameraError}
                </p>
              )}
            </div>
          )}

          {cameraActive && (
            <div className="absolute bottom-3 left-3 right-3 bg-slate-950/85 backdrop-blur px-3.5 py-2.5 rounded-md border border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs text-white">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    isFrameClear ? "bg-emerald-400" : "bg-amber-400"
                  }`}
                />
                <span className="font-semibold">{frameMessage}</span>
              </div>

              <div className="flex items-center gap-2">
                {scanPhase === "HOLDING_STEADY" && (
                  <span className="text-emerald-300 font-semibold">Capturing... {steadyProgress}%</span>
                )}
                {scanPhase === "CAPTURED_WAIT_FLIP" && (
                  <span className="text-sky-300 font-semibold">✓ Captured — flip to next page</span>
                )}
                <button
                  type="button"
                  onClick={() => captureCurrentVideoFrame("camera-manual")}
                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                >
                  Capture Now
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Upload Photo or PDF */}
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold text-light-on-surface">
              Prefer uploading existing scans?
            </span>
            <span className="text-[11px] text-light-on-surface-variant">
              Select clear photos (JPG/PNG) or a PDF of the student&apos;s answer sheet.
            </span>
          </div>
          <label className="inline-flex items-center gap-2 px-4 py-2 rounded border border-light-primary text-light-primary hover:bg-light-surface-container-low text-xs sm:text-sm font-semibold cursor-pointer">
            <FileUp className="w-4 h-4" />
            <span>{isScanningFile ? "Reading pages..." : "Upload Photo / PDF"}</span>
            <input
              id="scanner-file-input"
              type="file"
              accept="image/jpeg,image/png,image/webp,.pdf,application/pdf"
              multiple
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
        </div>

        {uploadProgress && (
          <div
            className="rounded border border-light-outline-variant bg-white p-3 text-xs"
            role="status"
            aria-live="polite"
          >
            <div className="flex justify-between gap-2">
              <span>
                Uploading {uploadProgress.name} ({uploadProgress.index}/{uploadProgress.total})
              </span>
              <span>{uploadProgress.percent}%</span>
            </div>
            <progress
              className="mt-2 w-full"
              max={100}
              value={uploadProgress.percent}
              aria-label="Page upload progress"
            />
          </div>
        )}
        {uploadFailures.map((item) => (
          <div
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-xs"
            role="alert"
          >
            <span>
              <strong>{item.file.name}:</strong> {item.message}
            </span>
            <button
              type="button"
              disabled={isScanningFile}
              onClick={() => void retryFailedUpload(item.id)}
              className="rounded bg-light-primary px-3 py-1.5 font-semibold text-white disabled:opacity-50"
            >
              Retry upload
            </button>
            <button onClick={() => setUploadFailures((prev) => prev.filter((f) => f.id !== item.id))}>
              Dismiss failed upload
            </button>
          </div>
        ))}

        {/* Captured Pages Strip */}
        {scannedPages.length > 0 && (
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 shadow-sm flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant">
                Scanned Pages ({scannedPages.length})
              </h4>
              <button
                type="button"
                onClick={() => {
                  setRestoredPages([]);
                  setScannedPages([]);
                  setAnswerSegments([]);
                  setSaving(false);
                  setAnswerDrafts({});
                  setPagesConfirmed(false);
                  uploadedFileKeys.current.clear();
                }}
                className="text-xs text-light-error font-semibold hover:underline inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Pages</span>
              </button>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={pagesConfirmed}
                onChange={(e) => setPagesConfirmed(e.target.checked)}
              />
              I confirm this page sequence is complete and in the correct order.
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <span id="scan-answer-review" tabIndex={-1} className="block scroll-mt-24 font-semibold">Review pages and answer mappings</span>
              {scannedPages.map((pg, index) => (
                <div
                  key={pg.id}
                  className="border border-light-outline-variant rounded p-2 bg-light-surface flex flex-col gap-1.5"
                >
                  <a
                    href={compareOriginalId === pg.id ? pg.originalDataUrl : pg.previewDataUrl}
                    target="_blank"
                    rel="noreferrer"
                    title="Open full page"
                  >
                    <img
                      src={
                        compareOriginalId === pg.id
                          ? pg.originalDataUrl || pg.previewDataUrl
                          : pg.warpedDataUrl || pg.previewDataUrl
                      }
                      alt={`Page ${pg.pageNumber}`}
                      className="w-full h-28 object-contain bg-slate-900/5 rounded"
                    />
                  </a>
                  {pg.duplicateWarning && (
                    <span className="text-xs text-amber-800">
                      Possible duplicate ({pg.duplicateWarning})
                    </span>
                  )}
                  <div className="flex items-center justify-between text-[11px] font-semibold">
                    <span>Page #{pg.pageNumber}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded ${
                        pg.needsHumanReview
                          ? "bg-light-amber-container text-light-on-amber-container"
                          : "bg-light-emerald-container text-light-on-emerald-container"
                      }`}
                    >
                      {pg.needsHumanReview ? "Check clarity" : "Clear"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => {
                        setScannedPages((p) => reorderPages(p, pg.id, index - 1));
                        setPagesConfirmed(false);
                      }}
                      className="px-2 py-1 rounded border text-[10px] disabled:opacity-40"
                    >
                      Move left
                    </button>
                    <button
                      type="button"
                      disabled={index === scannedPages.length - 1}
                      onClick={() => {
                        setScannedPages((p) => reorderPages(p, pg.id, index + 1));
                        setPagesConfirmed(false);
                      }}
                      className="px-2 py-1 rounded border text-[10px] disabled:opacity-40"
                    >
                      Move right
                    </button>
                    <button
                      type="button"
                      onClick={() => setCompareOriginalId(compareOriginalId === pg.id ? null : pg.id)}
                      className="px-2 py-1 rounded border text-[10px]"
                    >
                      {compareOriginalId === pg.id ? "Show corrected" : "Show original"}
                    </button>
                    <button
                      type="button"
                      onClick={() => beginImageEdit(pg)}
                      className="px-2 py-1 rounded border text-[10px]"
                    >
                      Crop / rotate / enhance
                    </button>
                    {pg.ocrStatus !== "complete" && (
                      <div className="grid gap-1">
                      <button
                        type="button"
                        disabled={!!ocrPageId || saving || !!processingPageId || retrySeconds(ocrFailure[pg.id]?.retryAt ?? 0, ocrTime) > 0}
                        onClick={() => void retryPageOcr(pg)}
                        className="px-2 py-1 rounded border text-[10px]"
                      >
                        {ocrPageId === pg.id
                          ? "Reading page…"
                          : pg.ocrStatus === "not_run"
                            ? "Read with NVIDIA OCR"
                            : "Retry extraction"}
                      </button>
                        {ocrFailure[pg.id] && (
                          <div role="status" className="text-xs text-amber-800">
                            <p>{ocrProblems[ocrFailure[pg.id].code].message}</p>
                            <p>{retryHint(ocrFailure[pg.id], ocrTime)}</p>
                          </div>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setReplaceTargetId(pg.id);
                        document.getElementById("scanner-file-input")?.click();
                      }}
                      className="px-2 py-1 rounded border text-[10px]"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        uploadedFileKeys.current.clear();
                        setScannedPages((p) => removePage(p, pg.id));
                        setPagesConfirmed(false);
                      }}
                      className="px-2 py-1 rounded border border-light-error text-light-error text-[10px]"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {scannedPages.some((p) => p.duplicateWarning) && (
              <div role="status" className="rounded border border-amber-400 bg-amber-50 p-2 text-xs">
                Possible duplicate detected within this student’s scan. No page was removed. Inspect the
                flagged page and decide whether to delete it.
              </div>
            )}
          </div>
        )}
        {cropEditor &&
          (() => {
            const page = scannedPages.find((p) => p.id === cropEditor.pageId);
            if (!page) return null;
            return (
              <Modal label="Correct scanned page" onDismiss={() => setCropEditor(null)} className="!max-w-4xl">
                <div className="max-h-[95vh] w-full max-w-4xl overflow-auto rounded-lg bg-white p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="font-semibold">Correct page {page.pageNumber}</h3>
                    <button type="button" onClick={() => setCropEditor(null)}>
                      Close
                    </button>
                  </div>
                  <p className="mb-2 text-xs">
                    Rotation to apply {cropEditor.rotation}°. Click four page corners clockwise from
                    the top-left. Save to apply the crop.
                  </p>
                  <div className="relative inline-block max-h-[55vh] max-w-full">
                    <img
                      src={page.warpedDataUrl || page.previewDataUrl}
                      onClick={addCropCorner}
                      className="block max-h-[55vh] max-w-full cursor-crosshair object-contain"
                      alt="Image crop preview"
                    />
                    <svg
                      className="pointer-events-none absolute inset-0 h-full w-full"
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                    >
                      <polygon
                        points={cropEditor.corners.map((p) => `${p.x * 100},${p.y * 100}`).join(" ")}
                        fill="rgba(34,197,94,.12)"
                        stroke="#16a34a"
                        strokeWidth=".8"
                      />
                      {cropEditor.corners.map((p, i) => (
                        <circle key={i} cx={p.x * 100} cy={p.y * 100} r="2" fill="#16a34a" />
                      ))}
                    </svg>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCropEditor({
                          ...cropEditor,
                          rotation: ((cropEditor.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                          corners: [],
                        })
                      }
                      className="rounded border px-3 py-2 text-xs"
                    >
                      Rotate clockwise
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCropEditor({
                          ...cropEditor,
                          rotation: ((cropEditor.rotation + 270) % 360) as 0 | 90 | 180 | 270,
                          corners: [],
                        })
                      }
                      className="rounded border px-3 py-2 text-xs"
                    >
                      Rotate counterclockwise
                    </button>
                    <button
                      type="button"
                      onClick={() => setCropEditor({ ...cropEditor, rotation: 180, corners: [] })}
                      className="rounded border px-3 py-2 text-xs"
                    >
                      Rotate 180°
                    </button>
                    {page.detectedCorners && (
                      <button
                        type="button"
                        onClick={() =>
                          setCropEditor({
                            ...cropEditor,
                            corners: page.detectedCorners!.map((p) => ({ ...p })),
                          })
                        }
                        className="rounded border px-3 py-2 text-xs"
                      >
                        Use suggested boundary ({Math.round((page.boundaryConfidence ?? 0) * 100)}%)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setCropEditor({
                          ...cropEditor,
                          rotation: 0,
                          corners: [],
                          brightness: 0,
                          contrast: 1,
                          grayscale: false,
                          sharpen: false,
                        })
                      }
                      className="rounded border px-3 py-2 text-xs"
                    >
                      Reset
                    </button>
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="text-xs">
                      Brightness
                      <input
                        type="range"
                        min="-20"
                        max="20"
                        value={cropEditor.brightness * 100}
                        onChange={(e) =>
                          setCropEditor({ ...cropEditor, brightness: Number(e.target.value) / 100 })
                        }
                        className="w-full"
                      />
                    </label>
                    <label className="text-xs">
                      Contrast
                      <input
                        type="range"
                        min="80"
                        max="125"
                        value={cropEditor.contrast * 100}
                        onChange={(e) =>
                          setCropEditor({ ...cropEditor, contrast: Number(e.target.value) / 100 })
                        }
                        className="w-full"
                      />
                    </label>
                    <label className="text-xs">
                      <input
                        type="checkbox"
                        checked={cropEditor.grayscale}
                        onChange={(e) => setCropEditor({ ...cropEditor, grayscale: e.target.checked })}
                      />{" "}
                      Grayscale
                    </label>
                    <label className="text-xs">
                      <input
                        type="checkbox"
                        checked={cropEditor.sharpen}
                        onChange={(e) => setCropEditor({ ...cropEditor, sharpen: e.target.checked })}
                      />{" "}
                      Mild sharpen
                    </label>
                  </div>
                  <p className="mt-2 text-xs text-amber-800">
                    Original stays unchanged. When rotating and cropping together, select corners on the
                    displayed orientation after saving rotation first.
                  </p>
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setCropEditor(null)}
                      className="rounded border px-4 py-2 text-sm"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={processingPageId === page.id}
                      onClick={() => void saveImageCorrection()}
                      className="rounded bg-light-primary px-4 py-2 text-sm text-white"
                    >
                      {processingPageId === page.id ? "Processing…" : "Save corrected image"}
                    </button>
                  </div>
                </div>
              </Modal>
            );
          })()}
        {answerSegments.length > 0 && (
          <div className="rounded border border-light-outline-variant bg-white p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">Extracted answer segments</h4>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={mergeSelectedSegments}
                  className="rounded border px-2 py-1 text-xs"
                >
                  Merge selected
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveAnswerMappings()}
                  className="rounded bg-light-primary px-3 py-1 text-xs font-semibold text-white"
                >
                  Save mappings
                </button>
              </div>
            </div>
            <div className="space-y-3">
              {answerSegments.map((s) => (
                <div key={s.segmentId} className="rounded border p-2">
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={selectedSegments.includes(s.segmentId)}
                      onChange={(e) =>
                        setSelectedSegments((v) =>
                          e.target.checked ? [...v, s.segmentId] : v.filter((id) => id !== s.segmentId),
                        )
                      }
                    />
                    <span>
                      Page {s.pageNumber} · {s.sectionId || "section?"} Q{s.questionNumber || "?"}
                      {s.subQuestionNumber ? `(${s.subQuestionNumber})` : ""} · confidence{" "}
                      {Math.round(s.confidence * 100)}%
                    </span>
                    <span className="font-semibold text-amber-700">
                      {s.mappingStatus}
                      {s.uncertain ? " · Needs teacher review" : ""}
                    </span>
                  </div>
                  <details className="mb-1 text-xs">
                    <summary>Original OCR transcription</summary>
                    <p className="whitespace-pre-wrap">{s.rawText || "(empty)"}</p>
                  </details>
                  <textarea
                    value={s.text}
                    onChange={(e) =>
                      updateAnswerSegment(s.segmentId, { text: e.target.value, uncertain: true })
                    }
                    rows={2}
                    className="w-full rounded border p-2 text-xs"
                    aria-label="Edit OCR transcription"
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    <select
                      aria-label="Assign approved question"
                      value={s.questionId || ""}
                      onChange={(e) =>
                        updateAnswerSegment(s.segmentId, {
                          questionId: e.target.value || undefined,
                          candidateQuestionIds: e.target.value ? [e.target.value] : [],
                          mappingStatus: e.target.value ? "mapped" : "unmapped",
                          uncertain: false,
                        })
                      }
                      className="max-w-full rounded border p-1 text-xs"
                    >
                      <option value="">Unmapped / ambiguous</option>
                      {currentExam?.questions.map((q) => (
                        <option key={q.id} value={q.id}>
                          Q{q.sourceNumber?.filter(Boolean).join(".") || q.number} ·{" "}
                          {q.prompt.slice(0, 55)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="rounded border p-1 text-xs"
                      disabled={!s.questionId || !s.text.trim()}
                      onClick={() =>
                        updateAnswerSegment(s.segmentId, {
                          uncertain: false,
                          unreadable: false,
                          crossedOut: false,
                          mappingStatus: "mapped",
                        })
                      }
                    >
                      Confirm transcription
                    </button>
                    <button
                      type="button"
                      className="rounded border p-1 text-xs"
                      onClick={() => updateAnswerSegment(s.segmentId, { crossedOut: !s.crossedOut })}
                    >
                      {s.crossedOut ? "Excluded ? restore" : "Exclude region"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateAnswerSegment(s.segmentId, {
                          text: "",
                          crossedOut: false,
                          unreadable: false,
                          uncertain: false,
                          mappingStatus: s.questionId ? "mapped" : "unmapped",
                        });
                      }}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Mark intentional blank
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateAnswerSegment(s.segmentId, { unreadable: true, uncertain: false })
                      }
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Mark unreadable
                    </button>
                    <button
                      type="button"
                      onClick={() => splitSegment(s)}
                      className="rounded border px-2 py-1 text-xs"
                    >
                      Split at line breaks
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Right 5 Cols: Exam, Student Info & Extracted Answers */}
      <section className="lg:col-span-5 bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-4 h-fit">
        <div className="flex flex-col gap-1 border-b border-light-outline-variant pb-3">
          <h3 className="text-base font-semibold text-light-on-surface">
            Student Details &amp; Answers
          </h3>
          <p className="text-xs text-light-on-surface-variant">
            Enter the student&apos;s name and roll number, and check the extracted answers before grading.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-semibold text-light-on-surface-variant">Student Name</label>
            <input
              disabled={
                scannedPages.length > 0 ||
                isScanningFile ||
                cameraActive ||
                !!cameraCaptureFailure ||
                uploadFailures.length > 0 ||
                isGrading
              }
              type="text"
              value={studentName}
              onChange={(e) => setStudentName(e.target.value)}
              placeholder="e.g. Ali Hassan"
              className="px-3 py-1.5 rounded border border-light-outline-variant text-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-semibold text-light-on-surface-variant">Roll Number</label>
            <input
              disabled={
                scannedPages.length > 0 ||
                isScanningFile ||
                cameraActive ||
                !!cameraCaptureFailure ||
                uploadFailures.length > 0 ||
                isGrading
              }
              type="text"
              value={rollNumber}
              onChange={(e) => setRollNumber(e.target.value)}
              placeholder="e.g. R-1042"
              className="px-3 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
            />
          </div>
        </div>

        {scanNotice && (
          <div className="px-3 py-2 rounded bg-light-secondary-container text-light-primary text-xs font-semibold flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{scanNotice}</span>
          </div>
        )}
        {cameraCaptureFailure && (
          <button
            type="button"
            onClick={() => void retryCameraCapture()}
            disabled={isGrading}
            className="self-start rounded bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-950 border border-amber-300"
          >
            Retry captured page upload
          </button>
        )}

        {cameraCaptureFailure && (
          <button onClick={() => setCameraCaptureFailure(null)}>Discard failed capture</button>
        )}
        <div className="flex flex-col gap-3 max-h-[380px] overflow-y-auto pr-1">
          {[
            ...new Set(
              currentExam?.questions.map((q) => q.optionalGroup).filter((g): g is string => !!g) ?? [],
            ),
          ].map((group) => {
            const questions = currentExam?.questions.filter((q) => q.optionalGroup === group) ?? [];
            const choose = questions[0]?.optionalChoose ?? 1;
            const selected = optionalSelections[group] ?? [];
            return (
              <fieldset
                key={group}
                className="rounded border border-light-outline-variant bg-light-secondary-container/40 p-3"
              >
                <legend className="px-1 text-xs font-bold">
                  Optional group {group}: answer any {choose} of {questions.length}
                </legend>
                <p className="text-xs text-light-on-surface-variant">
                  Select exactly {choose}. Answers outside the selected set are excluded from grading.
                </p>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                  {questions.map((q) => (
                    <label key={q.id} className="inline-flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={selected.includes(q.id)}
                        disabled={!selected.includes(q.id) && selected.length >= choose}
                        onChange={(e) =>
                          setOptionalSelections((prev) => ({
                            ...prev,
                            [group]: e.target.checked
                              ? [...(prev[group] ?? []), q.id]
                              : (prev[group] ?? []).filter((id) => id !== q.id),
                          }))
                        }
                      />
                      <span>Q{q.sourceNumber?.filter(Boolean).join(".") || q.number}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
          {currentExam?.questions.map((q) => (
            <div
              key={q.id}
              className="p-3 rounded bg-light-surface border border-light-outline-variant flex flex-col gap-1.5"
            >
              {answerDrafts[q.id] !== undefined && (
                <button
                  className="text-xs underline text-left"
                  onClick={() =>
                    setAnswerDrafts((prev) => {
                      const next = { ...prev };
                      delete next[q.id];
                      return next;
                    })
                  }
                >
                  Manual override active ? restore mapped answer
                </button>
              )}
              <StudentAnswerField
                question={q}
                value={answerDrafts[q.id] ?? confirmation.answers[q.id] ?? ""}
                onChange={value => setAnswerDrafts(prev => ({ ...prev, [q.id]: value }))}
                segments={answerDrafts[q.id] === undefined ? answerSegments.filter(s => s.questionId === q.id) : []}
              />
              {scannedPages.some(page => page.ocrStatus === "failed") && answerDrafts[q.id] === undefined && !confirmation.answers[q.id] && (
                <button type="button" className="ev-secondary self-start"
                  onClick={() => setAnswerDrafts(prev => ({ ...prev, [q.id]: "" }))}>
                  Confirm this answer is blank
                </button>
              )}
            </div>
          ))}
        </div>

        <GradingPanel {...grading} showPipeline={false} />
        {runsError && <p role="alert">Could not load unfinished grading runs.{" "}
          <button type="button" className="underline" onClick={() => setRunsAttempt(n => n + 1)}>Try again</button>
        </p>}
        {unfinished
          .filter((r) => r.id !== grading.progress?.runId)
          .map((r) => (
            <button
              key={r.id}
              className="text-left text-xs font-semibold text-light-primary underline"
              type="button"
              disabled={isGrading}
              onClick={() => {
                stopCamera();
                void grading.run({ mode: "status", runId: r.id });
              }}
            >
              Resume {r.name} &middot; {exams.find((e) => e.id === r.exam_id)?.title}
            </button>
          ))}
        <button
          type="button"
          disabled={isGrading || isScanningFile || saving || !!ocrPageId || !!processingPageId}
          onClick={handleGradeSubmission}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded bg-light-primary text-white hover:bg-light-primary-container font-semibold text-sm shadow-sm disabled:opacity-60"
        >
          {isGrading ? (
            <span>Grading paper...</span>
          ) : (
            <>
              <Send className="w-4 h-4" />
              <span>Grade Paper</span>
            </>
          )}
        </button>

        <div className="flex items-center gap-2 text-[11px] text-light-on-surface-variant bg-light-surface-container-low p-2.5 rounded">
          <CheckCircle2 className="w-4 h-4 text-light-emerald shrink-0" />
          <span>
            Any answer that looks unclear or borderline will be highlighted for your review before
            finalizing.
          </span>
        </div>
      </section>
    </div>
    </div>
  );
}
