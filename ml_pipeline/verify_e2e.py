"""
verify_e2e.py — End-to-End Pipeline & FastAPI Verification Suite
================================================================
Verifies:
  1. Required directories, processed datasets, EDA charts, trained models, and `reports/metrics.json`
  2. FastAPI `/health`
  3. FastAPI `/scan-page` (sharp Pakistani OMR sheet -> `needs_human_review: false`;
     blurry sheet `pakistani_omr_sheet_013.png` -> `confidence < 0.80` & `needs_human_review: true`)
  4. FastAPI `/grade-mcq` (both scanned OMR image grading and direct bubble intensity grading,
     including ambiguous double-mark flagging)
  5. FastAPI `/grade-short-answer` (high-confidence rubric match + low-confidence/OCR-degraded
     answer routing to `needs_human_review: true`)
  6. FastAPI `/grade-math` (all 6 SymPy algebraic/trig/equation benchmark expressions + syntax error fallback)
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd
from fastapi.testclient import TestClient

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

import api_server  # noqa: E402


def run_verification() -> None:
    print("=" * 72)
    print("ExamVision AI — End-to-End ML Pipeline & FastAPI Verification")
    print("=" * 72)

    # 1. Artifact & File Checks
    required_files = [
        BASE_DIR / "data" / "raw" / "short_answer_submissions_raw.csv",
        BASE_DIR / "data" / "raw" / "mcq_sheets_metadata_raw.csv",
        BASE_DIR / "data" / "annotations" / "mcq_annotations.json",
        BASE_DIR / "data" / "processed" / "mcq_features_processed.csv",
        BASE_DIR / "data" / "processed" / "short_answer_features_processed.csv",
        BASE_DIR / "data" / "processed" / "short_answer_embeddings.npz",
        BASE_DIR / "reports" / "eda" / "01_histograms_distributions.png",
        BASE_DIR / "reports" / "eda" / "02_boxplots_outliers.png",
        BASE_DIR / "reports" / "eda" / "03_correlation_heatmap.png",
        BASE_DIR / "reports" / "eda" / "04_class_balance_and_blur.png",
        BASE_DIR / "reports" / "eda" / "eda_sda_summary.json",
        BASE_DIR / "reports" / "metrics.json",
        BASE_DIR / "models" / "mcq_classifier.joblib",
        BASE_DIR / "models" / "rubric_calibrator.joblib",
        BASE_DIR / "models" / "pytorch_rubric_mlp.pt",
        BASE_DIR / "models" / "bpe_tokenizer.json",
        BASE_DIR / "colab_kaggle_gpu_training.ipynb",
        BASE_DIR / "Dockerfile",
        BASE_DIR / "render.yaml",
        BASE_DIR / "requirements-deploy.txt",
    ]
    for fpath in required_files:
        assert fpath.exists(), f"Missing required pipeline artifact: {fpath}"
    print(f"[PASS] All {len(required_files)} pipeline data, chart, model, and metric artifacts verified.")

    metrics = json.loads((BASE_DIR / "reports" / "metrics.json").read_text(encoding="utf-8"))
    assert "mcq_classification" in metrics
    assert "short_answer_rubric_calibration" in metrics
    assert "ocr_text_evaluation" in metrics
    assert metrics["splits"]["mcq_classification_split"]["zero_student_leakage_verified"] is True
    assert metrics["splits"]["short_answer_regression_split"]["zero_student_leakage_verified"] is True
    print("[PASS] Student-grouped 70/15/15 split non-leakage & `reports/metrics.json` schema verified.")

    client = TestClient(api_server.app)

    # 2. / and /health (Render & Hugging Face Spaces probes)
    r_root = client.get("/")
    assert r_root.status_code == 200
    assert "/scan-page" in r_root.json()["endpoints"]

    r_health = client.get("/health")
    assert r_health.status_code == 200
    assert r_health.json()["status"] == "ok"
    assert r_health.json()["models_available"]["pytorch_gpu_trained_mlp"] is True
    print("[PASS] GET / & GET /health ->", r_health.json())

    # 3. /scan-page (Sharp vs Blurry sheet)
    sharp_sheet = BASE_DIR / "data" / "raw" / "mcq_images" / "pakistani_omr_sheet_001.png"
    with sharp_sheet.open("rb") as f:
        r_scan_sharp = client.post(
            "/scan-page",
            files={"file": ("pakistani_omr_sheet_001.png", f, "image/png")},
        )
    assert r_scan_sharp.status_code == 200
    sharp_json = r_scan_sharp.json()
    assert sharp_json["quality_gate"]["passed_quality_gate"] is True
    assert sharp_json["confidence"] >= 0.80
    assert sharp_json["needs_human_review"] is False
    print(
        f"[PASS] POST /scan-page (sharp) -> conf={sharp_json['confidence']}, "
        f"needs_human_review={sharp_json['needs_human_review']}"
    )

    blurry_sheet = BASE_DIR / "data" / "raw" / "mcq_images" / "pakistani_omr_sheet_013.png"
    with blurry_sheet.open("rb") as f:
        r_scan_blur = client.post(
            "/scan-page",
            files={"file": ("pakistani_omr_sheet_013.png", f, "image/png")},
        )
    assert r_scan_blur.status_code == 200
    blur_json = r_scan_blur.json()
    assert blur_json["confidence"] < 0.80
    assert blur_json["needs_human_review"] is True
    print(
        f"[PASS] POST /scan-page (blurry gate) -> conf={blur_json['confidence']}, "
        f"needs_human_review={blur_json['needs_human_review']}, issues={blur_json['quality_gate']['issues']}"
    )

    # 4. /grade-mcq (Full OMR Image + Ambiguous Bubble Test)
    ann = json.loads((BASE_DIR / "data" / "annotations" / "mcq_annotations.json").read_text(encoding="utf-8"))
    r_mcq_img = client.post(
        "/grade-mcq",
        json={
            "answer_key": ann["answer_key"],
            "image_path": "data/raw/mcq_images/pakistani_omr_sheet_002.png",
            "marks_per_question": 1.0,
        },
    )
    assert r_mcq_img.status_code == 200
    mcq_img_json = r_mcq_img.json()
    print(
        f"[PASS] POST /grade-mcq (OMR sheet image) -> score={mcq_img_json['awarded_score']}/{mcq_img_json['max_score']}, "
        f"conf={mcq_img_json['confidence']}, needs_human_review={mcq_img_json['needs_human_review']}"
    )

    r_mcq_amb = client.post(
        "/grade-mcq",
        json={
            "answer_key": ["B", "D"],
            "bubble_responses": [
                {"A": 0.04, "B": 0.91, "C": 0.03, "D": 0.05},  # Clear B
                {"A": 0.82, "B": 0.04, "C": 0.05, "D": 0.79},  # Double-bubbled A & D!
            ],
        },
    )
    assert r_mcq_amb.status_code == 200
    amb_json = r_mcq_amb.json()
    assert amb_json["needs_human_review"] is True
    print(
        f"[PASS] POST /grade-mcq (double-bubbled ambiguity) -> conf={amb_json['confidence']}, "
        f"needs_human_review={amb_json['needs_human_review']}"
    )

    # 5. /grade-short-answer (High-confidence vs Low-confidence OCR)
    r_sa_high = client.post(
        "/grade-short-answer",
        json={
            "question": "State Newton's Second Law of Motion and write its mathematical relation.",
            "reference_answer": "The rate of change of linear momentum of a body is directly proportional to the applied net external force and takes place in the direction of force, F = m * a.",
            "student_answer": "The rate of change of momentum is directly proportional to the net external force in the direction of force, F = ma.",
            "rubric_keywords": ["momentum", "proportional", "external", "force", "direction"],
            "max_score": 5.0,
            "ocr_confidence": 0.97,
        },
    )
    assert r_sa_high.status_code == 200
    sa_high = r_sa_high.json()
    assert sa_high["awarded_score"] >= 4.0
    assert sa_high["confidence"] >= 0.80
    assert sa_high["needs_human_review"] is False
    print(
        f"[PASS] POST /grade-short-answer (strong answer) -> score={sa_high['awarded_score']}/5.0, "
        f"conf={sa_high['confidence']}, needs_human_review={sa_high['needs_human_review']}"
    )

    r_sa_low = client.post(
        "/grade-short-answer",
        json={
            "question": "Define limiting reactant in stoichiometry.",
            "reference_answer": "A limiting reactant is the reactant completely consumed first in a chemical reaction; it determines the maximum theoretical amount of product formed.",
            "student_answer": "reactant beaker",
            "max_score": 5.0,
            "ocr_confidence": 0.68,
        },
    )
    assert r_sa_low.status_code == 200
    sa_low = r_sa_low.json()
    assert sa_low["confidence"] < 0.80
    assert sa_low["needs_human_review"] is True
    print(
        f"[PASS] POST /grade-short-answer (low OCR / incomplete) -> score={sa_low['awarded_score']}/5.0, "
        f"conf={sa_low['confidence']}, needs_human_review={sa_low['needs_human_review']}"
    )

    # 6. /grade-math (Benchmark CSV + unparseable expression safety check)
    math_df = pd.read_csv(BASE_DIR / "data" / "annotations" / "math_expressions_benchmark.csv")
    for _, mrow in math_df.iterrows():
        r_m = client.post(
            "/grade-math",
            json={
                "reference_expression": mrow["reference_expression"],
                "student_expression": mrow["student_expression"],
                "max_score": float(mrow["max_score"]),
            },
        )
        assert r_m.status_code == 200
        mjson = r_m.json()
        assert mjson["is_equivalent"] == bool(mrow["expected_equivalent"]), f"Mismatch on {mrow['math_id']}: {mjson}"
    print(f"[PASS] POST /grade-math -> All {len(math_df)}/6 SymPy symbolic equivalence cases matched ground truth.")

    r_m_bad = client.post(
        "/grade-math",
        json={
            "reference_expression": "x^2 + 2*x + 1",
            "student_expression": "x^2 + ??? //",
            "max_score": 5.0,
        },
    )
    assert r_m_bad.status_code == 200
    assert r_m_bad.json()["confidence"] < 0.80
    assert r_m_bad.json()["needs_human_review"] is True
    print(
        f"[PASS] POST /grade-math (garbled OCR fallback) -> conf={r_m_bad.json()['confidence']}, "
        f"needs_human_review={r_m_bad.json()['needs_human_review']}"
    )

    print("=" * 72)
    print("ALL END-TO-END PIPELINE & API VERIFICATION TESTS PASSED SUCCESSFULLY!")
    print("=" * 72)


if __name__ == "__main__":
    run_verification()
