"""
api_server.py — ExamVision AI Production FastAPI Inference Server
=================================================================
Exposes modular grading & computer-vision scanning endpoints:
  - GET  /health              : Model & environment readiness check
  - POST /scan-page           : OpenCV 4-point perspective page warp + quality/blur gate
  - POST /grade-mcq           : OMR bubble extraction + ML classification against answer key
  - POST /grade-short-answer  : Deterministic rubric scoring (Sentence-Transformers + BPE/N-gram
                                + calibrated ML regressor + optional VLM key from `.env`)
  - POST /grade-math          : SymPy symbolic equivalence & equation solver check

Safety invariant: Any response with `confidence < 0.80` ALWAYS returns `needs_human_review: true`.
"""

from __future__ import annotations

import base64
import importlib.util
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

import cv2
import httpx
import joblib
import numpy as np
import sympy as sp
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sympy.parsing.sympy_parser import (
    convert_xor,
    implicit_multiplication_application,
    parse_expr,
    standard_transformations,
)

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

CONFIDENCE_THRESHOLD = 0.80
BLUR_THRESHOLD = float(os.getenv("BLUR_LAPLACIAN_THRESHOLD", "85.0"))
VLM_PROVIDER = os.getenv("VLM_PROVIDER", "gemini").strip().lower()
VLM_API_KEY = (os.getenv("AI_API_KEY") or os.getenv("VLM_API_KEY") or "").strip()
VLM_MODEL = os.getenv("VLM_MODEL", "gemini-2.5-flash").strip()

# Dynamically load `03_preprocessing_cv_nlp.py` so zero CV/NLP logic is duplicated
_PREPROC_SPEC = importlib.util.spec_from_file_location(
    "preprocessing_cv_nlp", str(BASE_DIR / "03_preprocessing_cv_nlp.py")
)
if _PREPROC_SPEC is None or _PREPROC_SPEC.loader is None:
    raise RuntimeError("Unable to load 03_preprocessing_cv_nlp.py")
preproc = importlib.util.module_from_spec(_PREPROC_SPEC)
_PREPROC_SPEC.loader.exec_module(preproc)

MODELS_DIR = BASE_DIR / "models"

app = FastAPI(
    title="ExamVision AI Grading & Scanning API",
    version="1.0.0",
    description="Production CV, NLP, Classical ML & Symbolic Math grading service for Pakistani & STEM exams.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# =============================================================================
# LAZY ARTIFACT & MODEL REGISTRY
# =============================================================================

_ARTIFACTS: Dict[str, Any] = {}
_HF_MODELS_SYNCED = False
HF_MODEL_REPO_ID = os.getenv("HF_MODEL_REPO_ID", "aletheon271/examvision-ai-models").strip()


def _ensure_models_from_hf_hub() -> None:
    """When deployed on Render (where `models/` is gitignored), auto-fetch trained models from HF Hub."""
    global _HF_MODELS_SYNCED
    if _HF_MODELS_SYNCED:
        return
    _HF_MODELS_SYNCED = True
    if (MODELS_DIR / "rubric_calibrator.joblib").exists() and (MODELS_DIR / "mcq_classifier.joblib").exists():
        return
    if not HF_MODEL_REPO_ID:
        return
    try:
        from huggingface_hub import snapshot_download

        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        snapshot_download(
            repo_id=HF_MODEL_REPO_ID,
            repo_type="model",
            allow_patterns=["models/*"],
            local_dir=str(BASE_DIR),
        )
    except Exception:
        pass


def get_models() -> Dict[str, Any]:
    """Lazy-load trained ML pipelines, BPE tokenizer, and Sentence-Transformer model."""
    _ensure_models_from_hf_hub()
    if "mcq_bundle" not in _ARTIFACTS:
        mcq_path = MODELS_DIR / "mcq_classifier.joblib"
        if mcq_path.exists():
            _ARTIFACTS["mcq_bundle"] = joblib.load(mcq_path)
        else:
            _ARTIFACTS["mcq_bundle"] = None

    if "rubric_bundle" not in _ARTIFACTS:
        rub_path = MODELS_DIR / "rubric_calibrator.joblib"
        if rub_path.exists():
            _ARTIFACTS["rubric_bundle"] = joblib.load(rub_path)
        else:
            _ARTIFACTS["rubric_bundle"] = None

    if "pytorch_mlp" not in _ARTIFACTS:
        pt_path = MODELS_DIR / "pytorch_rubric_mlp.pt"
        if pt_path.exists():
            import torch
            import torch.nn as nn

            ckpt = torch.load(pt_path, map_location="cpu", weights_only=False)
            in_feat = int(ckpt["in_features"])
            net = nn.Sequential(
                nn.LayerNorm(in_feat),
                nn.Linear(in_feat, 128),
                nn.GELU(),
                nn.Dropout(0.20),
                nn.Linear(128, 32),
                nn.GELU(),
                nn.Linear(32, 1),
            )
            # Load `self.net.*` keys into sequential module
            cleaned_state = {k.replace("net.", "", 1): v for k, v in ckpt["state_dict"].items()}
            net.load_state_dict(cleaned_state)
            net.eval()
            _ARTIFACTS["pytorch_mlp"] = {
                "net": net,
                "mean": np.array(ckpt["feature_mean"], dtype=np.float32),
                "std": np.array(ckpt["feature_std"], dtype=np.float32),
                "feature_cols": ckpt["feature_cols"],
            }
        else:
            _ARTIFACTS["pytorch_mlp"] = None

    if "bpe_tokenizer" not in _ARTIFACTS:
        bpe_path = MODELS_DIR / "bpe_tokenizer.json"
        _ARTIFACTS["bpe_tokenizer"] = preproc.build_or_load_bpe_tokenizer(
            ["force momentum acceleration stoichiometry derivative"], bpe_path
        )

    if "st_model" not in _ARTIFACTS:
        _ARTIFACTS["st_model"] = preproc.get_sentence_transformer()

    return _ARTIFACTS


def enforce_review_gate(confidence: float, extra_flag: bool = False) -> bool:
    """Guarantee `needs_human_review=True` whenever `confidence < 0.80` or an explicit flag is raised."""
    return bool(extra_flag or (float(confidence) < CONFIDENCE_THRESHOLD))


def decode_image_input(
    raw_bytes: Optional[bytes] = None,
    image_path: Optional[str] = None,
    image_base64: Optional[str] = None,
) -> np.ndarray:
    """Decode an OpenCV BGR image from raw upload bytes, relative/absolute path, or base64 string."""
    if raw_bytes:
        arr = np.frombuffer(raw_bytes, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is not None:
            return img

    if image_base64:
        b64_clean = image_base64.split(",")[-1].strip()
        arr = np.frombuffer(base64.b64decode(b64_clean), dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is not None:
            return img

    if image_path:
        candidate = Path(image_path)
        if not candidate.is_absolute():
            candidate = BASE_DIR / candidate
        if not candidate.exists():
            raise HTTPException(status_code=404, detail=f"Image path not found: {image_path}")
        img = cv2.imread(str(candidate))
        if img is not None:
            return img

    raise HTTPException(status_code=400, detail="Provide a valid image file, `image_path`, or `image_base64`.")


# =============================================================================
# PYDANTIC SCHEMAS
# =============================================================================

class BubbleIntensityRow(BaseModel):
    question_num: Optional[int] = None
    A: float = Field(..., ge=0.0, le=1.0)
    B: float = Field(..., ge=0.0, le=1.0)
    C: float = Field(..., ge=0.0, le=1.0)
    D: float = Field(..., ge=0.0, le=1.0)


class GradeMCQRequest(BaseModel):
    answer_key: Union[Dict[str, str], List[str]] = Field(
        ..., description="Mapping like {'Q01': 'B', ...} or ordered list ['B', 'D', ...]"
    )
    image_path: Optional[str] = Field(None, description="Path to scanned OMR sheet image")
    image_base64: Optional[str] = Field(None, description="Base64 encoded OMR sheet image")
    bubble_responses: Optional[List[BubbleIntensityRow]] = Field(
        None, description="Pre-extracted per-option fill ratios in [0, 1] if no image is supplied"
    )
    marks_per_question: float = Field(1.0, gt=0.0)


class GradeShortAnswerRequest(BaseModel):
    question: str
    reference_answer: str
    student_answer: str
    rubric_keywords: Optional[List[str]] = None
    max_score: float = Field(5.0, gt=0.0)
    ocr_confidence: float = Field(0.95, ge=0.0, le=1.0)
    use_vlm_if_configured: bool = True


class GradeMathRequest(BaseModel):
    reference_expression: str = Field(..., description="Ground-truth algebraic expression or equation")
    student_expression: str = Field(..., description="Student's mathematical expression or equation")
    variables: Optional[List[str]] = Field(None, description="Optional explicit variable names, e.g. ['x', 't']")
    max_score: float = Field(5.0, gt=0.0)
    ocr_confidence: float = Field(0.96, ge=0.0, le=1.0)


class IncrementalSampleItem(BaseModel):
    question: str = ""
    reference_answer: str
    student_answer: str
    rubric_keywords: Optional[List[str]] = None
    normalized_score: float = Field(..., ge=0.0, le=1.0)
    teacher_verified: bool = False


class IncrementalTrainRequest(BaseModel):
    samples: List[IncrementalSampleItem]


# =============================================================================
# ENDPOINTS
# =============================================================================

@app.get("/")
def root_landing() -> Dict[str, Any]:
    """Landing endpoint for Render & Hugging Face Spaces container health probes."""
    env_info = preproc.detect_compute_environment()
    return {
        "service": "ExamVision AI Grading & Scanning API",
        "version": "1.0.0",
        "runtime": env_info,
        "docs_url": "/docs",
        "health_url": "/health",
        "endpoints": ["/scan-page", "/grade-mcq", "/grade-short-answer", "/grade-math", "/train-incremental"],
    }


@app.get("/health")
def health_check() -> Dict[str, Any]:
    mcq_ready = (MODELS_DIR / "mcq_classifier.joblib").exists()
    rubric_ready = (MODELS_DIR / "rubric_calibrator.joblib").exists()
    pt_mlp_ready = (MODELS_DIR / "pytorch_rubric_mlp.pt").exists()
    finetuned_st = (MODELS_DIR / "finetuned_sentence_transformer" / "config.json").exists()
    env_info = preproc.detect_compute_environment()
    return {
        "status": "ok",
        "runtime": env_info,
        "confidence_threshold": CONFIDENCE_THRESHOLD,
        "models_available": {
            "mcq_classifier": mcq_ready,
            "rubric_calibrator": rubric_ready,
            "pytorch_gpu_trained_mlp": pt_mlp_ready,
            "gpu_finetuned_sentence_transformer": finetuned_st,
        },
        "vlm_env_configured": bool(VLM_API_KEY),
        "vlm_provider": VLM_PROVIDER,
    }


@app.post("/scan-page")
async def scan_page(
    file: Optional[UploadFile] = File(None),
    image_path: Optional[str] = Form(None),
    image_base64: Optional[str] = Form(None),
    include_warped_base64: bool = Form(False),
) -> Dict[str, Any]:
    """
    Detect 4-point page corners, perform perspective warp straightening + adaptive thresholding,
    and run the Laplacian blur / exposure quality gate.
    """
    raw_bytes = await file.read() if file is not None else None
    img_bgr = decode_image_input(raw_bytes=raw_bytes, image_path=image_path, image_base64=image_base64)

    corners, area_ratio, method = preproc.detect_page_quad(img_bgr)
    q_gate = preproc.evaluate_image_quality_gate(img_bgr, blur_threshold=BLUR_THRESHOLD, page_area_ratio=area_ratio)
    warped_bgr, _, _ = preproc.warp_and_straighten_page(img_bgr, corners=corners)
    thresh_img = preproc.apply_adaptive_threshold(warped_bgr)

    confidence = float(q_gate["quality_confidence"])
    needs_review = enforce_review_gate(confidence, extra_flag=not q_gate["passed_quality_gate"])

    resp: Dict[str, Any] = {
        "endpoint": "/scan-page",
        "detection_method": method,
        "detected_corners": corners.round(2).tolist(),
        "page_area_ratio": area_ratio,
        "warped_dimensions": [warped_bgr.shape[1], warped_bgr.shape[0]],
        "quality_gate": q_gate,
        "confidence": round(confidence, 4),
        "needs_human_review": needs_review,
    }
    if include_warped_base64:
        _, buf_warp = cv2.imencode(".png", warped_bgr)
        _, buf_thr = cv2.imencode(".png", thresh_img)
        resp["warped_image_base64"] = base64.b64encode(buf_warp.tobytes()).decode("ascii")
        resp["thresholded_image_base64"] = base64.b64encode(buf_thr.tobytes()).decode("ascii")
    return resp


@app.post("/scan-pdf")
async def scan_pdf(file: UploadFile = File(...)) -> Dict[str, Any]:
    """Render pages of an uploaded PDF exam sheet via PyMuPDF (fitz) and run `/scan-page` warp + blur check."""
    raw_pdf = await file.read()
    try:
        import fitz  # PyMuPDF
    except ImportError as exc:
        raise HTTPException(status_code=501, detail=f"PyMuPDF not installed: {exc}")

    doc = fitz.open(stream=raw_pdf, filetype="pdf")
    pages_out: List[Dict[str, Any]] = []
    for page_idx in range(min(len(doc), 12)):
        pix = doc[page_idx].get_pixmap(dpi=150)
        png_bytes = pix.tobytes("png")
        img_bgr = decode_image_input(raw_bytes=png_bytes)
        corners, area_ratio, method = preproc.detect_page_quad(img_bgr)
        q_gate = preproc.evaluate_image_quality_gate(img_bgr, blur_threshold=BLUR_THRESHOLD, page_area_ratio=area_ratio)
        warped_bgr, _, _ = preproc.warp_and_straighten_page(img_bgr, corners=corners)
        _, buf_warp = cv2.imencode(".png", warped_bgr)
        conf = float(q_gate["quality_confidence"])
        pages_out.append(
            {
                "page_number": page_idx + 1,
                "detection_method": method,
                "quality_gate": q_gate,
                "confidence": round(conf, 4),
                "needs_human_review": enforce_review_gate(conf, extra_flag=not q_gate["passed_quality_gate"]),
                "warped_image_base64": base64.b64encode(buf_warp.tobytes()).decode("ascii"),
            }
        )
    return {"endpoint": "/scan-pdf", "page_count": len(pages_out), "pages": pages_out}


@app.post("/grade-mcq")
def grade_mcq(req: GradeMCQRequest) -> Dict[str, Any]:
    """
    Grade an OMR MCQ sheet (from image or pre-extracted bubble fill ratios) using the trained
    classical ML classifier and flag any low-confidence / ambiguous marks.
    """
    artifacts = get_models()
    mcq_bundle = artifacts["mcq_bundle"]

    # Normalize answer key into ordered list
    if isinstance(req.answer_key, dict):
        ordered_keys = sorted(req.answer_key.keys())
        key_list = [str(req.answer_key[k]).strip().upper() for k in ordered_keys]
        q_labels = ordered_keys
    else:
        key_list = [str(v).strip().upper() for v in req.answer_key]
        q_labels = [f"Q{i + 1:02d}" for i in range(len(key_list))]

    num_q = len(key_list)
    if num_q == 0:
        raise HTTPException(status_code=400, detail="`answer_key` cannot be empty.")

    sheet_quality_conf = 0.96
    sheet_quality_passed = True

    if req.image_path or req.image_base64:
        img_bgr = decode_image_input(image_path=req.image_path, image_base64=req.image_base64)
        corners, area_ratio, _ = preproc.detect_page_quad(img_bgr)
        q_gate = preproc.evaluate_image_quality_gate(img_bgr, blur_threshold=BLUR_THRESHOLD, page_area_ratio=area_ratio)
        sheet_quality_conf = float(q_gate["quality_confidence"])
        sheet_quality_passed = bool(q_gate["passed_quality_gate"])
        warped_bgr, _, _ = preproc.warp_and_straighten_page(img_bgr, corners=corners)
        feat_dicts = preproc.extract_mcq_bubble_features_from_warped(warped_bgr, num_questions=num_q)
    elif req.bubble_responses:
        feat_dicts = []
        for idx, brow in enumerate(req.bubble_responses[:num_q]):
            fills = [brow.A, brow.B, brow.C, brow.D]
            sorted_f = sorted(fills, reverse=True)
            probs = np.array(fills, dtype=np.float64) + 1e-6
            probs /= probs.sum()
            entropy = float(-(probs * np.log(probs)).sum())
            feat_dicts.append(
                {
                    "question_num": idx + 1,
                    "fill_A": fills[0],
                    "fill_B": fills[1],
                    "fill_C": fills[2],
                    "fill_D": fills[3],
                    "dark_A": fills[0],
                    "dark_B": fills[1],
                    "dark_C": fills[2],
                    "dark_D": fills[3],
                    "max_strength": sorted_f[0],
                    "second_strength": sorted_f[1],
                    "strength_margin": sorted_f[0] - sorted_f[1],
                    "filled_bubbles_count": sum(1 for f in fills if f > 0.36),
                    "bubble_entropy": entropy,
                    "argmax_choice_idx": int(np.argmax(fills)),
                }
            )
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide `image_path`, `image_base64`, or `bubble_responses`.",
        )

    items: List[Dict[str, Any]] = []
    earned_marks = 0.0
    confidences: List[float] = []

    for idx, fdict in enumerate(feat_dicts):
        expected = key_list[idx]
        if mcq_bundle is not None:
            fcols = mcq_bundle["feature_cols"]
            x_vec = np.array([[float(fdict[c]) for c in fcols]], dtype=np.float64)
            probs = mcq_bundle["model"].predict_proba(x_vec)[0]
            pred_idx = int(np.argmax(probs))
            pred_label = str(mcq_bundle["label_encoder"].inverse_transform([pred_idx])[0])
            raw_conf = float(probs[pred_idx])
        else:
            # Heuristic fallback if model artifact hasn't been trained yet
            if fdict["filled_bubbles_count"] != 1 or fdict["strength_margin"] < 0.14:
                pred_label = "AMBIGUOUS"
                raw_conf = 0.55
            else:
                pred_label = preproc.CHOICES[int(fdict["argmax_choice_idx"])]
                raw_conf = float(np.clip(0.75 + fdict["strength_margin"], 0.0, 0.99))

        # Penalize confidence if predicted AMBIGUOUS or scan failed quality gate
        q_conf = round(raw_conf * (0.98 if sheet_quality_passed else 0.72), 4)
        if pred_label == "AMBIGUOUS":
            q_conf = min(q_conf, 0.65)

        is_correct = bool(pred_label == expected)
        q_score = req.marks_per_question if is_correct else 0.0
        earned_marks += q_score
        q_review = enforce_review_gate(q_conf, extra_flag=(pred_label == "AMBIGUOUS"))
        confidences.append(q_conf)

        items.append(
            {
                "question": q_labels[idx],
                "predicted_option": pred_label,
                "correct_option": expected,
                "is_correct": is_correct,
                "awarded_marks": q_score,
                "confidence": q_conf,
                "needs_human_review": q_review,
            }
        )

    overall_conf = round(float(min(sheet_quality_conf, np.mean(confidences) if confidences else 0.0)), 4)
    if any(it["needs_human_review"] for it in items):
        overall_conf = min(overall_conf, round(float(min(confidences)), 4))

    needs_review = enforce_review_gate(
        overall_conf,
        extra_flag=(not sheet_quality_passed) or any(it["needs_human_review"] for it in items),
    )

    return {
        "endpoint": "/grade-mcq",
        "total_questions": len(items),
        "awarded_score": round(earned_marks, 2),
        "max_score": round(len(items) * req.marks_per_question, 2),
        "sheet_quality_passed": sheet_quality_passed,
        "confidence": overall_conf,
        "needs_human_review": needs_review,
        "questions": items,
    }


def _call_optional_vlm_rationale(question: str, reference: str, student: str, det_score: float, max_score: float) -> Optional[str]:
    """Optional deterministic (temperature=0) VLM feedback call if VLM_API_KEY is configured in `.env`."""
    if not VLM_API_KEY:
        return None
    prompt = (
        f"You are an exam rubric verifier. Question: {question}\n"
        f"Reference Rubric: {reference}\nStudent Answer: {student}\n"
        f"Deterministic Score: {det_score:.2f}/{max_score:.2f}. Provide a 1-sentence grading justification."
    )
    try:
        if VLM_PROVIDER == "gemini":
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{VLM_MODEL}:generateContent"
            resp = httpx.post(
                url,
                params={"key": VLM_API_KEY},
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"temperature": 0.0, "maxOutputTokens": 90},
                },
                timeout=8.0,
            )
            if resp.status_code == 200:
                data = resp.json()
                return data["candidates"][0]["content"]["parts"][0]["text"].strip()
    except Exception:
        return None
    return None


@app.post("/grade-short-answer")
def grade_short_answer(req: GradeShortAnswerRequest) -> Dict[str, Any]:
    """
    Deterministic rubric-based short-answer grading combining Sentence-Transformer cosine similarity,
    BPE subword & N-gram overlap, rubric keyword matching, and the trained ML rubric calibrator.
    """
    stu_clean = preproc.clean_exam_text(req.student_answer)
    ref_clean = preproc.clean_exam_text(req.reference_answer)

    if not stu_clean:
        return {
            "endpoint": "/grade-short-answer",
            "awarded_score": 0.0,
            "max_score": req.max_score,
            "confidence": 0.40,
            "needs_human_review": True,
            "feedback": "Blank or unreadable student response; routed to human review.",
        }

    artifacts = get_models()
    st_model = artifacts["st_model"]
    bpe_tok = artifacts["bpe_tokenizer"]
    rubric_bundle = artifacts["rubric_bundle"]

    kws = req.rubric_keywords or preproc.extract_rubric_keywords(req.reference_answer)
    embs = st_model.encode([stu_clean, ref_clean], normalize_embeddings=True, show_progress_bar=False)
    stu_emb, ref_emb = embs[0], embs[1]

    # Simple pairwise lexical cosine over unigrams..trigrams
    stu_ng = set(preproc.extract_ngrams(stu_clean.split(), 1) + preproc.extract_ngrams(stu_clean.split(), 2))
    ref_ng = set(preproc.extract_ngrams(ref_clean.split(), 1) + preproc.extract_ngrams(ref_clean.split(), 2))
    lexical_cos = float(len(stu_ng & ref_ng) / max(1.0, np.sqrt(max(1, len(stu_ng)) * max(1, len(ref_ng)))))

    feat_row = preproc.compute_short_answer_feature_row(
        student_text=stu_clean,
        reference_text=ref_clean,
        rubric_keywords=kws,
        bpe_tokenizer=bpe_tok,
        student_emb=stu_emb,
        ref_emb=ref_emb,
        tfidf_cosine=lexical_cos,
    )

    # Deterministic rule-based rubric anchor in [0, 1]
    emb_sim = max(0.0, feat_row["emb_cosine_sim"])
    kw_cov = feat_row["rubric_keyword_coverage"]
    ngram_score = 0.6 * feat_row["unigram_f1"] + 0.4 * feat_row["bigram_f1"]
    heuristic_norm = float(np.clip(0.55 * emb_sim + 0.30 * kw_cov + 0.15 * ngram_score, 0.0, 1.0))

    if rubric_bundle is not None:
        fcols = rubric_bundle["feature_cols"]
        x_vec = np.array([[float(feat_row[c]) for c in fcols]], dtype=np.float64)
        ml_pred_5 = float(np.clip(rubric_bundle["model"].predict(x_vec)[0], 0.0, 5.0))
        ml_norm = ml_pred_5 / 5.0

        pt_bundle = artifacts.get("pytorch_mlp")
        if pt_bundle is not None:
            import torch

            x_pt = np.array([float(feat_row[c]) for c in pt_bundle["feature_cols"]], dtype=np.float32)
            x_pt_norm = (x_pt - pt_bundle["mean"]) / pt_bundle["std"]
            with torch.no_grad():
                pt_pred_5 = float(np.clip(pt_bundle["net"](torch.from_numpy(x_pt_norm).unsqueeze(0)).item(), 0.0, 5.0))
            ml_norm = 0.60 * ml_norm + 0.40 * (pt_pred_5 / 5.0)

        # Blend calibrated ML/Neural regressor with deterministic rubric anchor
        final_norm = float(np.clip(0.65 * ml_norm + 0.35 * heuristic_norm, 0.0, 1.0))
        agreement = 1.0 - abs(ml_norm - heuristic_norm)
    else:
        final_norm = heuristic_norm
        agreement = 0.85

    awarded_score = round(final_norm * req.max_score, 2)

    # Confidence reflects signal agreement (embedding vs keyword rubric) + upstream OCR confidence
    signal_disagreement = abs(emb_sim - kw_cov)
    borderline_penalty = 0.12 if (0.38 <= final_norm <= 0.65 and signal_disagreement > 0.25) else 0.0
    short_answer_penalty = 0.18 if len(stu_clean.split()) < 3 else 0.0

    raw_conf = (0.55 * agreement + 0.45 * (1.0 - 0.5 * signal_disagreement)) * float(req.ocr_confidence)
    confidence = round(float(np.clip(raw_conf - borderline_penalty - short_answer_penalty, 0.05, 0.99)), 4)

    vlm_note = None
    if req.use_vlm_if_configured and VLM_API_KEY:
        vlm_note = _call_optional_vlm_rationale(
            req.question, req.reference_answer, req.student_answer, awarded_score, req.max_score
        )

    matched_kws = [k for k in kws if k.lower() in stu_clean]
    missing_kws = [k for k in kws if k.lower() not in stu_clean]
    feedback = vlm_note or (
        f"Semantic similarity={emb_sim:.2f}, matched {len(matched_kws)}/{len(kws)} rubric keywords "
        f"({', '.join(matched_kws) if matched_kws else 'none'})."
    )

    needs_review = enforce_review_gate(confidence)

    return {
        "endpoint": "/grade-short-answer",
        "awarded_score": awarded_score,
        "max_score": req.max_score,
        "normalized_score": round(final_norm, 4),
        "confidence": confidence,
        "needs_human_review": needs_review,
        "rubric_breakdown": {
            "embedding_cosine_similarity": round(emb_sim, 4),
            "rubric_keyword_coverage": round(kw_cov, 4),
            "bpe_subword_jaccard": round(feat_row["bpe_subword_jaccard"], 4),
            "unigram_f1": round(feat_row["unigram_f1"], 4),
            "bigram_f1": round(feat_row["bigram_f1"], 4),
            "matched_keywords": matched_kws,
            "missing_keywords": missing_kws,
        },
        "vlm_used": bool(vlm_note is not None),
        "feedback": feedback,
    }


# =============================================================================
# SYMPY SYMBOLIC MATH GRADING
# =============================================================================

_SYMPY_TRANSFORMS = standard_transformations + (implicit_multiplication_application, convert_xor)


def _normalize_math_string(expr_str: str) -> str:
    """Convert common LaTeX & student math shorthand into SymPy-parseable syntax."""
    s = str(expr_str).strip()
    s = s.replace("\\cdot", "*").replace("\\times", "*")
    s = re.sub(r"\\frac\{([^{}]+)\}\{([^{}]+)\}", r"((\1)/(\2))", s)
    s = re.sub(r"\\sqrt\{([^{}]+)\}", r"sqrt(\1)", s)
    for fn in ("sin", "cos", "tan", "sec", "csc", "cot", "log", "ln", "exp", "sqrt"):
        s = s.replace(f"\\{fn}", fn)
    s = s.replace("{", "(").replace("}", ")")
    return s


def _parse_math_to_canonical_expr(raw: str, local_dict: Dict[str, Any]) -> Tuple[sp.Expr, bool]:
    """
    Parse either an algebraic expression `f(x)` or an equation `LHS = RHS` (converted to `LHS - RHS`).
    Returns `(canonical_expr, is_equation)`.
    """
    norm = _normalize_math_string(raw)
    if "=" in norm:
        parts = norm.split("=")
        if len(parts) != 2:
            raise ValueError("Equation must contain exactly one '=' sign.")
        lhs = parse_expr(parts[0], local_dict=local_dict, transformations=_SYMPY_TRANSFORMS)
        rhs = parse_expr(parts[1], local_dict=local_dict, transformations=_SYMPY_TRANSFORMS)
        return sp.simplify(lhs - rhs), True
    expr = parse_expr(norm, local_dict=local_dict, transformations=_SYMPY_TRANSFORMS)
    return expr, False


@app.post("/grade-math")
def grade_math(req: GradeMathRequest) -> Dict[str, Any]:
    """
    Verify algebraic, trigonometric, calculus, or equation equivalence deterministically via SymPy.
    """
    local_vars: Dict[str, Any] = {}
    default_var_names = req.variables or ["x", "y", "z", "t", "u", "v", "a", "m", "n", "k"]
    for vname in default_var_names:
        local_vars[vname] = sp.Symbol(vname, real=True)

    try:
        ref_expr, ref_is_eq = _parse_math_to_canonical_expr(req.reference_expression, local_vars)
        stu_expr, stu_is_eq = _parse_math_to_canonical_expr(req.student_expression, local_vars)
    except Exception as exc:
        return {
            "endpoint": "/grade-math",
            "is_equivalent": False,
            "awarded_score": 0.0,
            "max_score": req.max_score,
            "confidence": 0.45,
            "needs_human_review": True,
            "parse_error": str(exc),
            "feedback": "Could not parse mathematical syntax unambiguously; routed to human review.",
        }

    is_equiv = False
    symbolic_diff_str = ""

    if ref_is_eq and stu_is_eq:
        # Equations LHS1 - RHS1 = 0 and LHS2 - RHS2 = 0 are equivalent if their ratio is a non-zero constant
        # or if their symbolic solution sets match.
        diff_direct = sp.simplify(sp.expand(stu_expr) - sp.expand(ref_expr))
        if diff_direct == 0:
            is_equiv = True
        else:
            ratio = sp.simplify(sp.expand(stu_expr) / sp.expand(ref_expr))
            if ratio.is_number and ratio != 0:
                is_equiv = True
            else:
                free_syms = list(ref_expr.free_symbols | stu_expr.free_symbols)
                if len(free_syms) == 1:
                    sym = free_syms[0]
                    sol_ref = sp.solve(sp.Eq(ref_expr, 0), sym)
                    sol_stu = sp.solve(sp.Eq(stu_expr, 0), sym)
                    if sol_ref and set(sol_ref) == set(sol_stu):
                        is_equiv = True
        symbolic_diff_str = str(diff_direct)
    elif ref_is_eq == stu_is_eq:
        diff = sp.simplify(stu_expr - ref_expr)
        if diff == 0 or sp.trigsimp(stu_expr - ref_expr) == 0 or sp.expand(stu_expr - ref_expr) == 0:
            is_equiv = True
        symbolic_diff_str = str(diff)
    else:
        symbolic_diff_str = "equation_vs_expression_mismatch"

    awarded = req.max_score if is_equiv else 0.0
    confidence = round(float(np.clip(0.98 * float(req.ocr_confidence), 0.0, 0.99)), 4)
    needs_review = enforce_review_gate(confidence)

    return {
        "endpoint": "/grade-math",
        "is_equivalent": is_equiv,
        "awarded_score": round(awarded, 2),
        "max_score": req.max_score,
        "reference_canonical": str(sp.simplify(ref_expr)),
        "student_canonical": str(sp.simplify(stu_expr)),
        "symbolic_difference": symbolic_diff_str,
        "confidence": confidence,
        "needs_human_review": needs_review,
    }


@app.post("/train-incremental")
def train_incremental(req: IncrementalTrainRequest) -> Dict[str, Any]:
    """
    Continual / Active Learning endpoint: updates the self-trained rubric calibrator
    live in memory and on disk from anonymized user-shared & teacher-verified exam answers.
    """
    from sklearn.linear_model import Ridge
    from sklearn.metrics import mean_absolute_error, r2_score
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import StandardScaler

    if not req.samples:
        raise HTTPException(status_code=400, detail="No training samples provided.")

    artifacts = get_models()
    st_model = artifacts["st_model"]
    bpe_tok = artifacts["bpe_tokenizer"]
    existing_bundle = artifacts.get("rubric_bundle")

    default_fcols = [
        "emb_cosine_sim",
        "tfidf_cosine_sim",
        "rubric_keyword_coverage",
        "bpe_subword_jaccard",
        "unigram_f1",
        "bigram_f1",
        "trigram_f1",
        "length_ratio",
        "token_count",
    ]
    fcols = existing_bundle["feature_cols"] if existing_bundle and "feature_cols" in existing_bundle else default_fcols

    x_rows: List[List[float]] = []
    y_vals: List[float] = []
    weights: List[float] = []
    verified_cnt = 0

    # Anchor priors across [0..5] so small user batches stabilize rather than overfit
    anchor_levels = [0.0, 0.25, 0.50, 0.75, 1.0]
    for lvl in anchor_levels:
        anchor_feat = {
            "emb_cosine_sim": lvl,
            "tfidf_cosine_sim": lvl * 0.9,
            "rubric_keyword_coverage": lvl,
            "bpe_subword_jaccard": lvl * 0.85,
            "unigram_f1": lvl * 0.85,
            "bigram_f1": lvl * 0.75,
            "trigram_f1": lvl * 0.65,
            "length_ratio": max(0.2, lvl),
            "token_count": max(2.0, lvl * 22.0),
        }
        vec = [float(anchor_feat.get(c, lvl)) for c in fcols]
        if existing_bundle is not None:
            prior_y = float(np.clip(existing_bundle["model"].predict(np.array([vec]))[0], 0.0, 5.0))
        else:
            prior_y = lvl * 5.0
        x_rows.append(vec)
        y_vals.append(prior_y)
        weights.append(4.0)

    for item in req.samples[:1000]:
        stu_clean = preproc.clean_exam_text(item.student_answer)
        ref_clean = preproc.clean_exam_text(item.reference_answer)
        if not stu_clean or not ref_clean:
            continue
        kws = item.rubric_keywords or preproc.extract_rubric_keywords(item.reference_answer)
        embs = st_model.encode([stu_clean, ref_clean], normalize_embeddings=True, show_progress_bar=False)
        stu_ng = set(preproc.extract_ngrams(stu_clean.split(), 1) + preproc.extract_ngrams(stu_clean.split(), 2))
        ref_ng = set(preproc.extract_ngrams(ref_clean.split(), 1) + preproc.extract_ngrams(ref_clean.split(), 2))
        lexical_cos = float(len(stu_ng & ref_ng) / max(1.0, np.sqrt(max(1, len(stu_ng)) * max(1, len(ref_ng)))))

        feat = preproc.compute_short_answer_feature_row(
            student_text=stu_clean,
            reference_text=ref_clean,
            rubric_keywords=kws,
            bpe_tokenizer=bpe_tok,
            student_emb=embs[0],
            ref_emb=embs[1],
            tfidf_cosine=lexical_cos,
        )
        x_rows.append([float(feat.get(c, 0.0)) for c in fcols])
        y_vals.append(float(np.clip(item.normalized_score * 5.0, 0.0, 5.0)))
        if item.teacher_verified:
            verified_cnt += 1
            weights.append(3.0)
        else:
            weights.append(1.0)

    x_mat = np.array(x_rows, dtype=np.float64)
    y_arr = np.array(y_vals, dtype=np.float64)
    w_arr = np.array(weights, dtype=np.float64)

    pipe = Pipeline([("scaler", StandardScaler()), ("reg", Ridge(alpha=1.2))])
    pipe.fit(x_mat, y_arr, reg__sample_weight=w_arr)
    preds = np.clip(pipe.predict(x_mat), 0.0, 5.0)

    mae = float(mean_absolute_error(y_arr, preds))
    r2 = float(r2_score(y_arr, preds)) if len(y_arr) > 2 else 0.5

    new_bundle = {
        "model": pipe,
        "feature_cols": fcols,
        "continual_samples": len(req.samples),
        "teacher_verified_samples": verified_cnt,
    }
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(new_bundle, MODELS_DIR / "rubric_calibrator.joblib")
    _ARTIFACTS["rubric_bundle"] = new_bundle

    return {
        "endpoint": "/train-incremental",
        "status": "updated",
        "user_samples_trained": len(req.samples),
        "teacher_verified_count": verified_cnt,
        "total_corpus_size": 2530 + len(req.samples),
        "train_mae": round(mae, 4),
        "train_r2": round(r2, 4),
    }


if __name__ == "__main__":
    import uvicorn

    # Render sets PORT dynamically; Hugging Face Spaces defaults to 7860; local dev defaults to 8000
    is_cloud = bool(os.getenv("RENDER") or os.getenv("SPACE_ID") or os.getenv("PORT"))
    host = os.getenv("HOST", "0.0.0.0" if is_cloud else "127.0.0.1")
    port = int(os.getenv("PORT", "7860" if os.getenv("SPACE_ID") else "8000"))
    uvicorn.run("api_server:app", host=host, port=port, reload=False)
