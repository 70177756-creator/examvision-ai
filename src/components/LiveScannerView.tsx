"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  CheckCircle2,
  FileUp,
  Flag,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { ScannedPageRecord } from "@/types/exam";

type AutoScanPhase =
  | "IDLE"
  | "WAITING_STEADY"
  | "HOLDING_STEADY"
  | "CAPTURED_WAIT_FLIP";

const SAMPLE_W = 160;
const SAMPLE_H = 120;
const MOTION_STEADY_MAX = 6.8;      // Mean pixel diff [0..255] below which hand/page is steady
const PAGE_FLIP_SPIKE_MIN = 17.5;   // Motion spike indicating teacher flipped to next page
const DUPLICATE_DIFF_MIN = 13.0;    // Structural diff vs last captured frame to block duplicates
const MIN_SHARPNESS_SCORE = 11.5;   // 2D Laplacian gradient threshold on downsampled buffer
const STEADY_REQUIRED_MS = 1000;    // ~1.0 second steady hold before auto-capture

export function LiveScannerView() {
  const {
    exams,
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
  const [liveMotionDiff, setLiveMotionDiff] = useState<number>(0);
  const [liveSharpness, setLiveSharpness] = useState<number>(0);
  const [greenFlashKey, setGreenFlashKey] = useState<number>(0);

  const [scannedPages, setScannedPages] = useState<ScannedPageRecord[]>([]);
  const [studentName, setStudentName] = useState("Omar Raza");
  const [rollNumber, setRollNumber] = useState("BISE-LHR-2049");
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [answerOcrConf, setAnswerOcrConf] = useState<Record<string, number>>({});
  const [ocrStatusBadge, setOcrStatusBadge] = useState<string | null>(null);
  const [isGrading, setIsGrading] = useState(false);
  const [isScanningFile, setIsScanningFile] = useState(false);

  // Start with empty answer boxes so real NVIDIA Vision OCR populates them from scanned handwriting
  useEffect(() => {
    if (!currentExam) return;
    const emptyMap: Record<string, string> = {};
    for (const q of currentExam.questions) {
      emptyMap[q.id] = "";
    }
    setAnswerDrafts(emptyMap);
    setAnswerOcrConf({});
    setOcrStatusBadge(null);
  }, [currentExam]);

  const applyVisionOcrOutput = useCallback(
    (ocr: {
      usedVisionApi?: boolean;
      provider?: string;
      model?: string;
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
            const val = item.selectedOption && item.selectedOption !== "BLANK"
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
        setOcrStatusBadge(`NVIDIA Vision OCR (${ocr.model})`);
      } else if (ocr.error) {
        setOcrStatusBadge(`OCR notice: ${ocr.error}`);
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
        throw new Error("Browser does not support navigator.mediaDevices.getUserMedia.");
      }
      let stream: MediaStream;
      try {
        // Rear camera default ("environment") for mobile scanning
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: preferredFacing },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
      } catch {
        // Fallback to any available webcam on desktop/laptop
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
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? `${err.message} — Use Image/PDF upload or Load Sample Pakistani BISE Sheet below.`
          : "Camera permission denied or no camera hardware detected."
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
        setOcrStatusBadge("Reading handwriting via NVIDIA Vision OCR...");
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
        if (res.ok) {
          const data = await res.json();
          if (data.pages?.length) {
            setScannedPages((prev) => [
              ...prev,
              ...data.pages.map((p: ScannedPageRecord, i: number) => ({
                ...p,
                pageNumber: prev.length + i + 1,
              })),
            ]);
          }
          applyVisionOcrOutput(data.ocr);
          notify(
            data.ocr?.usedVisionApi
              ? `Captured Page #${nextPageNum} & transcribed handwriting via NVIDIA Vision OCR!`
              : `Captured Page #${nextPageNum} — flip page to continue scanning!`
          );
        }
      } finally {
        busyCapturingRef.current = false;
      }
    },
    [applyVisionOcrOutput, currentExam?.id, notify, scannedPages.length]
  );

  // Client-Side Frame-Diff Motion & 2D Laplacian Sharpness Stability Loop (~10 FPS)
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

      // 1. Frame-to-frame pixel motion diff
      let motionDiff = 0;
      if (prevLumaRef.current) {
        let sumDiff = 0;
        for (let i = 0; i < currLuma.length; i++) {
          sumDiff += Math.abs(currLuma[i] - prevLumaRef.current[i]);
        }
        motionDiff = sumDiff / currLuma.length;
      }
      prevLumaRef.current = currLuma;

      // 2. 2D Discrete Laplacian sharpness inside central 70% page ROI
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

      setLiveMotionDiff(Number(motionDiff.toFixed(1)));
      setLiveSharpness(Number(sharpness.toFixed(1)));

      if (!autoCaptureEnabled || busyCapturingRef.current) return;

      // 3. Anti-duplicate Page-Flip Lock: wait until teacher actually flips page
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

      // 4. Hold-Steady ~1.0 Second Timer
      const isSteadyAndSharp =
        motionDiff <= MOTION_STEADY_MAX && sharpness >= MIN_SHARPNESS_SCORE;

      if (isSteadyAndSharp) {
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
    setOcrStatusBadge("Reading uploaded sheet via NVIDIA Vision OCR...");
    try {
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", file);
        if (currentExam?.id) fd.append("examId", currentExam.id);
        const res = await fetch("/api/scan", { method: "POST", body: fd });
        if (res.ok) {
          const data = await res.json();
          if (data.pages?.length) {
            setScannedPages((prev) => [
              ...prev,
              ...data.pages.map((p: ScannedPageRecord, idx: number) => ({
                ...p,
                pageNumber: prev.length + idx + 1,
              })),
            ]);
            setGreenFlashKey((k) => k + 1);
          }
          applyVisionOcrOutput(data.ocr);
        }
      }
      notify(`Processed ${files.length} uploaded file(s) via OpenCV + NVIDIA Vision OCR.`);
    } finally {
      setIsScanningFile(false);
      e.target.value = "";
    }
  };

  const handleLoadSampleBiseSheet = async (blurrySample = false) => {
    setIsScanningFile(true);
    setOcrStatusBadge("Extracting real exam sheet via NVIDIA Vision OCR...");
    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          examId: currentExam?.id,
          loadSampleBise: true,
          blurrySample,
          pageNumber: scannedPages.length + 1,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.pages?.length) {
          setScannedPages((prev) => [
            ...prev,
            ...data.pages.map((p: ScannedPageRecord, idx: number) => ({
              ...p,
              pageNumber: prev.length + idx + 1,
            })),
          ]);
          setGreenFlashKey((k) => k + 1);
        }
        applyVisionOcrOutput(data.ocr);
        notify(
          data.ocr?.usedVisionApi
            ? "Scanned real sheet & extracted answers via NVIDIA Vision OCR!"
            : "Scanned real exam sheet via OpenCV quality gate."
        );
      }
    } finally {
      setIsScanningFile(false);
    }
  };

  const handleGradeSubmission = async () => {
    if (!currentExam) return;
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
      if (res.ok) {
        const data = await res.json();
        addSubmissionLocal(data.submission);
        setSelectedReviewId(data.submission.id);
        notify(
          `Graded ${data.submission.studentName}: ${data.submission.totalAwarded}/${data.submission.totalMax} (${
            data.submission.needsHumanReview
              ? "Flagged <80% -> Needs Review"
              : "AI Verified >=80%"
          })`
        );
        setActiveSection("grading-review");
      }
    } finally {
      setIsGrading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left 7 Cols: Continuous Camera Viewfinder + Stability/Sharpness HUD */}
      <section className="lg:col-span-7 flex flex-col gap-4">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {!cameraActive ? (
              <button
                type="button"
                onClick={() => startCamera(facingMode)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded bg-light-primary text-white hover:bg-light-primary-container text-sm font-semibold shadow-sm"
              >
                <Camera className="w-4 h-4" />
                <span>Start Rear Camera</span>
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
              <span>{facingMode === "environment" ? "Rear Cam" : "Front Cam"}</span>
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
              <span>Auto-Capture (~1s Steady)</span>
            </label>
            <span className="px-3 py-1 rounded-full bg-sidebar text-white font-mono text-xs font-bold">
              Pages: {scannedPages.length}
            </span>
          </div>
        </div>

        {/* Camera Viewport with Green Capture Flash & Stability Progress Ring */}
        <div className="relative rounded-md overflow-hidden bg-slate-950 aspect-[4/3] border-2 border-slate-800 shadow-md flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`w-full h-full object-cover ${cameraActive ? "block" : "hidden"}`}
          />

          {/* Offscreen canvases for 160x120 motion/sharpness diff & full-res snapshot */}
          <canvas ref={analysisCanvasRef} className="hidden" />
          <canvas ref={captureCanvasRef} className="hidden" />

          {/* Page Alignment Guides + Animated Laser */}
          {cameraActive && (
            <div className="pointer-events-none absolute inset-6 border-2 border-dashed border-sky-400/75 rounded-md">
              <div className="absolute left-0 right-0 h-0.5 bg-cyan-400/80 shadow-[0_0_10px_#22d3ee] animate-scan-laser" />
            </div>
          )}

          {/* Green Capture Flash Overlay */}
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

          {/* Placeholder when camera is off */}
          {!cameraActive && (
            <div className="p-6 text-center max-w-md flex flex-col items-center gap-3 text-slate-300">
              <img
                src="/logo-256.png"
                alt="Scanner Lens"
                className="w-16 h-16 object-contain opacity-90"
              />
              <h3 className="font-headline text-base font-semibold text-white">
                Continuous Page-Flip Auto-Scanner
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Start the rear camera and hold each exam page steady for ~1 second.
                Canvas frame-diff &amp; Laplacian sharpness checks auto-capture without
                duplicates and wait for the next page flip.
              </p>
              {cameraError && (
                <p className="text-xs text-amber-300 bg-amber-950/60 border border-amber-700/60 rounded px-3 py-2">
                  {cameraError}
                </p>
              )}
            </div>
          )}

          {/* Live HUD Bottom Bar */}
          {cameraActive && (
            <div className="absolute bottom-3 left-3 right-3 bg-slate-950/85 backdrop-blur px-3.5 py-2.5 rounded-md border border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs text-white">
              <div className="flex items-center gap-3 font-mono">
                <span>
                  Motion:{" "}
                  <strong
                    className={
                      liveMotionDiff <= MOTION_STEADY_MAX
                        ? "text-emerald-400"
                        : "text-amber-300"
                    }
                  >
                    {liveMotionDiff}
                  </strong>
                </span>
                <span>
                  Sharpness:{" "}
                  <strong
                    className={
                      liveSharpness >= MIN_SHARPNESS_SCORE
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }
                  >
                    {liveSharpness}
                  </strong>
                </span>
              </div>

              <div className="flex items-center gap-2">
                {scanPhase === "HOLDING_STEADY" && (
                  <span className="text-emerald-300 font-semibold">
                    Holding Steady... {steadyProgress}%
                  </span>
                )}
                {scanPhase === "CAPTURED_WAIT_FLIP" && (
                  <span className="text-sky-300 font-semibold">
                    ✓ Captured — Waiting for Page Flip...
                  </span>
                )}
                {scanPhase === "WAITING_STEADY" && (
                  <span className="text-slate-300">Align page &amp; hold steady</span>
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

        {/* Fallback Manual Image/PDF Upload + 1-Click Pakistani BISE Sample Sheets */}
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 px-4 py-2 rounded border border-light-primary text-light-primary hover:bg-light-surface-container-low text-xs sm:text-sm font-semibold cursor-pointer">
            <FileUp className="w-4 h-4" />
            <span>{isScanningFile ? "Scanning..." : "Upload Image / PDF Fallback"}</span>
            <input
              type="file"
              accept="image/*,.pdf,application/pdf"
              multiple
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isScanningFile}
              onClick={() => handleLoadSampleBiseSheet(false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-light-secondary-container text-light-primary hover:bg-blue-100 text-xs font-semibold"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Demo: Crisp Pakistani BISE Sheet</span>
            </button>
            <button
              type="button"
              disabled={isScanningFile}
              onClick={() => handleLoadSampleBiseSheet(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-light-amber-container text-light-on-amber-container hover:opacity-90 text-xs font-semibold"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>Demo: Blurry Sheet (&lt;80% Gate)</span>
            </button>
          </div>
        </div>

        {/* Captured Pages Strip */}
        {scannedPages.length > 0 && (
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 shadow-sm flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant">
                Captured &amp; OpenCV-Warped Pages ({scannedPages.length})
              </h4>
              <button
                type="button"
                onClick={() => setScannedPages([])}
                className="text-xs text-light-error font-semibold hover:underline inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Batch</span>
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
                      className={`px-1.5 py-0.5 rounded font-mono ${
                        pg.needsHumanReview
                          ? "bg-light-amber-container text-light-on-amber-container"
                          : "bg-light-emerald-container text-light-on-emerald-container"
                      }`}
                    >
                      {Math.round(pg.confidence * 100)}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Right 5 Cols: Target Exam, Candidate Info & Extracted OCR Submission */}
      <section className="lg:col-span-5 bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-4 h-fit">
        <div className="flex flex-col gap-1 border-b border-light-outline-variant pb-3">
          <h3 className="text-base font-semibold text-light-on-surface">
            Run AI Grading Pipeline (`/api/grade`)
          </h3>
          <p className="text-xs text-light-on-surface-variant">
            Routes MCQ, Fill-in-the-blank, Short Answer, and Symbolic Math responses
            through our FastAPI OpenCV/Sentence-Transformer/SymPy service.
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs font-semibold text-light-on-surface-variant">
            Target Exam Blueprint
          </label>
          <select
            value={currentExam?.id || ""}
            onChange={(e) => setSelectedScannerExamId(e.target.value)}
            className="px-3 py-2 rounded border border-light-outline-variant text-sm font-semibold bg-light-surface-container-low"
          >
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title} ({ex.totalMarks} pts)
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
              className="px-3 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
            />
          </div>
        </div>

        {/* Extracted NVIDIA Vision OCR Responses per Question */}
        {ocrStatusBadge && (
          <div className="px-3 py-2 rounded bg-light-secondary-container text-light-primary text-xs font-semibold flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{ocrStatusBadge}</span>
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
                  Q{q.number} · {q.type}
                </span>
                <div className="flex items-center gap-2">
                  {answerOcrConf[q.id] !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                        answerOcrConf[q.id] < 0.8
                          ? "bg-light-amber-container text-light-on-amber-container"
                          : "bg-light-emerald-container text-light-on-emerald-container"
                      }`}
                    >
                      OCR {Math.round(answerOcrConf[q.id] * 100)}%
                    </span>
                  )}
                  <span className="font-mono text-light-primary">{q.maxMarks} pts</span>
                </div>
              </div>
              <p className="text-xs text-light-on-surface-variant line-clamp-2">
                {q.prompt}
              </p>
              {q.type === "MCQ" ? (
                <select
                  value={answerDrafts[q.id] || ""}
                  onChange={(e) =>
                    setAnswerDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                  }
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-xs font-semibold bg-white"
                >
                  <option value="">-- Waiting for Vision OCR / Select --</option>
                  <option value="A">Bubbled: A</option>
                  <option value="B">Bubbled: B</option>
                  <option value="C">Bubbled: C</option>
                  <option value="D">Bubbled: D</option>
                  <option value="AMBIGUOUS">Double-Bubbled / Ambiguous (&lt;80%)</option>
                </select>
              ) : (
                <textarea
                  rows={2}
                  value={answerDrafts[q.id] ?? ""}
                  onChange={(e) =>
                    setAnswerDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                  }
                  placeholder="Scan a handwritten sheet to auto-extract via NVIDIA Vision OCR..."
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
            <span>Grading via FastAPI ML Pipeline...</span>
          ) : (
            <>
              <Send className="w-4 h-4" />
              <span>Grade Paper &amp; Route Confidence &lt; 80%</span>
            </>
          )}
        </button>

        <div className="flex items-center gap-2 text-[11px] text-light-on-surface-variant bg-light-surface-container-low p-2.5 rounded">
          <CheckCircle2 className="w-4 h-4 text-light-emerald shrink-0" />
          <span>
            Items with confidence &lt; 80% automatically open in the{" "}
            <strong>Needs Review</strong> queue.
          </span>
        </div>
      </section>
    </div>
  );
}
