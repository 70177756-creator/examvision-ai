"""
01_data_prep.py — ExamVision AI Data Preparation & Dataset Ingestion Pipeline
=============================================================================
Creates the structured data hierarchy (`data/raw`, `data/processed`, `data/annotations`),
provides modular loaders for:
  1. Mendeley Exam CSVs (`data/raw/mendeley_csv/*.csv`)
  2. Public Internet Benchmark (`nkazi/MohlerASAG` from HuggingFace Hub, with offline fallback)
  3. MCQ OMR Bubble Sheet Images (`data/raw/mcq_images/*.png|jpg`)
  4. Synthetic Pakistani BISE / FSc / University STEM Exam Dataset Generator (tilted answer
     sheet images on desk backgrounds, 10-question MCQ grids, short answers, OCR pairs,
     and symbolic math expressions) for immediate end-to-end verification.
"""

from __future__ import annotations

import argparse
import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
import pandas as pd

# Suppress Windows HuggingFace symlink warning
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
RAW_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"
ANNOTATIONS_DIR = DATA_DIR / "annotations"

MENDELEY_RAW_DIR = RAW_DIR / "mendeley_csv"
MCQ_IMAGES_RAW_DIR = RAW_DIR / "mcq_images"
PAKISTANI_SHEETS_RAW_DIR = RAW_DIR / "pakistani_exam_sheets"
INTERNET_BENCHMARK_DIR = RAW_DIR / "internet_benchmarks"

CHOICES = ["A", "B", "C", "D"]


def create_directory_structure() -> Dict[str, Path]:
    """Create the standardized ML pipeline folder structure."""
    dirs = {
        "data_raw": RAW_DIR,
        "data_processed": PROCESSED_DIR,
        "data_annotations": ANNOTATIONS_DIR,
        "mendeley_csv": MENDELEY_RAW_DIR,
        "mcq_images": MCQ_IMAGES_RAW_DIR,
        "pakistani_exam_sheets": PAKISTANI_SHEETS_RAW_DIR,
        "internet_benchmarks": INTERNET_BENCHMARK_DIR,
        "reports_eda": BASE_DIR / "reports" / "eda",
        "models": BASE_DIR / "models",
    }
    for path in dirs.values():
        path.mkdir(parents=True, exist_ok=True)
    return dirs


def simulate_ocr_noise(text: str, rng: np.random.Generator, error_prob: float = 0.04) -> str:
    """Inject realistic handwriting OCR substitutions/deletions for CER/WER/ROUGE evaluation."""
    if not isinstance(text, str) or not text.strip():
        return ""
    confusions = {
        "o": "0",
        "O": "0",
        "l": "1",
        "I": "1",
        "s": "5",
        "B": "8",
        "m": "rn",
        "d": "cl",
        "e": "c",
        "a": "o",
    }
    chars = list(text)
    out: List[str] = []
    for ch in chars:
        r = rng.random()
        if r < error_prob * 0.65 and ch in confusions:
            out.append(confusions[ch])
        elif r < error_prob * 0.85 and ch.isalpha():
            # occasional dropped character
            continue
        else:
            out.append(ch)
    return "".join(out)


def extract_rubric_keywords(reference_answer: str, top_k: int = 6) -> List[str]:
    """Extract informative domain keywords from an instructor reference answer."""
    stopwords = {
        "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
        "will", "would", "could", "should", "into", "when", "where", "which", "while",
        "have", "has", "had", "been", "being", "also", "used", "using", "each", "other",
        "than", "then", "them", "they", "their", "there", "such", "only", "between",
        "over", "under", "more", "most", "some", "what", "does", "make", "made",
    }
    clean = re.sub(r"<[^>]+>", " ", str(reference_answer).lower())
    tokens = re.findall(r"[a-zA-Z]{4,}", clean)
    seen: List[str] = []
    for tok in tokens:
        if tok not in stopwords and tok not in seen:
            seen.append(tok)
        if len(seen) >= top_k:
            break
    return seen if seen else ["concept", "definition"]


def seed_sample_mendeley_csv(rng: np.random.Generator) -> Path:
    """
    Create a sample Mendeley-compatible Pakistani STEM exam CSV inside `data/raw/mendeley_csv/`
    if no user CSVs exist yet, demonstrating exact expected schema & loader behavior.
    """
    sample_csv = MENDELEY_RAW_DIR / "mendeley_pakistani_stem_sample.csv"
    if sample_csv.exists():
        return sample_csv

    qa_bank = [
        (
            "PHY_Q1",
            "Physics (FBISE FSc Part-I)",
            "State Newton's Second Law of Motion and write its mathematical relation.",
            "The rate of change of linear momentum of a body is directly proportional to the applied net external force and takes place in the direction of force, F = m * a.",
            ["momentum", "proportional", "external", "force", "direction", "acceleration"],
            5.0,
            [
                ("The rate of change of momentum is directly proportional to net external force in the direction of force, F = ma.", 4.9),
                ("Force equals mass times acceleration F = ma and acts in direction of net external force.", 4.3),
                ("When force acts on a body it accelerates depending on mass.", 2.6),
                ("Every action has an equal and opposite reaction.", 0.4),
            ],
        ),
        (
            "CHM_Q1",
            "Chemistry (BISE Lahore Part-I)",
            "Define limiting reactant in stoichiometry and explain how it controls product yield.",
            "A limiting reactant is the reactant completely consumed first in a chemical reaction; it determines the maximum theoretical amount of product formed.",
            ["limiting", "consumed", "chemical", "reaction", "maximum", "product"],
            5.0,
            [
                ("Limiting reactant is consumed completely first in a chemical reaction and limits the maximum theoretical product yield.", 4.8),
                ("It is the reactant that finishes first during reaction so no more product can form.", 3.9),
                ("A reactant present in small mass in the beaker.", 1.8),
                ("Catalyst speeds up a reaction without being consumed.", 0.2),
            ],
        ),
        (
            "CSC_Q1",
            "Computer Science (BS AI Semester 5)",
            "Why is a validation split grouped by student ID important in automated exam grading?",
            "Grouping splits by student ID prevents data leakage across train and test sets so handwriting style or student proficiency does not artificially inflate generalization metrics.",
            ["grouping", "student", "leakage", "train", "test", "generalization"],
            5.0,
            [
                ("Grouping by student ID prevents data leakage between train and test splits so student writing style does not inflate generalization performance.", 5.0),
                ("It keeps the same student out of both training and testing sets to avoid data leakage.", 4.1),
                ("It splits the dataset into 70 percent train and 30 percent test randomly.", 1.9),
                ("It increases image resolution using OpenCV.", 0.0),
            ],
        ),
        (
            "MTH_Q1",
            "Mathematics (FSc Part-II Calculus)",
            "Explain the geometrical meaning of the derivative of a function f(x) at a point x = a.",
            "The derivative f'(a) represents the instantaneous rate of change of f(x) and equals the slope of the tangent line to the curve y = f(x) at x = a.",
            ["instantaneous", "rate", "change", "slope", "tangent", "curve"],
            5.0,
            [
                ("The derivative f'(a) is the slope of the tangent line to the curve y=f(x) at x=a and gives instantaneous rate of change.", 4.9),
                ("It gives the slope of the tangent to the curve at point a.", 3.8),
                ("It calculates the total area under the curve between two limits.", 0.8),
                ("Derivative means multiplying x by a constant.", 0.3),
            ],
        ),
    ]

    rows: List[Dict[str, Any]] = []
    for stu_idx in range(1, 65):
        student_id = f"PK_STU_{stu_idx:03d}"
        proficiency = rng.uniform(0.25, 0.98)
        for q_id, subject, question, ref_ans, kw, max_sc, variants in qa_bank:
            if proficiency > 0.78:
                ans_text, base_sc = variants[0]
            elif proficiency > 0.55:
                ans_text, base_sc = variants[1]
            elif proficiency > 0.35:
                ans_text, base_sc = variants[2]
            else:
                ans_text, base_sc = variants[3]

            jitter = float(np.clip(base_sc + rng.normal(0.0, 0.22), 0.0, max_sc))
            ocr_text = simulate_ocr_noise(ans_text, rng, error_prob=0.05)
            rows.append(
                {
                    "record_id": f"MEND_{student_id}_{q_id}",
                    "student_id": student_id,
                    "exam_board": "FBISE / BISE Pakistan",
                    "subject": subject,
                    "question_id": q_id,
                    "question": question,
                    "reference_answer": ref_ans,
                    "rubric_keywords": ";".join(kw),
                    "student_answer": ans_text,
                    "ocr_student_answer": ocr_text,
                    "score": round(jitter, 2),
                    "max_score": max_sc,
                    "source_dataset": "mendeley_csv_format",
                }
            )

    df = pd.DataFrame(rows)
    # Inject 3 realistic raw data quality issues (missing values, duplicates, score outlier)
    # so 02_eda_sda.py can audit and flag them before 03_preprocessing_cv_nlp.py cleans them.
    dup_rows = df.iloc[[2, 15]].copy()
    df = pd.concat([df, dup_rows], ignore_index=True)
    df.loc[7, "student_answer"] = np.nan
    df.loc[19, "ocr_student_answer"] = np.nan
    df.loc[33, "score"] = 9.75  # Intentional data-entry outlier (> max_score=5.0) for IQR/Z-score SDA

    df.to_csv(sample_csv, index=False)
    return sample_csv


def load_mendeley_exam_csvs(mendeley_dir: Path = MENDELEY_RAW_DIR) -> pd.DataFrame:
    """
    Load and harmonize all Mendeley exam CSV/XLSX datasets placed in `data/raw/mendeley_csv/`.
    Automatically maps common Mendeley ASAG / Student Exam column aliases into a unified schema.
    """
    column_aliases = {
        "student_id": ["student_id", "roll_no", "roll_number", "candidate_id", "user_id"],
        "question_id": ["question_id", "qid", "item_id", "problem_id"],
        "subject": ["subject", "course", "topic", "domain"],
        "question": ["question", "prompt", "question_text"],
        "reference_answer": ["reference_answer", "instructor_answer", "model_answer", "desired_answer"],
        "student_answer": ["student_answer", "response", "answer", "student_response"],
        "ocr_student_answer": ["ocr_student_answer", "ocr_text", "hypothesis_text"],
        "score": ["score", "score_avg", "marks_obtained", "grade", "human_score"],
        "max_score": ["max_score", "total_marks", "max_marks"],
        "rubric_keywords": ["rubric_keywords", "keywords", "rubric"],
    }

    files = sorted(list(mendeley_dir.glob("*.csv")) + list(mendeley_dir.glob("*.xlsx")))
    frames: List[pd.DataFrame] = []

    for fpath in files:
        raw_df = pd.read_csv(fpath) if fpath.suffix.lower() == ".csv" else pd.read_excel(fpath)
        lower_map = {c.lower().strip(): c for c in raw_df.columns}
        standardized = pd.DataFrame()

        for target_col, aliases in column_aliases.items():
            matched_col = next((lower_map[a] for a in aliases if a in lower_map), None)
            if matched_col is not None:
                standardized[target_col] = raw_df[matched_col]

        if "question" not in standardized.columns or "score" not in standardized.columns:
            continue

        if "student_id" not in standardized.columns:
            standardized["student_id"] = [f"MEND_STU_{(i % 50) + 1:03d}" for i in range(len(standardized))]
        if "question_id" not in standardized.columns:
            standardized["question_id"] = [f"MEND_Q{(i % 10) + 1:02d}" for i in range(len(standardized))]
        if "subject" not in standardized.columns:
            standardized["subject"] = "STEM General"
        if "max_score" not in standardized.columns:
            standardized["max_score"] = 5.0
        if "reference_answer" not in standardized.columns:
            standardized["reference_answer"] = standardized["question"]
        if "rubric_keywords" not in standardized.columns:
            standardized["rubric_keywords"] = standardized["reference_answer"].apply(
                lambda x: ";".join(extract_rubric_keywords(str(x)))
            )
        if "ocr_student_answer" not in standardized.columns:
            standardized["ocr_student_answer"] = standardized["student_answer"]

        standardized["source_dataset"] = f"mendeley:{fpath.name}"
        standardized["record_id"] = [
            f"{fpath.stem}_{idx:04d}" for idx in range(len(standardized))
        ]
        frames.append(standardized)

    if not frames:
        return pd.DataFrame()
    return pd.concat(frames, ignore_index=True)


def load_internet_mohler_asag(max_samples: int = 360, seed: int = 42) -> pd.DataFrame:
    """
    Fetch and harmonize the real public Automatic Short Answer Grading benchmark
    `nkazi/MohlerASAG` (Mohler et al., University of North Texas Computer Science Exams)
    from HuggingFace Hub. Caches raw CSV snapshot in `data/raw/internet_benchmarks/`.
    Falls back cleanly if offline and no snapshot exists.
    """
    rng = np.random.default_rng(seed)
    snapshot_csv = INTERNET_BENCHMARK_DIR / "mohler_asag_raw.csv"

    raw_df: Optional[pd.DataFrame] = None
    if snapshot_csv.exists():
        raw_df = pd.read_csv(snapshot_csv)
    else:
        try:
            from datasets import load_dataset

            ds = load_dataset("nkazi/MohlerASAG")
            parts = []
            for split_name in ds.keys():
                part = ds[split_name].to_pandas()
                part["split_origin"] = split_name
                parts.append(part)
            raw_df = pd.concat(parts, ignore_index=True)
            raw_df.to_csv(snapshot_csv, index=False)
        except Exception as exc:
            print(f"[WARN] Could not download nkazi/MohlerASAG ({exc}); proceeding with local datasets.")
            return pd.DataFrame()

    if raw_df is None or raw_df.empty:
        return pd.DataFrame()

    # Parse Mohler composite ID: e.g. 'E01.Q01.A00' -> exam E01, question E01_Q01, student UNT_STU_A00
    def parse_mohler_id(val: str) -> Tuple[str, str]:
        m = re.match(r"^(E\d+\.Q\d+)\.(A\d+)$", str(val).strip())
        if m:
            return m.group(1).replace(".", "_"), f"UNT_STU_{m.group(2)}"
        return "UNT_Q00", "UNT_STU_A00"

    parsed = raw_df["id"].apply(parse_mohler_id)
    raw_df["question_id"] = [p[0] for p in parsed]
    raw_df["student_id"] = [p[1] for p in parsed]

    # Stratified sample across score buckets so local pipeline finishes quickly while preserving distribution
    if max_samples and len(raw_df) > max_samples:
        raw_df["_bucket"] = pd.cut(raw_df["score_avg"], bins=[-0.1, 1.5, 3.0, 4.2, 5.1], labels=False)
        sampled = (
            raw_df.groupby("_bucket", group_keys=False)
            .apply(lambda g: g.sample(min(len(g), max(1, int(round(max_samples * len(g) / len(raw_df))))), random_state=seed))
            .reset_index(drop=True)
        )
        raw_df = sampled

    harmonized = pd.DataFrame(
        {
            "record_id": raw_df["id"].astype(str).apply(lambda x: f"MOHLER_{x}"),
            "student_id": raw_df["student_id"],
            "question_id": raw_df["question_id"],
            "subject": "Computer Science (UNT Mohler ASAG Benchmark)",
            "question": raw_df["question"].astype(str),
            "reference_answer": raw_df["instructor_answer"].astype(str),
            "student_answer": raw_df["student_answer"].astype(str),
            "ocr_student_answer": raw_df["student_answer"]
            .astype(str)
            .apply(lambda s: simulate_ocr_noise(re.sub(r"<[^>]+>", " ", s), rng, error_prob=0.035)),
            "score": raw_df["score_avg"].astype(float).round(2),
            "score_grader_1": raw_df["score_grader_1"].astype(float),
            "score_grader_2": raw_df["score_grader_2"].astype(float),
            "max_score": 5.0,
            "rubric_keywords": raw_df["instructor_answer"]
            .astype(str)
            .apply(lambda s: ";".join(extract_rubric_keywords(s))),
            "source_dataset": "internet:huggingface/nkazi/MohlerASAG",
        }
    )
    return harmonized


def render_synthetic_pakistani_mcq_sheet(
    sheet_idx: int,
    student_id: str,
    answer_key: List[str],
    rng: np.random.Generator,
    out_dir: Path = MCQ_IMAGES_RAW_DIR,
) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """
    Render a realistic Pakistani BISE OMR MCQ + Exam Cover Sheet on a dark desk background
    with 4-point perspective warp, subtle illumination gradient, and controlled blur/noise edge cases.
    """
    page_w, page_h = 600, 800
    page = np.full((page_h, page_w, 3), 248, dtype=np.uint8)

    # Outer border + 4 corner fiducial squares
    cv2.rectangle(page, (18, 18), (page_w - 18, page_h - 18), (30, 30, 30), 3)
    fid_size = 20
    for fx, fy in [(26, 26), (page_w - 46, 26), (26, page_h - 46), (page_w - 46, page_h - 46)]:
        cv2.rectangle(page, (fx, fy), (fx + fid_size, fy + fid_size), (20, 20, 20), -1)

    # Header (Pakistani Board Exam style)
    cv2.putText(page, "BISE / EXAMVISION PAKISTAN - OMR SHEET", (70, 58), cv2.FONT_HERSHEY_SIMPLEX, 0.68, (20, 20, 20), 2)
    cv2.putText(page, f"ROLL NO: {student_id}   PAPER CODE: STEM-2026", (70, 92), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (40, 40, 40), 1)
    cv2.line(page, (40, 110), (page_w - 40, 110), (60, 60, 60), 2)

    # Column labels A B C D
    col_x = [190, 275, 360, 445]
    for c_idx, ch in enumerate(CHOICES):
        cv2.putText(page, ch, (col_x[c_idx] - 7, 148), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (25, 25, 25), 2)

    bubble_records: List[Dict[str, Any]] = []
    student_skill = float(rng.uniform(0.45, 0.92))

    for q_idx in range(10):
        cy = 195 + q_idx * 54
        cv2.putText(page, f"Q{q_idx + 1:02d}.", (78, cy + 7), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (25, 25, 25), 2)

        # Decide student mark: mostly single valid bubble, ~8% ambiguous (double-filled or ultra-faint)
        p_event = rng.random()
        correct_choice = answer_key[q_idx]
        if p_event < 0.08:
            gt_label = "AMBIGUOUS"
            marked_indices = list(rng.choice(4, size=2, replace=False)) if rng.random() < 0.6 else []
        else:
            if rng.random() < student_skill:
                gt_label = correct_choice
            else:
                wrong = [c for c in CHOICES if c != correct_choice]
                gt_label = str(rng.choice(wrong))
            marked_indices = [CHOICES.index(gt_label)]

        for c_idx, ch in enumerate(CHOICES):
            cx = col_x[c_idx]
            cv2.circle(page, (cx, cy), 17, (35, 35, 35), 2)
            if c_idx in marked_indices:
                # Shade intensity (darker = lower pixel intensity)
                shade = int(rng.integers(22, 75)) if gt_label != "AMBIGUOUS" else int(rng.integers(45, 130))
                radius = int(rng.integers(13, 16))
                offset_x = int(rng.integers(-2, 3))
                offset_y = int(rng.integers(-2, 3))
                cv2.circle(page, (cx + offset_x, cy + offset_y), radius, (shade, shade, shade), -1)
            elif gt_label == "AMBIGUOUS" and not marked_indices and c_idx == 0:
                # Faint smudge / erased mark
                cv2.circle(page, (cx, cy), 12, (185, 185, 185), -1)

        bubble_records.append(
            {
                "sheet_id": f"SHEET_{sheet_idx:03d}",
                "student_id": student_id,
                "question_num": q_idx + 1,
                "correct_option": correct_choice,
                "marked_option": gt_label,
                "is_correct": int(gt_label == correct_choice),
                "bubble_centers_canonical": [[col_x[i], cy] for i in range(4)],
            }
        )

    # Place page onto a larger dark desk canvas with slight 4-point perspective tilt
    canvas_w, canvas_h = 740, 940
    desk_tone = int(rng.integers(32, 68))
    canvas = np.full((canvas_h, canvas_w, 3), desk_tone, dtype=np.uint8)

    src_pts = np.array([[0, 0], [page_w - 1, 0], [page_w - 1, page_h - 1], [0, page_h - 1]], dtype=np.float32)
    jitter = rng.integers(-26, 27, size=(4, 2)).astype(np.float32)
    base_dst = np.array(
        [[70, 70], [70 + page_w, 70], [70 + page_w, 70 + page_h], [70, 70 + page_h]],
        dtype=np.float32,
    )
    dst_pts = base_dst + jitter
    M = cv2.getPerspectiveTransform(src_pts, dst_pts)
    warped_on_desk = cv2.warpPerspective(
        page, M, (canvas_w, canvas_h), borderMode=cv2.BORDER_TRANSPARENT, dst=canvas
    )

    # Add mild illumination gradient & sensor noise
    grad = np.linspace(0.93, 1.05, canvas_h, dtype=np.float32)[:, None, None]
    noisy = np.clip(warped_on_desk.astype(np.float32) * grad + rng.normal(0, 4.5, warped_on_desk.shape), 0, 255).astype(
        np.uint8
    )

    # Inject intentional blur outliers on ~7.5% of sheets for SDA Laplacian blur gate testing
    is_blur_outlier = bool(sheet_idx % 13 == 0)
    if is_blur_outlier:
        noisy = cv2.GaussianBlur(noisy, (19, 19), 5.8)

    img_path = out_dir / f"pakistani_omr_sheet_{sheet_idx:03d}.png"
    cv2.imwrite(str(img_path), noisy)

    gray = cv2.cvtColor(noisy, cv2.COLOR_BGR2GRAY)
    lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())

    sheet_meta = {
        "sheet_id": f"SHEET_{sheet_idx:03d}",
        "student_id": student_id,
        "image_path": str(img_path.relative_to(BASE_DIR)).replace("\\", "/"),
        "width": canvas_w,
        "height": canvas_h,
        "canonical_width": page_w,
        "canonical_height": page_h,
        "ground_truth_corners": dst_pts.round(2).tolist(),
        "laplacian_variance": round(lap_var, 3),
        "is_intentional_blur_outlier": is_blur_outlier,
    }
    for rec in bubble_records:
        rec["image_path"] = sheet_meta["image_path"]
    return sheet_meta, bubble_records


def load_mcq_bubble_images(
    images_dir: Path = MCQ_IMAGES_RAW_DIR,
    annotations_file: Optional[Path] = None,
) -> Tuple[pd.DataFrame, pd.DataFrame]:
    """
    Load MCQ bubble sheet images from `data/raw/mcq_images/` and join with annotations
    if available (`data/annotations/mcq_annotations.json`). Also discovers any newly
    added real scanned `.png`/`.jpg`/`.jpeg` exam sheets automatically.
    """
    sheets_records: List[Dict[str, Any]] = []
    bubbles_df = pd.DataFrame()

    ann_data: Dict[str, Any] = {}
    if annotations_file and annotations_file.exists():
        ann_data = json.loads(annotations_file.read_text(encoding="utf-8"))
        if "bubbles" in ann_data:
            bubbles_df = pd.DataFrame(ann_data["bubbles"])

    known_by_path = {s["image_path"]: s for s in ann_data.get("sheets", [])}

    img_files = sorted(
        [p for p in images_dir.iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg"}]
    )
    for idx, img_path in enumerate(img_files, start=1):
        rel_path = str(img_path.relative_to(BASE_DIR)).replace("\\", "/")
        img = cv2.imread(str(img_path))
        if img is None:
            continue
        h, w = img.shape[:2]
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        mean_brightness = float(gray.mean())

        base_info = known_by_path.get(rel_path, {})
        sheets_records.append(
            {
                "sheet_id": base_info.get("sheet_id", f"REAL_SHEET_{idx:03d}"),
                "student_id": base_info.get("student_id", f"PK_REAL_STU_{idx:03d}"),
                "image_path": rel_path,
                "width": w,
                "height": h,
                "laplacian_variance": round(lap_var, 3),
                "mean_brightness": round(mean_brightness, 2),
                "is_intentional_blur_outlier": base_info.get("is_intentional_blur_outlier", False),
            }
        )

    return pd.DataFrame(sheets_records), bubbles_df


def seed_symbolic_math_dataset() -> Path:
    """Generate a symbolic math grading benchmark CSV for `/grade-math` & verification."""
    math_path = ANNOTATIONS_DIR / "math_expressions_benchmark.csv"
    rows = [
        ("MATH_01", "PK_STU_001", "Derivative of x^3 + 2x", "3*x**2 + 2", "3x^2 + 2", 5.0, True),
        ("MATH_02", "PK_STU_002", "Expand (x + 3)^2", "(x + 3)**2", "x^2 + 6x + 9", 5.0, True),
        ("MATH_03", "PK_STU_003", "Trig identity simplification", "1", "sin(x)^2 + cos(x)^2", 5.0, True),
        ("MATH_04", "PK_STU_004", "Quadratic roots equation", "x**2 - 5*x + 6 = 0", "(x-2)(x-3) = 0", 5.0, True),
        ("MATH_05", "PK_STU_005", "Incorrect sign in expansion", "(x - 2)**2", "x^2 + 4x + 4", 5.0, False),
        ("MATH_06", "PK_STU_006", "Kinematic equation v = u + at solved for a", "(v - u)/t", "v/t - u/t", 5.0, True),
    ]
    df = pd.DataFrame(
        rows,
        columns=[
            "math_id",
            "student_id",
            "problem_description",
            "reference_expression",
            "student_expression",
            "max_score",
            "expected_equivalent",
        ],
    )
    df.to_csv(math_path, index=False)
    return math_path


def main() -> None:
    parser = argparse.ArgumentParser(description="ExamVision AI — Step 01 Data Preparation")
    parser.add_argument("--num-sheets", type=int, default=80, help="Number of synthetic Pakistani OMR sheets")
    parser.add_argument("--mohler-samples", type=int, default=360, help="Max samples from nkazi/MohlerASAG")
    parser.add_argument("--seed", type=int, default=42, help="Random seed for reproducibility")
    args = parser.parse_args()

    rng = np.random.default_rng(args.seed)
    dirs = create_directory_structure()
    print(f"[01_data_prep] Created directory hierarchy under: {DATA_DIR}")

    # 1. Seed & load Mendeley-formatted CSVs
    seed_sample_mendeley_csv(rng)
    mendeley_df = load_mendeley_exam_csvs(MENDELEY_RAW_DIR)
    print(f"[01_data_prep] Loaded Mendeley CSV records: {len(mendeley_df)}")

    # 2. Load real public internet ASAG benchmark (nkazi/MohlerASAG)
    mohler_df = load_internet_mohler_asag(max_samples=args.mohler_samples, seed=args.seed)
    print(f"[01_data_prep] Loaded Internet MohlerASAG records: {len(mohler_df)}")

    # Combine short-answer records into unified raw submissions dataset
    combined_sa = pd.concat([mendeley_df, mohler_df], ignore_index=True)
    combined_sa_path = RAW_DIR / "short_answer_submissions_raw.csv"
    combined_sa.to_csv(combined_sa_path, index=False)

    # 3. Generate synthetic Pakistani BISE MCQ bubble sheets (if not already present) & load via MCQ loader
    answer_key = ["B", "D", "A", "C", "B", "A", "D", "C", "B", "A"]
    sheets_meta: List[Dict[str, Any]] = []
    all_bubbles: List[Dict[str, Any]] = []

    for s_idx in range(1, args.num_sheets + 1):
        stu_id = f"PK_STU_{s_idx:03d}"
        s_meta, b_recs = render_synthetic_pakistani_mcq_sheet(
            sheet_idx=s_idx,
            student_id=stu_id,
            answer_key=answer_key,
            rng=rng,
            out_dir=MCQ_IMAGES_RAW_DIR,
        )
        sheets_meta.append(s_meta)
        all_bubbles.extend(b_recs)

    ann_file = ANNOTATIONS_DIR / "mcq_annotations.json"
    ann_payload = {
        "exam_title": "Pakistani BISE / FSc STEM Composite Assessment",
        "canonical_size": [600, 800],
        "choices": CHOICES,
        "answer_key": {f"Q{i + 1:02d}": ch for i, ch in enumerate(answer_key)},
        "bubble_column_x": [190, 275, 360, 445],
        "bubble_row_y_start": 195,
        "bubble_row_y_step": 54,
        "bubble_radius": 17,
        "sheets": sheets_meta,
        "bubbles": all_bubbles,
    }
    ann_file.write_text(json.dumps(ann_payload, indent=2), encoding="utf-8")

    # Verify MCQ image loader over generated + any real images
    sheets_df, bubbles_df = load_mcq_bubble_images(MCQ_IMAGES_RAW_DIR, ann_file)
    sheets_df.to_csv(RAW_DIR / "mcq_sheets_metadata_raw.csv", index=False)
    bubbles_df.to_csv(RAW_DIR / "mcq_bubbles_raw.csv", index=False)

    # 4. Seed symbolic math benchmark
    math_path = seed_symbolic_math_dataset()

    # Save dataset manifest
    manifest = {
        "short_answer_total_rows": int(len(combined_sa)),
        "mendeley_rows": int(len(mendeley_df)),
        "internet_mohler_asag_rows": int(len(mohler_df)),
        "mcq_sheet_images": int(len(sheets_df)),
        "mcq_bubble_instances": int(len(bubbles_df)),
        "math_benchmark_expressions": 6,
        "directories": {k: str(v.relative_to(BASE_DIR)).replace("\\", "/") for k, v in dirs.items()},
        "math_benchmark_file": str(math_path.relative_to(BASE_DIR)).replace("\\", "/"),
    }
    (ANNOTATIONS_DIR / "dataset_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print("[01_data_prep] Dataset manifest saved:", json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
