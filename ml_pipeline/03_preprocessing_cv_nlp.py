"""
03_preprocessing_cv_nlp.py — Computer Vision (OpenCV) & NLP Feature Engineering Pipeline
========================================================================================
CV Module:
  - 4-point perspective page boundary detection (`detect_page_quad` + `order_quad_points`)
  - Auto-crop & perspective straightening (`warp_and_straighten_page`)
  - Adaptive Gaussian thresholding (`apply_adaptive_threshold`)
  - Quality / Laplacian blur gate (`evaluate_image_quality_gate`)
  - Data augmentation: rotation, brightness/contrast jitter, Gaussian noise (`augment_page_image`)
  - OMR MCQ circular ROI feature extraction for classical ML classification

NLP Module:
  - Raw CSV deduplication, missing-value cleanup, and score outlier clipping
  - Text normalization & HTML/OCR artifact cleaning (`clean_exam_text`)
  - Byte-Pair Encoding (BPE) subword tokenization via HuggingFace `tokenizers`
  - Unigram, Bigram & Trigram (1..3-gram) extraction & rubric overlap features
  - Dense semantic embeddings via `SentenceTransformer` (`all-MiniLM-L6-v2`)
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from tokenizers import Tokenizer, models, pre_tokenizers, trainers

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

BASE_DIR = Path(__file__).resolve().parent
RAW_DIR = BASE_DIR / "data" / "raw"
PROCESSED_DIR = BASE_DIR / "data" / "processed"
ANNOTATIONS_DIR = BASE_DIR / "data" / "annotations"
MODELS_DIR = BASE_DIR / "models"

WARPED_PAGES_DIR = PROCESSED_DIR / "warped_pages"
AUGMENTED_IMAGES_DIR = PROCESSED_DIR / "augmented_images"

CANONICAL_WIDTH = 600
CANONICAL_HEIGHT = 800
DEFAULT_BLUR_THRESHOLD = float(os.getenv("BLUR_LAPLACIAN_THRESHOLD", "85.0"))
DEFAULT_ST_MODEL = os.getenv("SENTENCE_TRANSFORMER_MODEL", "sentence-transformers/all-MiniLM-L6-v2")
CHOICES = ["A", "B", "C", "D"]


# =============================================================================
# 1. COMPUTER VISION (OpenCV) PIPELINE
# =============================================================================

def order_quad_points(pts: np.ndarray) -> np.ndarray:
    """Order 4 corner coordinates consistently as: [top-left, top-right, bottom-right, bottom-left]."""
    rect = np.zeros((4, 2), dtype=np.float32)
    pts = pts.reshape(4, 2).astype(np.float32)

    s = pts.sum(axis=1)
    rect[0] = pts[np.argmin(s)]  # Top-left has smallest x + y
    rect[2] = pts[np.argmax(s)]  # Bottom-right has largest x + y

    diff = np.diff(pts, axis=1)
    rect[1] = pts[np.argmin(diff)]  # Top-right has smallest (y - x)
    rect[3] = pts[np.argmax(diff)]  # Bottom-left has largest (y - x)
    return rect


def detect_page_quad(image_bgr: np.ndarray) -> Tuple[np.ndarray, float, str]:
    """
    Detect the 4-point perspective boundary of an exam page against its background.
    Returns `(ordered_corners_4x2, page_area_ratio, detection_method)`.
    """
    h, w = image_bgr.shape[:2]
    img_area = float(h * w)
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (7, 7), 0)

    # Combine Otsu bright-paper segmentation and Canny edges for robust page isolation
    _, otsu = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9))
    closed = cv2.morphologyEx(otsu, cv2.MORPH_CLOSE, kernel, iterations=2)

    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        edges = cv2.Canny(blurred, 50, 150)
        edges = cv2.dilate(edges, kernel, iterations=1)
        contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    contours = sorted(contours, key=cv2.contourArea, reverse=True)

    for cnt in contours[:5]:
        area = float(cv2.contourArea(cnt))
        if area < 0.18 * img_area:
            continue
        hull = cv2.convexHull(cnt)
        peri = cv2.arcLength(hull, True)
        for eps in (0.015, 0.025, 0.04, 0.06):
            approx = cv2.approxPolyDP(hull, eps * peri, True)
            if len(approx) == 4:
                ordered = order_quad_points(approx)
                return ordered, round(area / img_area, 4), "approxPolyDP_4pt"

        # Fallback to minimum-area rotated bounding box around largest page contour
        rect = cv2.minAreaRect(hull)
        box = cv2.boxPoints(rect)
        return order_quad_points(box), round(area / img_area, 4), "minAreaRect_fallback"

    # Full-frame fallback when image is already cropped tightly to the page
    margin_pts = np.array([[4, 4], [w - 5, 4], [w - 5, h - 5], [4, h - 5]], dtype=np.float32)
    return margin_pts, 0.98, "full_frame_fallback"


def warp_and_straighten_page(
    image_bgr: np.ndarray,
    corners: Optional[np.ndarray] = None,
    target_width: int = CANONICAL_WIDTH,
    target_height: int = CANONICAL_HEIGHT,
) -> Tuple[np.ndarray, np.ndarray, str]:
    """
    Apply 4-point perspective transform (auto-crop + straightening) to canonical page geometry.
    """
    if corners is None:
        corners, _, method = detect_page_quad(image_bgr)
    else:
        corners = order_quad_points(corners)
        method = "provided_4pt"

    dst = np.array(
        [
            [0, 0],
            [target_width - 1, 0],
            [target_width - 1, target_height - 1],
            [0, target_height - 1],
        ],
        dtype=np.float32,
    )
    matrix = cv2.getPerspectiveTransform(corners, dst)
    warped = cv2.warpPerspective(image_bgr, matrix, (target_width, target_height), flags=cv2.INTER_CUBIC)
    return warped, corners, method


def apply_adaptive_threshold(image_bgr_or_gray: np.ndarray) -> np.ndarray:
    """Denoise and apply Gaussian adaptive thresholding for crisp handwriting & OMR extraction."""
    if image_bgr_or_gray.ndim == 3:
        gray = cv2.cvtColor(image_bgr_or_gray, cv2.COLOR_BGR2GRAY)
    else:
        gray = image_bgr_or_gray
    denoised = cv2.GaussianBlur(gray, (5, 5), 0)
    thresh = cv2.adaptiveThreshold(
        denoised,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY,
        blockSize=21,
        C=10,
    )
    return thresh


def evaluate_image_quality_gate(
    image_bgr: np.ndarray,
    blur_threshold: float = DEFAULT_BLUR_THRESHOLD,
    page_area_ratio: Optional[float] = None,
) -> Dict[str, Any]:
    """
    Evaluate scan sharpness (Laplacian variance), exposure, contrast, and resolution.
    Computes a calibrated CV quality confidence in [0.0, 1.0].
    """
    h, w = image_bgr.shape[:2]
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    brightness = float(gray.mean())
    contrast_sd = float(gray.std())

    issues: List[str] = []
    if lap_var < blur_threshold:
        issues.append(f"blurry_image(laplacian={lap_var:.1f}<{blur_threshold:.1f})")
    if brightness < 45.0:
        issues.append(f"underexposed(brightness={brightness:.1f})")
    elif brightness > 248.0:
        issues.append(f"overexposed(brightness={brightness:.1f})")
    if contrast_sd < 18.0:
        issues.append(f"low_contrast(std={contrast_sd:.1f})")
    if min(h, w) < 320:
        issues.append(f"low_resolution({w}x{h})")
    if page_area_ratio is not None and page_area_ratio < 0.20:
        issues.append(f"small_page_coverage({page_area_ratio:.2f})")

    sharpness_score = float(np.clip(lap_var / (blur_threshold * 2.2), 0.15, 1.0))
    exposure_score = 1.0 if 60.0 <= brightness <= 235.0 else 0.65
    contrast_score = float(np.clip(contrast_sd / 40.0, 0.3, 1.0))

    confidence = round(float(np.clip(0.55 * sharpness_score + 0.25 * exposure_score + 0.20 * contrast_score, 0.0, 0.99)), 4)
    if issues:
        confidence = min(confidence, 0.68)

    passed = len(issues) == 0
    return {
        "passed_quality_gate": passed,
        "laplacian_variance": round(lap_var, 3),
        "blur_threshold": blur_threshold,
        "mean_brightness": round(brightness, 3),
        "contrast_sd": round(contrast_sd, 3),
        "resolution": [w, h],
        "quality_confidence": confidence,
        "issues": issues,
    }


def augment_page_image(image_bgr: np.ndarray, rng: np.random.Generator) -> Dict[str, np.ndarray]:
    """
    Generate three augmented variants for CV robustness:
      1. Slight rotation (±4.5 deg)
      2. Brightness & contrast perturbation
      3. Additive Gaussian sensor noise
    """
    h, w = image_bgr.shape[:2]

    # 1. Rotation
    angle = float(rng.uniform(-4.5, 4.5))
    rot_mat = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 1.0)
    rotated = cv2.warpAffine(image_bgr, rot_mat, (w, h), borderMode=cv2.BORDER_REPLICATE)

    # 2. Brightness & contrast shift
    alpha = float(rng.uniform(0.88, 1.14))
    beta = float(rng.uniform(-18.0, 18.0))
    bright_jitter = cv2.convertScaleAbs(image_bgr, alpha=alpha, beta=beta)

    # 3. Gaussian sensor noise
    sigma = float(rng.uniform(6.0, 13.0))
    noise = rng.normal(0.0, sigma, size=image_bgr.shape).astype(np.float32)
    noisy = np.clip(image_bgr.astype(np.float32) + noise, 0, 255).astype(np.uint8)

    return {
        "rot": rotated,
        "bright": bright_jitter,
        "noise": noisy,
    }


def extract_mcq_bubble_features_from_warped(
    warped_bgr: np.ndarray,
    num_questions: int = 10,
    col_x: Sequence[int] = (190, 275, 360, 445),
    row_y_start: int = 195,
    row_y_step: int = 54,
    inner_radius: int = 12,
) -> List[Dict[str, Any]]:
    """
    Extract quantitative OMR bubble fill & darkness features for each MCQ row on a canonical
    (600x800) warped answer sheet.
    """
    gray = cv2.cvtColor(warped_bgr, cv2.COLOR_BGR2GRAY)
    adapt_bin = apply_adaptive_threshold(gray)
    inv_bin = 255 - adapt_bin  # Dark ink/pencil marks become 255

    features_per_q: List[Dict[str, Any]] = []
    for q_idx in range(num_questions):
        cy = row_y_start + q_idx * row_y_step
        fill_ratios: List[float] = []
        darkness_scores: List[float] = []

        for cx in col_x:
            mask = np.zeros_like(gray, dtype=np.uint8)
            cv2.circle(mask, (int(cx), int(cy)), inner_radius, 255, -1)
            mask_pixels = mask > 0
            pixel_count = max(1, int(mask_pixels.sum()))

            binary_fill = float((inv_bin[mask_pixels] > 127).sum()) / pixel_count
            mean_darkness = float(255.0 - gray[mask_pixels].mean()) / 255.0
            fill_ratios.append(round(binary_fill, 5))
            darkness_scores.append(round(mean_darkness, 5))

        combined_strength = [0.6 * f + 0.4 * d for f, d in zip(fill_ratios, darkness_scores)]
        sorted_strength = sorted(combined_strength, reverse=True)
        max_s = sorted_strength[0]
        second_s = sorted_strength[1]
        margin = max_s - second_s
        best_idx = int(np.argmax(combined_strength))
        filled_count = sum(1 for s in combined_strength if s > 0.36)

        probs = np.array(combined_strength, dtype=np.float64) + 1e-6
        probs = probs / probs.sum()
        entropy = float(-(probs * np.log(probs)).sum())

        features_per_q.append(
            {
                "question_num": q_idx + 1,
                "fill_A": fill_ratios[0],
                "fill_B": fill_ratios[1],
                "fill_C": fill_ratios[2],
                "fill_D": fill_ratios[3],
                "dark_A": darkness_scores[0],
                "dark_B": darkness_scores[1],
                "dark_C": darkness_scores[2],
                "dark_D": darkness_scores[3],
                "max_strength": round(max_s, 5),
                "second_strength": round(second_s, 5),
                "strength_margin": round(margin, 5),
                "filled_bubbles_count": int(filled_count),
                "bubble_entropy": round(entropy, 5),
                "argmax_choice_idx": best_idx,
            }
        )
    return features_per_q


def extract_mcq_bubble_features_3panel(
    sheet_bgr: np.ndarray,
    panel_col_x: Sequence[Sequence[int]],
    row_y: Sequence[int],
    inner_radius: int = 12,
    canonical_size: Tuple[int, int] = (1024, 576),
) -> List[Dict[str, Any]]:
    """
    Extract quantitative OMR bubble features for real 3-panel x 10-row (30-question)
    photographed OMR sheets (`automated_omr_grading`).
    """
    resized = cv2.resize(sheet_bgr, canonical_size, interpolation=cv2.INTER_CUBIC)
    gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
    adapt_bin = apply_adaptive_threshold(gray)
    inv_bin = 255 - adapt_bin

    features_per_q: List[Dict[str, Any]] = []
    q_num = 0
    for col_xs in panel_col_x:
        for cy in row_y:
            q_num += 1
            fill_ratios: List[float] = []
            darkness_scores: List[float] = []
            for cx in col_xs:
                mask = np.zeros_like(gray, dtype=np.uint8)
                cv2.circle(mask, (int(cx), int(cy)), inner_radius, 255, -1)
                mask_pixels = mask > 0
                pixel_count = max(1, int(mask_pixels.sum()))
                binary_fill = float((inv_bin[mask_pixels] > 127).sum()) / pixel_count
                mean_darkness = float(255.0 - gray[mask_pixels].mean()) / 255.0
                fill_ratios.append(round(binary_fill, 5))
                darkness_scores.append(round(mean_darkness, 5))

            combined_strength = [0.6 * f + 0.4 * d for f, d in zip(fill_ratios, darkness_scores)]
            sorted_strength = sorted(combined_strength, reverse=True)
            max_s = sorted_strength[0]
            second_s = sorted_strength[1]
            margin = max_s - second_s
            best_idx = int(np.argmax(combined_strength))
            filled_count = sum(1 for s in combined_strength if s > 0.36)

            probs = np.array(combined_strength, dtype=np.float64) + 1e-6
            probs = probs / probs.sum()
            entropy = float(-(probs * np.log(probs)).sum())

            features_per_q.append(
                {
                    "question_num": q_num,
                    "fill_A": fill_ratios[0],
                    "fill_B": fill_ratios[1],
                    "fill_C": fill_ratios[2],
                    "fill_D": fill_ratios[3],
                    "dark_A": darkness_scores[0],
                    "dark_B": darkness_scores[1],
                    "dark_C": darkness_scores[2],
                    "dark_D": darkness_scores[3],
                    "max_strength": round(max_s, 5),
                    "second_strength": round(second_s, 5),
                    "strength_margin": round(margin, 5),
                    "filled_bubbles_count": int(filled_count),
                    "bubble_entropy": round(entropy, 5),
                    "argmax_choice_idx": best_idx,
                }
            )
    return features_per_q


# =============================================================================
# 2. NLP PREPROCESSING, BPE TOKENIZATION, N-GRAMS & EMBEDDINGS
# =============================================================================

def clean_exam_text(text: Any) -> str:
    """Normalize Unicode, strip HTML tags & OCR artifacts, preserve math operators, collapse spaces."""
    if text is None or (isinstance(text, float) and np.isnan(text)):
        return ""
    s = unicodedata.normalize("NFKC", str(text))
    s = re.sub(r"<[^>]+>", " ", s)  # strip HTML tags like <br><br>
    s = s.replace("\r", " ").replace("\n", " ")
    s = re.sub(r"[^\w\s\+\-\*/=\^\(\)\.,'%]", " ", s)
    s = re.sub(r"\s+", " ", s).strip().lower()
    return s


def extract_rubric_keywords(reference_answer: str, top_k: int = 6) -> List[str]:
    """Extract informative domain keywords from an instructor reference answer when none are supplied."""
    stopwords = {
        "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
        "will", "would", "could", "should", "into", "when", "where", "which", "while",
        "have", "has", "had", "been", "being", "also", "used", "using", "each", "other",
        "than", "then", "them", "they", "their", "there", "such", "only", "between",
        "over", "under", "more", "most", "some", "what", "does", "make", "made",
    }
    clean = clean_exam_text(reference_answer)
    tokens = re.findall(r"[a-z]{4,}", clean)
    seen: List[str] = []
    for tok in tokens:
        if tok not in stopwords and tok not in seen:
            seen.append(tok)
        if len(seen) >= top_k:
            break
    return seen if seen else ["concept", "definition"]


def build_or_load_bpe_tokenizer(corpus: Sequence[str], save_path: Path) -> Tokenizer:
    """Train or load a HuggingFace Byte-Pair Encoding (BPE) subword tokenizer on the exam corpus."""
    if save_path.exists():
        return Tokenizer.from_file(str(save_path))

    save_path.parent.mkdir(parents=True, exist_ok=True)
    tokenizer = Tokenizer(models.BPE(unk_token="[UNK]"))
    tokenizer.pre_tokenizer = pre_tokenizers.Whitespace()
    trainer = trainers.BpeTrainer(
        vocab_size=2500,
        min_frequency=2,
        special_tokens=["[PAD]", "[UNK]", "[CLS]", "[SEP]"],
    )
    tokenizer.train_from_iterator([c for c in corpus if c], trainer=trainer)
    tokenizer.save(str(save_path))
    return tokenizer


def extract_ngrams(tokens: Sequence[str], n: int) -> List[str]:
    """Extract contiguous word or subword N-grams of order `n`."""
    if len(tokens) < n:
        return []
    return [" ".join(tokens[i : i + n]) for i in range(len(tokens) - n + 1)]


def ngram_overlap_f1(student_tokens: Sequence[str], ref_tokens: Sequence[str], n: int) -> float:
    """Compute F1/Dice overlap score over N-grams between student answer and reference rubric."""
    s_ng = Counter(extract_ngrams(student_tokens, n))
    r_ng = Counter(extract_ngrams(ref_tokens, n))
    if not s_ng or not r_ng:
        return 0.0
    overlap = sum((s_ng & r_ng).values())
    return float((2.0 * overlap) / (sum(s_ng.values()) + sum(r_ng.values())))


_ST_MODEL_CACHE: Dict[str, Any] = {}


def detect_compute_environment() -> Dict[str, Any]:
    """
    Auto-detect execution runtime (Local Dev CPU, Google Colab GPU, Kaggle Free GPU, or Cloud CPU).
    """
    import torch

    in_colab = "COLAB_GPU" in os.environ or "COLAB_RELEASE_TAG" in os.environ
    in_kaggle = "KAGGLE_KERNEL_RUN_TYPE" in os.environ
    if torch.cuda.is_available():
        device = "cuda"
        gpu_name = torch.cuda.get_device_name(0)
    elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        device = "mps"
        gpu_name = "Apple Silicon MPS"
    else:
        device = "cpu"
        gpu_name = None

    if in_colab:
        platform_tag = "google_colab"
    elif in_kaggle:
        platform_tag = "kaggle_kernel"
    elif os.getenv("SPACE_ID"):
        platform_tag = "huggingface_spaces"
    elif os.getenv("RENDER"):
        platform_tag = "render_cloud"
    else:
        platform_tag = "local_development"

    return {
        "platform": platform_tag,
        "device": device,
        "gpu_name": gpu_name,
        "cuda_available": bool(device == "cuda"),
    }


def resolve_sentence_transformer_path(default_model: str = DEFAULT_ST_MODEL) -> str:
    """Prefer Colab/Kaggle GPU fine-tuned encoder in `models/finetuned_sentence_transformer` if present."""
    finetuned_dir = MODELS_DIR / "finetuned_sentence_transformer"
    if finetuned_dir.exists() and (finetuned_dir / "config.json").exists():
        return str(finetuned_dir)
    return default_model


def get_sentence_transformer(model_name: Optional[str] = None):
    """Singleton loader for Sentence-Transformer embedding model with automatic CUDA/CPU placement."""
    resolved = model_name or resolve_sentence_transformer_path(DEFAULT_ST_MODEL)
    if resolved not in _ST_MODEL_CACHE:
        from sentence_transformers import SentenceTransformer

        env_info = detect_compute_environment()
        _ST_MODEL_CACHE[resolved] = SentenceTransformer(resolved, device=env_info["device"])
    return _ST_MODEL_CACHE[resolved]


def compute_short_answer_feature_row(
    student_text: str,
    reference_text: str,
    rubric_keywords: Sequence[str],
    bpe_tokenizer: Tokenizer,
    student_emb: np.ndarray,
    ref_emb: np.ndarray,
    tfidf_cosine: float = 0.0,
) -> Dict[str, float]:
    """Compute deterministic NLP + semantic embedding features for a single short answer."""
    stu_clean = clean_exam_text(student_text)
    ref_clean = clean_exam_text(reference_text)

    stu_words = stu_clean.split()
    ref_words = ref_clean.split()

    stu_bpe = bpe_tokenizer.encode(stu_clean).tokens
    ref_bpe = bpe_tokenizer.encode(ref_clean).tokens

    bpe_set_s, bpe_set_r = set(stu_bpe), set(ref_bpe)
    bpe_jaccard = float(len(bpe_set_s & bpe_set_r) / max(1, len(bpe_set_s | bpe_set_r)))

    unigram_f1 = ngram_overlap_f1(stu_words, ref_words, 1)
    bigram_f1 = ngram_overlap_f1(stu_words, ref_words, 2)
    trigram_f1 = ngram_overlap_f1(stu_words, ref_words, 3)

    clean_kws = [k.strip().lower() for k in rubric_keywords if k and k.strip()]
    if clean_kws:
        kw_hits = sum(1 for kw in clean_kws if kw in stu_clean)
        kw_coverage = float(kw_hits / len(clean_kws))
    else:
        kw_coverage = unigram_f1

    # Cosine similarity of L2-normalized Sentence-Transformer embeddings
    s_norm = student_emb / max(1e-9, float(np.linalg.norm(student_emb)))
    r_norm = ref_emb / max(1e-9, float(np.linalg.norm(ref_emb)))
    emb_cos = float(np.clip(np.dot(s_norm, r_norm), -1.0, 1.0))
    emb_l2 = float(np.linalg.norm(s_norm - r_norm))

    len_ratio = float(min(len(stu_words), max(1, len(ref_words) * 2)) / max(1, len(ref_words)))

    return {
        "emb_cosine_sim": round(emb_cos, 6),
        "emb_l2_dist": round(emb_l2, 6),
        "tfidf_ngram_cosine": round(float(tfidf_cosine), 6),
        "unigram_f1": round(unigram_f1, 6),
        "bigram_f1": round(bigram_f1, 6),
        "trigram_f1": round(trigram_f1, 6),
        "bpe_subword_jaccard": round(bpe_jaccard, 6),
        "rubric_keyword_coverage": round(kw_coverage, 6),
        "word_length_ratio": round(len_ratio, 6),
        "student_word_count": float(len(stu_words)),
        "student_bpe_token_count": float(len(stu_bpe)),
    }


def main() -> None:
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    WARPED_PAGES_DIR.mkdir(parents=True, exist_ok=True)
    AUGMENTED_IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    MODELS_DIR.mkdir(parents=True, exist_ok=True)

    rng = np.random.default_rng(42)

    # -------------------------------------------------------------------------
    # Part A: OpenCV Page Boundary Detection, Warp, Quality Gate & Augmentation
    # -------------------------------------------------------------------------
    ann_path = ANNOTATIONS_DIR / "mcq_annotations.json"
    bubbles_raw_df = pd.read_csv(RAW_DIR / "mcq_bubbles_raw.csv")
    sheets_raw_df = pd.read_csv(RAW_DIR / "mcq_sheets_metadata_raw.csv")
    ann_meta = json.loads(ann_path.read_text(encoding="utf-8"))

    mcq_feature_rows: List[Dict[str, Any]] = []
    sheet_cv_reports: List[Dict[str, Any]] = []
    augmented_count = 0

    for idx, s_row in sheets_raw_df.iterrows():
        img_path = BASE_DIR / str(s_row["image_path"])
        img_bgr = cv2.imread(str(img_path))
        if img_bgr is None:
            continue

        corners, area_ratio, det_method = detect_page_quad(img_bgr)
        q_gate = evaluate_image_quality_gate(img_bgr, page_area_ratio=area_ratio)
        warped_bgr, _, _ = warp_and_straighten_page(img_bgr, corners=corners)
        warped_thresh = apply_adaptive_threshold(warped_bgr)

        # Save representative warped & thresholded pages
        if idx < 12:
            cv2.imwrite(str(WARPED_PAGES_DIR / f"{s_row['sheet_id']}_warped.png"), warped_bgr)
            cv2.imwrite(str(WARPED_PAGES_DIR / f"{s_row['sheet_id']}_adaptive_thresh.png"), warped_thresh)

        # Generate augmented variants (rotation, brightness, noise) for first 10 crisp pages
        if q_gate["passed_quality_gate"] and augmented_count < 10:
            aug_dict = augment_page_image(warped_bgr, rng)
            for aug_tag, aug_img in aug_dict.items():
                cv2.imwrite(str(AUGMENTED_IMAGES_DIR / f"{s_row['sheet_id']}_aug_{aug_tag}.png"), aug_img)
            augmented_count += 1

        sheet_cv_reports.append(
            {
                "sheet_id": s_row["sheet_id"],
                "student_id": s_row["student_id"],
                "detection_method": det_method,
                "page_area_ratio": area_ratio,
                **q_gate,
            }
        )

        # Extract OMR bubble features for every question row (real 3-panel 30Q or 1-panel 10Q)
        if ann_meta.get("layout") == "3_panel_30q":
            c_w, c_h = ann_meta.get("canonical_size", [1024, 576])
            q_feats = extract_mcq_bubble_features_3panel(
                img_bgr,
                panel_col_x=ann_meta["panel_column_x"],
                row_y=ann_meta["row_y"],
                inner_radius=int(ann_meta.get("bubble_radius", 12)),
                canonical_size=(int(c_w), int(c_h)),
            )
        else:
            q_feats = extract_mcq_bubble_features_from_warped(
                warped_bgr,
                num_questions=len(ann_meta["answer_key"]),
                col_x=ann_meta["bubble_column_x"],
                row_y_start=ann_meta["bubble_row_y_start"],
                row_y_step=ann_meta["bubble_row_y_step"],
            )
        for qf in q_feats:
            qf["sheet_id"] = s_row["sheet_id"]
            qf["student_id"] = s_row["student_id"]
            qf["passed_quality_gate"] = int(q_gate["passed_quality_gate"])
            qf["sheet_laplacian_var"] = q_gate["laplacian_variance"]
            mcq_feature_rows.append(qf)

    mcq_feats_df = pd.DataFrame(mcq_feature_rows)
    mcq_merged = mcq_feats_df.merge(
        bubbles_raw_df[["sheet_id", "student_id", "question_num", "correct_option", "marked_option", "is_correct"]],
        on=["sheet_id", "student_id", "question_num"],
        how="inner",
    )
    mcq_out_path = PROCESSED_DIR / "mcq_features_processed.csv"
    mcq_merged.to_csv(mcq_out_path, index=False)
    pd.DataFrame(sheet_cv_reports).to_csv(PROCESSED_DIR / "cv_quality_gate_report.csv", index=False)
    print(
        f"[03_preprocessing_cv_nlp] CV processed {len(sheet_cv_reports)} sheets -> "
        f"{len(mcq_merged)} MCQ bubble feature rows (passed blur gate: "
        f"{sum(r['passed_quality_gate'] for r in sheet_cv_reports)}/{len(sheet_cv_reports)})."
    )

    # -------------------------------------------------------------------------
    # Part B: NLP Cleaning, BPE Tokenization, N-Grams & Sentence-Transformers
    # -------------------------------------------------------------------------
    sa_raw = pd.read_csv(RAW_DIR / "short_answer_submissions_raw.csv")
    initial_rows = len(sa_raw)

    # Hygiene: drop duplicates (including duplicate student+question submissions), drop missing answers, clip score outliers
    sa_clean = sa_raw.drop_duplicates().drop_duplicates(
        subset=["student_id", "question_id", "source_dataset"], keep="first"
    ).copy()
    sa_clean = sa_clean.dropna(subset=["student_answer", "reference_answer", "score"]).reset_index(drop=True)
    sa_clean["max_score"] = pd.to_numeric(sa_clean["max_score"], errors="coerce").fillna(5.0)
    sa_clean["score"] = pd.to_numeric(sa_clean["score"], errors="coerce").fillna(0.0)
    sa_clean["score"] = np.clip(sa_clean["score"], 0.0, sa_clean["max_score"])
    sa_clean["normalized_score"] = (sa_clean["score"] / sa_clean["max_score"]).round(5)

    sa_clean["question_clean"] = sa_clean["question"].apply(clean_exam_text)
    sa_clean["reference_clean"] = sa_clean["reference_answer"].apply(clean_exam_text)
    sa_clean["student_clean"] = sa_clean["student_answer"].apply(clean_exam_text)
    sa_clean["ocr_student_clean"] = sa_clean["ocr_student_answer"].fillna(sa_clean["student_answer"]).apply(
        clean_exam_text
    )

    # Train/load BPE subword tokenizer
    bpe_corpus = (
        sa_clean["question_clean"].tolist()
        + sa_clean["reference_clean"].tolist()
        + sa_clean["student_clean"].tolist()
    )
    bpe_path = MODELS_DIR / "bpe_tokenizer.json"
    bpe_tok = build_or_load_bpe_tokenizer(bpe_corpus, bpe_path)

    # Compute TF-IDF (1..3)-gram representation for pairwise lexical cosine similarity
    tfidf = TfidfVectorizer(ngram_range=(1, 3), max_features=3500)
    tfidf.fit(sa_clean["reference_clean"].tolist() + sa_clean["student_clean"].tolist())
    stu_tfidf = tfidf.transform(sa_clean["student_clean"])
    ref_tfidf = tfidf.transform(sa_clean["reference_clean"])
    tfidf_cosines = np.asarray(stu_tfidf.multiply(ref_tfidf).sum(axis=1)).ravel()

    # Generate Sentence-Transformer semantic embeddings (CUDA accelerated on Colab/Kaggle GPUs)
    env_info = detect_compute_environment()
    resolved_model = resolve_sentence_transformer_path(DEFAULT_ST_MODEL)
    enc_batch_size = 256 if env_info["cuda_available"] else 64
    print(
        f"[03_preprocessing_cv_nlp] Loading Sentence-Transformer ({resolved_model}) "
        f"on {env_info['platform']} [{env_info['device']}"
        f"{' - ' + env_info['gpu_name'] if env_info['gpu_name'] else ''}] ..."
    )
    st_model = get_sentence_transformer(resolved_model)
    stu_embs = st_model.encode(
        sa_clean["student_clean"].tolist(),
        batch_size=enc_batch_size,
        show_progress_bar=False,
        normalize_embeddings=True,
    )
    ref_embs = st_model.encode(
        sa_clean["reference_clean"].tolist(),
        batch_size=enc_batch_size,
        show_progress_bar=False,
        normalize_embeddings=True,
    )

    nlp_feat_rows: List[Dict[str, float]] = []
    bpe_preview_samples: List[Dict[str, Any]] = []

    for i, row in sa_clean.iterrows():
        kws = str(row.get("rubric_keywords", "")).split(";")
        frow = compute_short_answer_feature_row(
            student_text=row["student_clean"],
            reference_text=row["reference_clean"],
            rubric_keywords=kws,
            bpe_tokenizer=bpe_tok,
            student_emb=stu_embs[i],
            ref_emb=ref_embs[i],
            tfidf_cosine=float(tfidf_cosines[i]),
        )
        nlp_feat_rows.append(frow)
        if i < 3:
            words = row["student_clean"].split()
            bpe_preview_samples.append(
                {
                    "record_id": row["record_id"],
                    "clean_text": row["student_clean"][:120],
                    "bpe_subwords_sample": bpe_tok.encode(row["student_clean"]).tokens[:15],
                    "bigrams_sample": extract_ngrams(words, 2)[:6],
                    "trigrams_sample": extract_ngrams(words, 3)[:4],
                }
            )

    nlp_feats_df = pd.DataFrame(nlp_feat_rows)
    sa_processed = pd.concat([sa_clean, nlp_feats_df], axis=1)

    sa_out_path = PROCESSED_DIR / "short_answer_features_processed.csv"
    sa_processed.to_csv(sa_out_path, index=False)

    np.savez_compressed(
        PROCESSED_DIR / "short_answer_embeddings.npz",
        student_embeddings=stu_embs.astype(np.float32),
        reference_embeddings=ref_embs.astype(np.float32),
        record_ids=sa_processed["record_id"].to_numpy(dtype=str),
    )
    (PROCESSED_DIR / "nlp_tokenization_samples.json").write_text(
        json.dumps(bpe_preview_samples, indent=2), encoding="utf-8"
    )

    print(
        f"[03_preprocessing_cv_nlp] NLP cleaned {initial_rows} -> {len(sa_processed)} records | "
        f"Embeddings shape: {stu_embs.shape} | Saved to {sa_out_path}"
    )


if __name__ == "__main__":
    main()
