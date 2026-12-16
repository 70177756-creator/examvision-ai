"use client";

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
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { QUESTION_TYPE_LABELS } from "@/lib/labels";
import { ScannedPageRecord } from "@/types/exam";

type AutoScanPhase =
  | "IDLE"
  | "WAITING_STEADY"
  | "HOLDING_STEADY"
  | "CAPTURED_WAIT_FLIP";

const SAMPLE_W = 160;
const SAMPLE_H = 120;
const MOTION_STEADY_MAX = 6.8;
const PAGE_FLIP_SPIKE_MIN = 17.5;
const DUPLICATE_DIFF_MIN = 13.0;
const MIN_SHARPNESS_SCORE = 11.5;
const STEADY_REQUIRED_MS = 1000;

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

  const currentExam =
    exams.find((e) => e.id === selectedScannerExamId) || exams[0];

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const prevLumaRef = useRef<Float32Array | null>(null);
  const lastCapturedLumaRef = useRef<Float32Array | null>(null);
  const steadyStartRef = useRef<number | null>(null);
  const waitingForFlipRef = useRef<boolean>(false);
  const busyCapturingRef = useRef<boolean>(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [scanPhase, setScanPhase] = useState<AutoScanPhase>("IDLE");
  const [steadyProgress, setSteadyProgress] = useState<number>(0);
  const [isFrameClear, setIsFrameClear] = useState<boolean>(true);
  const [greenFlashKey, setGreenFlashKey] = useState<number>(0);

  const [scannedPages, setScannedPages] = useState<ScannedPageRecord[]>([]);
  const [studentName, setStudentName] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [answerOcrConf, setAnswerOcrConf] = useState<Record<string, number>>({});
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [quotaAlert, setQuotaAlert] = useState<string | null>(null);
  const [isGrading, setIsGrading] = useState(false);
  const [isScanningFile, setIsScanningFile] = useState(false);

  useEffect(() => {
    if (!currentExam) return;
    const emptyMap: Record<string, string> = {};
    for (const q of currentExam.questions) {
      emptyMap[q.id] = "";
    }
    setAnswerDrafts(emptyMap);
    setAnswerOcrConf({});
    setScanNotice(null);
  }, [currentExam]);

  const applyExtractedAnswers = useCallback(
    (ocr: {
      usedVisionApi?: boolean;
      answersByQuestionId?: Record<
        string,
        { text?: string; selectedOption?: string; ocrConfidence?: number }
      >;
      error?: string;
    } | null) => {
      if (!ocr) return;
      if (ocr.usedVisionApi && ocr.answersByQuestionId) {
        const extracted = ocr.answersByQuestionId;
        setAnswerDrafts((prev) => {
          const next = { ...prev };
          for (const [qId, item] of Object.entries(extracted)) {
            const val =
              item.selectedOption && item.selectedOption !== "BLANK"
                ? item.selectedOption
                : item.text || "";
            if (val) next[qId] = val;
          }
          return next;
        });
        setAnswerOcrConf((prev) => {
          const next = { ...prev };
          for (const [qId, item] of Object.entries(extracted)) {
            if (typeof item.ocrConfidence === "number") {
              next[qId] = item.ocrConfidence;
            }
          }
          return next;
        });
        setScanNotice("Handwritten answers read automatically — review below before grading.");
      } else if (ocr.error) {
        setScanNotice("Page captured — you can type or adjust answers below before grading.");
      }
    },
    []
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
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const startCamera = async (preferredFacing: "environment" | "user" = facingMode) => {
    setCameraError(null);
    stopCamera();
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera access is not supported in this browser.");
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: preferredFacing },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      setScanPhase("WAITING_STEADY");
    } catch {
      setCameraError(
        "Camera permission was blocked or no camera was found. You can still upload photos or PDFs below."
      );
    }
  };

  const captureCurrentVideoFrame = useCallback(
    async (
      mode: "camera-auto" | "camera-manual",
      lumaSnapshot?: Float32Array,
      sharpnessMetric?: number
    ) => {
      const video = videoRef.current;
      const capCanvas = captureCanvasRef.current;
      if (!video || !capCanvas || video.videoWidth === 0 || busyCapturingRef.current) {
        return;
      }
      busyCapturingRef.current = true;
      try {
        capCanvas.width = video.videoWidth;
        capCanvas.height = video.videoHeight;
        const ctx = capCanvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, capCanvas.width, capCanvas.height);
        const dataUrl = capCanvas.toDataURL("image/jpeg", 0.88);

        if (lumaSnapshot) {
          lastCapturedLumaRef.current = new Float32Array(lumaSnapshot);
        }
        waitingForFlipRef.current = true;
        steadyStartRef.current = null;
        setSteadyProgress(0);
        setScanPhase("CAPTURED_WAIT_FLIP");
        setGreenFlashKey((k) => k + 1);

        const nextPageNum = scannedPages.length + 1;
        setScanNotice("Reading handwritten answers from page...");
        const res = await fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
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
            data.error ||
              "Daily free scan quota reached. Upgrade your plan to keep scanning."
          );
          setScanNotice(null);
          stopCamera();
          notify("Free daily scan limit reached — tap Upgrade Plan to continue.");
          return;
        }
        if (res.ok) {
          setQuotaAlert(null);
          if (data.quota) setQuota(data.quota);
          if (data.pages?.length) {
            setScannedPages((prev) => [
              ...prev,
              ...data.pages.map((p: ScannedPageRecord, i: number) => ({
                ...p,
                pageNumber: prev.length + i + 1,
              })),
            ]);
          }
          applyExtractedAnswers(data.ocr);
          notify(`Page #${nextPageNum} captured — flip to the next page or grade now.`);
        }
      } finally {
        busyCapturingRef.current = false;
      }
    },
    [applyExtractedAnswers, currentExam?.id, notify, scannedPages.length, setQuota, stopCamera]
  );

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
      const rgba = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
      const currLuma = new Float32Array(SAMPLE_W * SAMPLE_H);

      for (let i = 0, p = 0; i < currLuma.length; i++, p += 4) {
        currLuma[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      }

      let motionDiff = 0;
      if (prevLumaRef.current) {
        let sumDiff = 0;
        for (let i = 0; i < currLuma.length; i++) {
          sumDiff += Math.abs(currLuma[i] - prevLumaRef.current[i]);
        }
        motionDiff = sumDiff / currLuma.length;
      }
      prevLumaRef.current = currLuma;

      let lapSum = 0;
      let lapCount = 0;
      const xStart = Math.floor(SAMPLE_W * 0.15);
      const xEnd = Math.floor(SAMPLE_W * 0.85);
      const yStart = Math.floor(SAMPLE_H * 0.15);
      const yEnd = Math.floor(SAMPLE_H * 0.85);

      for (let y = yStart; y < yEnd; y++) {
        for (let x = xStart; x < xEnd; x++) {
          const idx = y * SAMPLE_W + x;
          const lap = Math.abs(
            4 * currLuma[idx] -
              currLuma[idx - 1] -
              currLuma[idx + 1] -
              currLuma[idx - SAMPLE_W] -
              currLuma[idx + SAMPLE_W]
          );
          lapSum += lap;
          lapCount++;
        }
      }
      const sharpness = lapCount > 0 ? lapSum / lapCount : 0;
      const steady = motionDiff <= MOTION_STEADY_MAX;
      const clear = sharpness >= MIN_SHARPNESS_SCORE;
      setIsFrameClear(steady && clear);

      if (!autoCaptureEnabled || busyCapturingRef.current) return;

      if (waitingForFlipRef.current) {
        let diffFromLastCapture = 999;
        if (lastCapturedLumaRef.current) {
          let s = 0;
          for (let i = 0; i < currLuma.length; i++) {
            s += Math.abs(currLuma[i] - lastCapturedLumaRef.current[i]);
          }
          diffFromLastCapture = s / currLuma.length;
        }
        if (
          motionDiff >= PAGE_FLIP_SPIKE_MIN ||
          diffFromLastCapture >= DUPLICATE_DIFF_MIN
        ) {
          waitingForFlipRef.current = false;
          steadyStartRef.current = null;
          setScanPhase("WAITING_STEADY");
        }
        return;
      }

      if (steady && clear) {
        const now = performance.now();
        if (steadyStartRef.current === null) {
          steadyStartRef.current = now;
        }
        const elapsed = now - steadyStartRef.current;
        const pct = Math.min(100, Math.round((elapsed / STEADY_REQUIRED_MS) * 100));
        setSteadyProgress(pct);
        setScanPhase("HOLDING_STEADY");

        if (elapsed >= STEADY_REQUIRED_MS) {
          captureCurrentVideoFrame("camera-auto", currLuma, sharpness);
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
    setIsScanningFile(true);
    setScanNotice("Reading answers from uploaded sheet...");
    try {
      let addedCount = 0;
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", file);
        if (currentExam?.id) fd.append("examId", currentExam.id);
        const res = await fetch("/api/scan", { method: "POST", body: fd });
        const data = await res.json();
        if (res.status === 402 || data.quotaExceeded) {
          if (data.quota) setQuota(data.quota);
          setQuotaAlert(
            data.error ||
              "Daily free scan quota reached. Upgrade your plan to keep scanning."
          );
          setScanNotice(null);
          notify("Free daily scan limit reached — tap Upgrade Plan to continue.");
          break;
        }
        if (res.ok) {
          setQuotaAlert(null);
          if (data.quota) setQuota(data.quota);
          if (data.pages?.length) {
            addedCount += data.pages.length;
            setScannedPages((prev) => [
              ...prev,
              ...data.pages.map((p: ScannedPageRecord, idx: number) => ({
                ...p,
                pageNumber: prev.length + idx + 1,
              })),
            ]);
            setGreenFlashKey((k) => k + 1);
          }
          applyExtractedAnswers(data.ocr);
        }
      }
      if (addedCount > 0) notify(`Added ${addedCount} page(s).`);
    } finally {
      setIsScanningFile(false);
      e.target.value = "";
    }
  };

  const handleGradeSubmission = async () => {
    if (!currentExam) return;
    if (!studentName.trim() || !rollNumber.trim()) {
      notify("Please enter both the Student Name and Roll Number.");
      return;
    }
    setIsGrading(true);
    try {
      const answersPayload: Record<
        string,
        { text: string; selectedOption?: string; ocrConfidence?: number }
      > = {};
      for (const q of currentExam.questions) {
        const val = answerDrafts[q.id] ?? "";
        const qConf = answerOcrConf[q.id];
        answersPayload[q.id] =
          q.type === "MCQ"
            ? { text: val, selectedOption: val, ocrConfidence: qConf }
            : { text: val, ocrConfidence: qConf };
      }

      const res = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          examId: currentExam.id,
          studentName: studentName.trim(),
          rollNumber: rollNumber.trim(),
          scannedPages,
          answers: answersPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || "Could not grade this paper. Please try again.");
        return;
      }
      addSubmissionLocal(data.submission);
      setSelectedReviewId(data.submission.id);
      setScannedPages([]);
      setStudentName("");
      setRollNumber("");
      notify(
        `Graded ${data.submission.studentName}: ${data.submission.totalAwarded}/${data.submission.totalMax} marks.`
      );
      setActiveSection("grading-review");
    } finally {
      setIsGrading(false);
    }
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
            ExamVision AI needs to know your questions and marking points so it can read
            and grade each student&apos;s answer sheet accurately.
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
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left 7 Cols: Camera Viewfinder + Photo/PDF Upload */}
      <section className="lg:col-span-7 flex flex-col gap-4">
        {quotaAlert && (
          <div className="bg-amber-50 border border-amber-300 rounded-md p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 shadow-xs">
            <div className="flex flex-col gap-0.5 max-w-md">
              <strong className="text-sm">Scan Limit Reached</strong>
              <span>{quotaAlert}</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveSection("pricing")}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-light-primary text-white hover:bg-light-primary-container font-semibold text-xs shadow-xs"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>Upgrade Plan ($10/mo)</span>
            </button>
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
                if (cameraActive) startCamera(next);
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
                onClick={() => setActiveSection("pricing")}
                className="px-2.5 py-1 rounded-full bg-light-secondary-container text-light-primary font-mono text-[11px] font-bold tabular-nums hover:opacity-90"
                title="Remaining page scan quota"
              >
                {quota.remaining}/{quota.limit} left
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
                Press <strong>Start Camera</strong> and hold each page steady inside the
                frame for 1 second. It captures automatically, avoids duplicates, and waits
                for you to flip to the next page.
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
                <span className="font-semibold">
                  {isFrameClear ? "Page steady & clear" : "Hold page steady in good light"}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {scanPhase === "HOLDING_STEADY" && (
                  <span className="text-emerald-300 font-semibold">
                    Capturing... {steadyProgress}%
                  </span>
                )}
                {scanPhase === "CAPTURED_WAIT_FLIP" && (
                  <span className="text-sky-300 font-semibold">
                    ✓ Captured — flip to next page
                  </span>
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
              type="file"
              accept="image/*,.pdf,application/pdf"
              multiple
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
        </div>

        {/* Captured Pages Strip */}
        {scannedPages.length > 0 && (
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 shadow-sm flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant">
                Scanned Pages ({scannedPages.length})
              </h4>
              <button
                type="button"
                onClick={() => setScannedPages([])}
                className="text-xs text-light-error font-semibold hover:underline inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Pages</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {scannedPages.map((pg) => (
                <div
                  key={pg.id}
                  className="border border-light-outline-variant rounded p-2 bg-light-surface flex flex-col gap-1.5"
                >
                  <img
                    src={pg.warpedDataUrl || pg.previewDataUrl}
                    alt={`Page ${pg.pageNumber}`}
                    className="w-full h-28 object-contain bg-slate-900/5 rounded"
                  />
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
            Choose the exam, enter the student&apos;s name and roll number, and review the
            extracted answers before grading.
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-light-on-surface-variant">
            Exam
          </label>
          <select
            value={currentExam?.id || ""}
            onChange={(e) => setSelectedScannerExamId(e.target.value)}
            className="px-3 py-2 rounded border border-light-outline-variant text-sm font-semibold bg-light-surface-container-low"
          >
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title} ({ex.totalMarks} marks)
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-semibold text-light-on-surface-variant">
              Student Name
            </label>
            <input
              type="text"
              value={studentName}
              onChange={(e) => setStudentName(e.target.value)}
              placeholder="e.g. Ali Hassan"
              className="px-3 py-1.5 rounded border border-light-outline-variant text-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-semibold text-light-on-surface-variant">
              Roll Number
            </label>
            <input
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

        <div className="flex flex-col gap-3 max-h-[380px] overflow-y-auto pr-1">
          {currentExam?.questions.map((q) => (
            <div
              key={q.id}
              className="p-3 rounded bg-light-surface border border-light-outline-variant flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>
                  Q{q.number} · {QUESTION_TYPE_LABELS[q.type]}
                </span>
                <span className="font-mono text-light-primary">{q.maxMarks} marks</span>
              </div>
              <p className="text-xs text-light-on-surface-variant line-clamp-2">
                {q.prompt || "No question text entered"}
              </p>
              {q.type === "MCQ" ? (
                <select
                  value={answerDrafts[q.id] || ""}
                  onChange={(e) =>
                    setAnswerDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                  }
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-xs font-semibold bg-white"
                >
                  <option value="">-- Select student&apos;s marked option --</option>
                  <option value="A">Option A</option>
                  <option value="B">Option B</option>
                  <option value="C">Option C</option>
                  <option value="D">Option D</option>
                  <option value="AMBIGUOUS">Unclear / Multiple options marked</option>
                </select>
              ) : (
                <textarea
                  rows={2}
                  value={answerDrafts[q.id] ?? ""}
                  onChange={(e) =>
                    setAnswerDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                  }
                  placeholder="Scan a page to fill automatically, or type the student's answer..."
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-xs bg-white font-body"
                />
              )}
            </div>
          ))}
        </div>

        <button
          type="button"
          disabled={isGrading}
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
            Any answer that looks unclear or borderline will be highlighted for your
            review before finalizing.
          </span>
        </div>
      </section>
    </div>
  );
}
