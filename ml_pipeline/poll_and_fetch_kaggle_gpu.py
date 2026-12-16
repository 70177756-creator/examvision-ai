"""
poll_and_fetch_kaggle_gpu.py — Wait for Kaggle GPU Kernel, Install Models & Publish HF Model Card
"""

from __future__ import annotations

import json
import os
import shutil
import time
import zipfile
from pathlib import Path

from dotenv import load_dotenv
from huggingface_hub import HfApi

BASE_DIR = Path(__file__).resolve().parent
EV_DIR = BASE_DIR.parent
MODELS_DIR = BASE_DIR / "models"
METRICS_PATH = BASE_DIR / "reports" / "metrics.json"
DL_DIR = BASE_DIR / "kaggle_gpu_job" / "output"


def build_hf_model_card(metrics: dict) -> str:
    cfg = metrics.get("experiment_config", {})
    hw = cfg.get("compute_hardware", {})
    sa = metrics.get("short_answer_rubric_calibration", {})
    best_sa_name = sa.get("selected_production_model", "random_forest_regressor")
    best_sa = sa.get("models", {}).get(best_sa_name, {}).get("test_metrics", {})
    mlp_sa = sa.get("models", {}).get("pytorch_neural_mlp", {}).get("test_metrics", {})
    mcq = metrics.get("mcq_classification", {})
    best_mcq_name = mcq.get("selected_production_model", "random_forest")
    best_mcq = mcq.get("models", {}).get(best_mcq_name, {}).get("test_metrics", {})
    ocr = metrics.get("ocr_text_evaluation", {}).get("test_split", {})

    return f"""---
license: mit
tags:
  - exam-grading
  - sentence-transformers
  - automatic-short-answer-grading
  - omr
  - education
  - pytorch
  - scikit-learn
---

# ExamVision AI — Trained Examination Grading Models

Production ML & DL model bundle powering the **ExamVision AI** automated exam scanning and rubric grading platform (Next.js + FastAPI + Neon PostgreSQL).

## Training Hardware & Datasets
- **Training Platform**: `{hw.get("platform", "kaggle_free_gpu")}` (`device={hw.get("device", "cuda")}`, GPU=`{hw.get("gpu_name", "NVIDIA Tesla T4 / P100")}`)
- **Real Short-Answer Corpus (0 synthetic rows)**: `2,530` human-graded university responses (`2,442` `nkazi/MohlerASAG` + `89` Mendeley Essay Marking `MarkingSheetDataset_PG_Obike_OU_Obot_2024.xlsx`)
- **Real Photographed OMR Corpus (0 synthetic sheets)**: `143` real photographed 30-question OMR sheets (`4,290` MCQ bubbles)
- **Split Hygiene**: Stratified 70/15/15 split (`random_state=42`) strictly grouped by `student_id` (zero student leakage) + 5-Fold `StratifiedGroupKFold` CV

## Included Model Artifacts (`models/`)
| File / Directory | Algorithm | Held-Out Test Metrics |
| :--- | :--- | :--- |
| `models/finetuned_sentence_transformer/` | Fine-tuned `sentence-transformers/all-MiniLM-L6-v2` (CosineSimilarityLoss, 4 epochs on Kaggle GPU) | Powers dense 384-dim semantic rubric matching |
| `models/rubric_calibrator.joblib` | `{best_sa_name}` (11 NLP + fine-tuned embedding features) | **MAE = {best_sa.get("mae", "N/A")}** / 5.0, **RMSE = {best_sa.get("rmse", "N/A")}**, **$R^2$ = {best_sa.get("r2", "N/A")}** |
| `models/pytorch_rubric_mlp.pt` | PyTorch `RubricCalibrationMLP` (GPU-trained, CPU-portable state dict) | **MAE = {mlp_sa.get("mae", "N/A")}** / 5.0, **RMSE = {mlp_sa.get("rmse", "N/A")}**, **$R^2$ = {mlp_sa.get("r2", "N/A")}** |
| `models/mcq_classifier.joblib` | `{best_mcq_name}` (14 OpenCV OMR bubble features) | **ROC-AUC = {best_mcq.get("roc_auc_ovr_macro", "N/A")}**, **F1-macro = {best_mcq.get("f1_macro", "N/A")}** |
| `models/bpe_tokenizer.json` | HuggingFace BPE subword tokenizer (`vocab_size=2500`) | Used for subword Jaccard overlap |
| `metrics.json` | Full CV, confusion matrix, regression & OCR metrics | Test CER = `{ocr.get("cer", "N/A")}`, WER = `{ocr.get("wer", "N/A")}`, ROUGE-L = `{ocr.get("rougeL_f1", "N/A")}` |

## Automatic Loading in Render / FastAPI
`ml_pipeline/api_server.py` automatically fetches this repository via `huggingface_hub.snapshot_download("aletheon271/examvision-ai-models")` on startup when deployed on Render.
"""


def main() -> None:
    load_dotenv(EV_DIR / ".env")
    user = (os.getenv("KAGGLE_USERNAME") or "").strip()
    key = (os.getenv("KAGGLE_API_KEY") or os.getenv("KAGGLE_KEY") or "").strip()
    hf_tok = (os.getenv("HF_TOKEN") or "").strip()
    os.environ["KAGGLE_USERNAME"] = user
    os.environ["KAGGLE_KEY"] = key
    os.environ["KAGGLE_API_TOKEN"] = key

    from kaggle.api.kaggle_api_extended import KaggleApi

    api = KaggleApi()
    api.authenticate()
    kernel_ref = f"{user}/examvision-ai-gpu-trainer"

    # Poll Kaggle kernel status until COMPLETE or ERROR
    status_str = ""
    for attempt in range(1, 61):
        st = api.kernels_status(kernel_ref)
        status_str = str(getattr(st, "status", st))
        failure = getattr(st, "failure_message", None) or getattr(st, "failureMessage", None)
        print(f"[poll #{attempt}] Kaggle status: {status_str} | failure={failure}", flush=True)
        low = status_str.lower()
        if "complete" in low:
            break
        if "error" in low or "cancel" in low:
            raise SystemExit(f"Kaggle GPU kernel failed: {status_str} | {failure}")
        time.sleep(15)
    else:
        raise SystemExit(f"Timed out waiting for Kaggle kernel (last status: {status_str})")

    # Download Kaggle GPU output artifacts
    if DL_DIR.exists():
        shutil.rmtree(DL_DIR)
    DL_DIR.mkdir(parents=True, exist_ok=True)
    api.kernels_output(kernel_ref, path=str(DL_DIR))
    print("[kaggle] Downloaded output files:", [p.name for p in DL_DIR.iterdir()], flush=True)

    # Extract GPU-trained models into ml_pipeline/models/ (keeping mcq_classifier.joblib intact!)
    zip_path = DL_DIR / "examvision_gpu_models.zip"
    if zip_path.exists():
        ft_target = MODELS_DIR / "finetuned_sentence_transformer"
        if ft_target.exists():
            shutil.rmtree(ft_target)
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(MODELS_DIR)
        print("[install] Installed Kaggle GPU-trained models into ml_pipeline/models/", flush=True)

    # Merge Kaggle GPU metrics into reports/metrics.json
    gpu_metrics_path = DL_DIR / "gpu_metrics.json"
    metrics = json.loads(METRICS_PATH.read_text(encoding="utf-8")) if METRICS_PATH.exists() else {}
    if gpu_metrics_path.exists():
        gpu_m = json.loads(gpu_metrics_path.read_text(encoding="utf-8"))
        metrics.setdefault("experiment_config", {})["compute_hardware"] = gpu_m["compute_hardware"]
        metrics["experiment_config"]["finetuned_sentence_transformer"] = gpu_m["finetuned_sentence_transformer"]
        metrics["short_answer_rubric_calibration"] = gpu_m["short_answer_rubric_calibration"]
        METRICS_PATH.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
        best_n = gpu_m["short_answer_rubric_calibration"]["selected_production_model"]
        print(
            "[metrics] Updated reports/metrics.json with Kaggle GPU metrics:",
            gpu_m["compute_hardware"],
            best_n,
            gpu_m["short_answer_rubric_calibration"]["models"][best_n]["test_metrics"],
            flush=True,
        )

    # Publish upgraded GPU-trained models + rich README.md Model Card to Hugging Face Hub
    if hf_tok:
        hf = HfApi(token=hf_tok)
        hf_user = hf.whoami()["name"]
        repo_id = f"{hf_user}/examvision-ai-models"
        card_path = DL_DIR / "README.md"
        card_path.write_text(build_hf_model_card(metrics), encoding="utf-8")
        hf.upload_file(
            path_or_fileobj=str(card_path),
            path_in_repo="README.md",
            repo_id=repo_id,
            repo_type="model",
            commit_message="Add ExamVision AI Model Card with Kaggle GPU metrics",
        )
        hf.upload_folder(
            folder_path=str(MODELS_DIR),
            repo_id=repo_id,
            repo_type="model",
            path_in_repo="models",
            commit_message="Publish Kaggle GPU-trained Sentence-Transformer, RandomForest, and PyTorch MLP",
        )
        hf.upload_file(
            path_or_fileobj=str(METRICS_PATH),
            path_in_repo="metrics.json",
            repo_id=repo_id,
            repo_type="model",
            commit_message="Update metrics.json with Kaggle GPU run results",
        )
        print(f"[hf] Published Kaggle GPU models & Model Card to https://huggingface.co/{repo_id}", flush=True)


if __name__ == "__main__":
    main()
