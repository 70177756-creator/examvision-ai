"""
04_train_evaluate.py — Grouped Stratified Splits, 5-Fold CV, ML Baselines & Full Evaluation
===========================================================================================
- Performs leak-free stratified (class-balanced) 70 / 15 / 15 train/val/test split
  (`random_state=42`) grouped strictly by `student_id`, plus 5-Fold Cross-Validation.
- Trains classical ML baselines:
    * MCQ OMR Classification: Logistic Regression & Random Forest
    * Short-Answer Rubric Score Calibration: Ridge Regression, Lasso Regression & Random Forest
- Outputs comprehensive evaluation metrics to `reports/metrics.json`:
    * Classification: Confusion Matrix, Precision, Recall, F1-Score, ROC-AUC, Accuracy
    * Regression: MAE, RMSE, R^2
    * OCR Text Quality: CER (Character Error Rate), WER (Word Error Rate), ROUGE-1/2/L
- Persists best trained pipelines to `models/` for FastAPI real-time inference.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import joblib
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from rouge_score import rouge_scorer
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.linear_model import Lasso, LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    mean_squared_error,
    precision_score,
    r2_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder, StandardScaler

BASE_DIR = Path(__file__).resolve().parent
PROCESSED_DIR = BASE_DIR / "data" / "processed"
REPORTS_DIR = BASE_DIR / "reports"
MODELS_DIR = BASE_DIR / "models"

RANDOM_STATE = 42

MCQ_FEATURE_COLS = [
    "fill_A",
    "fill_B",
    "fill_C",
    "fill_D",
    "dark_A",
    "dark_B",
    "dark_C",
    "dark_D",
    "max_strength",
    "second_strength",
    "strength_margin",
    "filled_bubbles_count",
    "bubble_entropy",
    "argmax_choice_idx",
]

SHORT_ANSWER_FEATURE_COLS = [
    "emb_cosine_sim",
    "emb_l2_dist",
    "tfidf_ngram_cosine",
    "unigram_f1",
    "bigram_f1",
    "trigram_f1",
    "bpe_subword_jaccard",
    "rubric_keyword_coverage",
    "word_length_ratio",
    "student_word_count",
    "student_bpe_token_count",
]


def stratified_grouped_split_70_15_15(
    df: pd.DataFrame,
    strata_series: pd.Series,
    group_col: str = "student_id",
    random_state: int = RANDOM_STATE,
) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, Dict[str, Any]]:
    """
    Perform a class-balanced 70% / 15% / 15% train/val/test split grouped strictly by `student_id`.
    Guarantees zero student overlap across splits.
    """
    temp = pd.DataFrame({group_col: df[group_col].values, "_stratum": strata_series.values})
    student_strata = (
        temp.groupby(group_col)["_stratum"]
        .agg(lambda s: s.mode().iloc[0] if not s.mode().empty else s.iloc[0])
        .reset_index()
    )

    # Guard rare strata with < 4 students so stratified split never errors
    counts = student_strata["_stratum"].value_counts()
    rare_vals = counts[counts < 4].index
    if len(rare_vals) > 0:
        fallback_val = counts.idxmax()
        student_strata.loc[student_strata["_stratum"].isin(rare_vals), "_stratum"] = fallback_val

    train_stu, temp_stu = train_test_split(
        student_strata,
        test_size=0.30,
        stratify=student_strata["_stratum"],
        random_state=random_state,
    )

    temp_counts = temp_stu["_stratum"].value_counts()
    can_stratify_second = bool((temp_counts >= 2).all())
    val_stu, test_stu = train_test_split(
        temp_stu,
        test_size=0.50,
        stratify=temp_stu["_stratum"] if can_stratify_second else None,
        random_state=random_state,
    )

    s_train = set(train_stu[group_col])
    s_val = set(val_stu[group_col])
    s_test = set(test_stu[group_col])

    # Explicit student non-leakage assertions
    assert not (s_train & s_val), "Data leakage detected between train and val students!"
    assert not (s_train & s_test), "Data leakage detected between train and test students!"
    assert not (s_val & s_test), "Data leakage detected between val and test students!"

    train_df = df[df[group_col].isin(s_train)].reset_index(drop=True)
    val_df = df[df[group_col].isin(s_val)].reset_index(drop=True)
    test_df = df[df[group_col].isin(s_test)].reset_index(drop=True)

    total = len(df)
    split_summary = {
        "random_state": random_state,
        "grouped_by": group_col,
        "zero_student_leakage_verified": True,
        "unique_students": {
            "train": len(s_train),
            "val": len(s_val),
            "test": len(s_test),
        },
        "row_counts": {
            "train": len(train_df),
            "val": len(val_df),
            "test": len(test_df),
        },
        "row_proportions": {
            "train": round(len(train_df) / total, 4),
            "val": round(len(val_df) / total, 4),
            "test": round(len(test_df) / total, 4),
        },
    }
    return train_df, val_df, test_df, split_summary


# =============================================================================
# OCR TEXT METRICS: CER, WER & ROUGE
# =============================================================================

def levenshtein_distance(seq_a: Sequence[Any], seq_b: Sequence[Any]) -> int:
    """Space-efficient dynamic programming edit distance for characters or words."""
    n, m = len(seq_a), len(seq_b)
    if n == 0:
        return m
    if m == 0:
        return n
    prev = list(range(m + 1))
    curr = [0] * (m + 1)
    for i in range(1, n + 1):
        curr[0] = i
        a_i = seq_a[i - 1]
        for j in range(1, m + 1):
            cost = 0 if a_i == seq_b[j - 1] else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev, curr = curr, prev
    return prev[m]


def evaluate_ocr_metrics(references: Sequence[str], hypotheses: Sequence[str]) -> Dict[str, Any]:
    """Compute corpus-level CER, WER, and ROUGE-1 / ROUGE-2 / ROUGE-L F1 scores."""
    total_char_edits = 0
    total_chars = 0
    total_word_edits = 0
    total_words = 0

    scorer = rouge_scorer.RougeScorer(["rouge1", "rouge2", "rougeL"], use_stemmer=True)
    r1_list, r2_list, rl_list = [], [], []

    for ref, hyp in zip(references, hypotheses):
        ref_s = str(ref).strip()
        hyp_s = str(hyp).strip()
        if not ref_s:
            continue

        total_char_edits += levenshtein_distance(list(ref_s), list(hyp_s))
        total_chars += len(ref_s)

        ref_words = ref_s.split()
        hyp_words = hyp_s.split()
        total_word_edits += levenshtein_distance(ref_words, hyp_words)
        total_words += len(ref_words)

        scores = scorer.score(ref_s, hyp_s)
        r1_list.append(scores["rouge1"].fmeasure)
        r2_list.append(scores["rouge2"].fmeasure)
        rl_list.append(scores["rougeL"].fmeasure)

    cer = float(total_char_edits / max(1, total_chars))
    wer = float(total_word_edits / max(1, total_words))
    return {
        "samples_evaluated": len(r1_list),
        "cer": round(cer, 5),
        "wer": round(wer, 5),
        "rouge1_f1": round(float(np.mean(r1_list)) if r1_list else 0.0, 5),
        "rouge2_f1": round(float(np.mean(r2_list)) if r2_list else 0.0, 5),
        "rougeL_f1": round(float(np.mean(rl_list)) if rl_list else 0.0, 5),
    }


# =============================================================================
# CLASSIFICATION & REGRESSION TRAINING + 5-FOLD CV
# =============================================================================

def evaluate_classifier(
    model: Any,
    X_eval: np.ndarray,
    y_eval: np.ndarray,
    class_names: List[str],
) -> Dict[str, Any]:
    """Compute Confusion Matrix, Precision, Recall, F1, Accuracy, and Multi-class OvR ROC-AUC."""
    y_pred = model.predict(X_eval)
    y_prob = model.predict_proba(X_eval)

    cm = confusion_matrix(y_eval, y_pred, labels=list(range(len(class_names))))
    per_prec = precision_score(y_eval, y_pred, average=None, zero_division=0)
    per_rec = recall_score(y_eval, y_pred, average=None, zero_division=0)
    per_f1 = f1_score(y_eval, y_pred, average=None, zero_division=0)

    try:
        roc_macro = float(roc_auc_score(y_eval, y_prob, multi_class="ovr", average="macro"))
        roc_weighted = float(roc_auc_score(y_eval, y_prob, multi_class="ovr", average="weighted"))
    except ValueError:
        roc_macro, roc_weighted = 0.0, 0.0

    return {
        "accuracy": round(float(accuracy_score(y_eval, y_pred)), 5),
        "precision_macro": round(float(precision_score(y_eval, y_pred, average="macro", zero_division=0)), 5),
        "precision_weighted": round(float(precision_score(y_eval, y_pred, average="weighted", zero_division=0)), 5),
        "recall_macro": round(float(recall_score(y_eval, y_pred, average="macro", zero_division=0)), 5),
        "recall_weighted": round(float(recall_score(y_eval, y_pred, average="weighted", zero_division=0)), 5),
        "f1_macro": round(float(f1_score(y_eval, y_pred, average="macro", zero_division=0)), 5),
        "f1_weighted": round(float(f1_score(y_eval, y_pred, average="weighted", zero_division=0)), 5),
        "roc_auc_ovr_macro": round(roc_macro, 5),
        "roc_auc_ovr_weighted": round(roc_weighted, 5),
        "class_labels": class_names,
        "confusion_matrix": cm.tolist(),
        "per_class_metrics": {
            cls_name: {
                "precision": round(float(per_prec[idx]), 5),
                "recall": round(float(per_rec[idx]), 5),
                "f1_score": round(float(per_f1[idx]), 5),
            }
            for idx, cls_name in enumerate(class_names)
        },
    }


def detect_training_hardware() -> Dict[str, Any]:
    """Detect whether training is running on Google Colab GPU, Kaggle Free GPU, or Local Dev CPU."""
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

    platform = "google_colab_gpu" if in_colab else ("kaggle_free_gpu" if in_kaggle else "local_dev")
    return {
        "platform": platform,
        "device": device,
        "gpu_name": gpu_name,
        "cuda_available": bool(device == "cuda"),
    }


class RubricCalibrationMLP(nn.Module):
    """PyTorch Neural Rubric Calibrator trained on Colab/Kaggle GPUs and portable to Render/HF CPU."""

    def __init__(self, in_features: int) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.LayerNorm(in_features),
            nn.Linear(in_features, 128),
            nn.GELU(),
            nn.Dropout(0.20),
            nn.Linear(128, 32),
            nn.GELU(),
            nn.Linear(32, 1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x).squeeze(-1)


def train_pytorch_rubric_mlp(
    X_train: np.ndarray,
    y_train: np.ndarray,
    X_val: np.ndarray,
    y_val: np.ndarray,
    X_test: np.ndarray,
    y_test: np.ndarray,
    device_str: str,
    epochs: int = 90,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Train PyTorch Neural Rubric Calibrator on CUDA (Colab/Kaggle) or CPU (Local Dev)."""
    torch.manual_seed(RANDOM_STATE)
    np.random.seed(RANDOM_STATE)

    mean = X_train.mean(axis=0, keepdims=True)
    std = X_train.std(axis=0, keepdims=True) + 1e-6

    Xtr_n = ((X_train - mean) / std).astype(np.float32)
    Xva_n = ((X_val - mean) / std).astype(np.float32)
    Xte_n = ((X_test - mean) / std).astype(np.float32)

    device = torch.device(device_str)
    model = RubricCalibrationMLP(in_features=X_train.shape[1]).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-2)
    loss_fn = nn.SmoothL1Loss()

    t_Xtr = torch.from_numpy(Xtr_n).to(device)
    t_ytr = torch.from_numpy(y_train.astype(np.float32)).to(device)
    t_Xva = torch.from_numpy(Xva_n).to(device)

    best_val_rmse = float("inf")
    best_state: Optional[Dict[str, torch.Tensor]] = None

    for _ in range(epochs):
        model.train()
        optimizer.zero_grad()
        preds = model(t_Xtr)
        loss = loss_fn(preds, t_ytr)
        loss.backward()
        optimizer.step()

        model.eval()
        with torch.no_grad():
            val_preds = model(t_Xva).cpu().numpy()
            val_m = evaluate_regressor(y_val, val_preds, max_score=5.0)
            if val_m["rmse"] < best_val_rmse:
                best_val_rmse = val_m["rmse"]
                best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

    if best_state is not None:
        model.load_state_dict(best_state)
    model.to("cpu").eval()

    with torch.no_grad():
        val_final = model(torch.from_numpy(Xva_n)).numpy()
        test_final = model(torch.from_numpy(Xte_n)).numpy()

    metrics_out = {
        "trained_on_device": device_str,
        "validation_metrics": evaluate_regressor(y_val, val_final, max_score=5.0),
        "test_metrics": evaluate_regressor(y_test, test_final, max_score=5.0),
    }
    checkpoint = {
        "state_dict": {k: v.cpu() for k, v in model.state_dict().items()},
        "in_features": int(X_train.shape[1]),
        "feature_mean": mean.squeeze(0).tolist(),
        "feature_std": std.squeeze(0).tolist(),
        "feature_cols": SHORT_ANSWER_FEATURE_COLS,
        "scale_max": 5.0,
    }
    return metrics_out, checkpoint


def finetune_sentence_transformer_on_gpu(
    sa_train: pd.DataFrame,
    device_str: str,
    epochs: int = 2,
) -> Optional[str]:
    """
    Fine-tune `all-MiniLM-L6-v2` bi-encoder using CosineSimilarityLoss on the 70% training split
    (ideal for Google Colab T4 / Kaggle P100 free GPUs). Saves portable weights into `models/`.
    """
    from sentence_transformers import InputExample, SentenceTransformer, losses
    from torch.utils.data import DataLoader

    base_name = os.getenv("SENTENCE_TRANSFORMER_MODEL", "sentence-transformers/all-MiniLM-L6-v2")
    out_dir = MODELS_DIR / "finetuned_sentence_transformer"
    print(f"[04_train_evaluate] Fine-tuning {base_name} on {device_str} for {epochs} epochs ...")

    st_model = SentenceTransformer(base_name, device=device_str)
    examples = [
        InputExample(
            texts=[str(r["student_clean"]), str(r["reference_clean"])],
            label=float(np.clip(r["normalized_score"], 0.0, 1.0)),
        )
        for _, r in sa_train.iterrows()
    ]
    train_loader = DataLoader(examples, shuffle=True, batch_size=32)
    train_loss = losses.CosineSimilarityLoss(st_model)
    st_model.fit(
        train_objectives=[(train_loader, train_loss)],
        epochs=epochs,
        warmup_steps=max(5, int(0.1 * len(train_loader) * epochs)),
        show_progress_bar=True,
    )
    out_dir.mkdir(parents=True, exist_ok=True)
    st_model.save(str(out_dir))
    print(f"[04_train_evaluate] Saved GPU fine-tuned Sentence-Transformer to {out_dir}")
    return str(out_dir.relative_to(BASE_DIR)).replace("\\", "/")


def evaluate_regressor(y_true: np.ndarray, y_pred: np.ndarray, max_score: float = 5.0) -> Dict[str, float]:
    """Compute MAE, RMSE, and R^2 on clipped rubric predictions."""
    clipped = np.clip(y_pred, 0.0, max_score)
    mae = float(mean_absolute_error(y_true, clipped))
    rmse = float(np.sqrt(mean_squared_error(y_true, clipped)))
    r2 = float(r2_score(y_true, clipped))
    return {
        "mae": round(mae, 5),
        "rmse": round(rmse, 5),
        "r2": round(r2, 5),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="ExamVision AI — Step 04 Model Training & Evaluation")
    parser.add_argument(
        "--finetune-st-gpu",
        action="store_true",
        help="Fine-tune Sentence-Transformer bi-encoder (recommended on Google Colab / Kaggle Free GPUs)",
    )
    parser.add_argument("--st-epochs", type=int, default=2, help="Epochs for Sentence-Transformer GPU fine-tuning")
    parser.add_argument("--mlp-epochs", type=int, default=110, help="Epochs for PyTorch Neural Rubric Calibrator")
    args = parser.parse_args()

    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    MODELS_DIR.mkdir(parents=True, exist_ok=True)

    hw_info = detect_training_hardware()
    print(
        f"[04_train_evaluate] Hardware detected: platform={hw_info['platform']}, "
        f"device={hw_info['device']}, gpu={hw_info['gpu_name']}"
    )

    mcq_df = pd.read_csv(PROCESSED_DIR / "mcq_features_processed.csv")
    sa_df = pd.read_csv(PROCESSED_DIR / "short_answer_features_processed.csv")

    # =========================================================================
    # 1. MCQ CLASSIFICATION (70/15/15 Grouped Stratified Split + 5-Fold CV)
    # =========================================================================
    le = LabelEncoder()
    mcq_df["target_idx"] = le.fit_transform(mcq_df["marked_option"].astype(str))
    mcq_classes = list(le.classes_)

    mcq_train, mcq_val, mcq_test, mcq_split_info = stratified_grouped_split_70_15_15(
        mcq_df, mcq_df["marked_option"], group_col="student_id", random_state=RANDOM_STATE
    )

    X_mcq_all = mcq_df[MCQ_FEATURE_COLS].to_numpy(dtype=np.float64)
    y_mcq_all = mcq_df["target_idx"].to_numpy(dtype=int)
    g_mcq_all = mcq_df["student_id"].to_numpy(dtype=str)

    X_mcq_tr = mcq_train[MCQ_FEATURE_COLS].to_numpy(dtype=np.float64)
    y_mcq_tr = mcq_train["target_idx"].to_numpy(dtype=int)
    X_mcq_va = mcq_val[MCQ_FEATURE_COLS].to_numpy(dtype=np.float64)
    y_mcq_va = mcq_val["target_idx"].to_numpy(dtype=int)
    X_mcq_te = mcq_test[MCQ_FEATURE_COLS].to_numpy(dtype=np.float64)
    y_mcq_te = mcq_test["target_idx"].to_numpy(dtype=int)

    mcq_candidates = {
        "logistic_regression": Pipeline(
            [
                ("scaler", StandardScaler()),
                (
                    "clf",
                    LogisticRegression(
                        C=2.0,
                        max_iter=1500,
                        class_weight="balanced",
                        random_state=RANDOM_STATE,
                    ),
                ),
            ]
        ),
        "random_forest": Pipeline(
            [
                (
                    "clf",
                    RandomForestClassifier(
                        n_estimators=250,
                        max_depth=12,
                        class_weight="balanced",
                        random_state=RANDOM_STATE,
                    ),
                )
            ]
        ),
    }

    sgkf_mcq = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=RANDOM_STATE)
    mcq_results: Dict[str, Any] = {}
    best_mcq_name = ""
    best_mcq_val_f1 = -1.0
    best_mcq_model: Any = None

    for name, pipe in mcq_candidates.items():
        # 5-Fold Stratified Group Cross-Validation
        cv_f1s, cv_accs, cv_aucs = [], [], []
        for tr_idx, va_idx in sgkf_mcq.split(X_mcq_all, y_mcq_all, g_mcq_all):
            pipe.fit(X_mcq_all[tr_idx], y_mcq_all[tr_idx])
            fold_metrics = evaluate_classifier(pipe, X_mcq_all[va_idx], y_mcq_all[va_idx], mcq_classes)
            cv_f1s.append(fold_metrics["f1_macro"])
            cv_accs.append(fold_metrics["accuracy"])
            cv_aucs.append(fold_metrics["roc_auc_ovr_macro"])

        # Fit on 70% Train, evaluate on 15% Val and 15% Test
        pipe.fit(X_mcq_tr, y_mcq_tr)
        val_m = evaluate_classifier(pipe, X_mcq_va, y_mcq_va, mcq_classes)
        test_m = evaluate_classifier(pipe, X_mcq_te, y_mcq_te, mcq_classes)

        mcq_results[name] = {
            "cv_5fold": {
                "f1_macro_mean": round(float(np.mean(cv_f1s)), 5),
                "f1_macro_std": round(float(np.std(cv_f1s)), 5),
                "accuracy_mean": round(float(np.mean(cv_accs)), 5),
                "roc_auc_ovr_macro_mean": round(float(np.mean(cv_aucs)), 5),
            },
            "validation_metrics": val_m,
            "test_metrics": test_m,
        }
        if val_m["f1_macro"] > best_mcq_val_f1:
            best_mcq_val_f1 = val_m["f1_macro"]
            best_mcq_name = name
            best_mcq_model = pipe

    joblib.dump(
        {
            "model": best_mcq_model,
            "label_encoder": le,
            "feature_cols": MCQ_FEATURE_COLS,
            "model_name": best_mcq_name,
        },
        MODELS_DIR / "mcq_classifier.joblib",
    )

    # =========================================================================
    # 2. SHORT-ANSWER RUBRIC CALIBRATION (70/15/15 Grouped Split + 5-Fold CV)
    # =========================================================================
    # Create stratified score quartile bins so grouped split balances rubric score distribution
    sa_df["score_bin"] = pd.qcut(sa_df["normalized_score"], q=4, labels=False, duplicates="drop")

    sa_train, sa_val, sa_test, sa_split_info = stratified_grouped_split_70_15_15(
        sa_df, sa_df["score_bin"], group_col="student_id", random_state=RANDOM_STATE
    )

    X_sa_all = sa_df[SHORT_ANSWER_FEATURE_COLS].to_numpy(dtype=np.float64)
    y_sa_all = (sa_df["normalized_score"].to_numpy(dtype=np.float64)) * 5.0  # Standardized 0..5 rubric scale
    b_sa_all = sa_df["score_bin"].to_numpy(dtype=int)
    g_sa_all = sa_df["student_id"].to_numpy(dtype=str)

    X_sa_tr = sa_train[SHORT_ANSWER_FEATURE_COLS].to_numpy(dtype=np.float64)
    y_sa_tr = sa_train["normalized_score"].to_numpy(dtype=np.float64) * 5.0
    X_sa_va = sa_val[SHORT_ANSWER_FEATURE_COLS].to_numpy(dtype=np.float64)
    y_sa_va = sa_val["normalized_score"].to_numpy(dtype=np.float64) * 5.0
    X_sa_te = sa_test[SHORT_ANSWER_FEATURE_COLS].to_numpy(dtype=np.float64)
    y_sa_te = sa_test["normalized_score"].to_numpy(dtype=np.float64) * 5.0

    reg_candidates = {
        "ridge_regression": Pipeline(
            [("scaler", StandardScaler()), ("reg", Ridge(alpha=3.0, random_state=RANDOM_STATE))]
        ),
        "lasso_regression": Pipeline(
            [("scaler", StandardScaler()), ("reg", Lasso(alpha=0.02, max_iter=5000, random_state=RANDOM_STATE))]
        ),
        "random_forest_regressor": Pipeline(
            [
                (
                    "reg",
                    RandomForestRegressor(
                        n_estimators=250,
                        max_depth=7,
                        min_samples_leaf=3,
                        random_state=RANDOM_STATE,
                    ),
                )
            ]
        ),
    }

    sgkf_sa = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=RANDOM_STATE)
    reg_results: Dict[str, Any] = {}
    best_reg_name = ""
    best_reg_val_rmse = float("inf")
    best_reg_model: Any = None

    for name, pipe in reg_candidates.items():
        cv_maes, cv_rmses, cv_r2s = [], [], []
        for tr_idx, va_idx in sgkf_sa.split(X_sa_all, b_sa_all, g_sa_all):
            pipe.fit(X_sa_all[tr_idx], y_sa_all[tr_idx])
            preds_fold = pipe.predict(X_sa_all[va_idx])
            fm = evaluate_regressor(y_sa_all[va_idx], preds_fold, max_score=5.0)
            cv_maes.append(fm["mae"])
            cv_rmses.append(fm["rmse"])
            cv_r2s.append(fm["r2"])

        pipe.fit(X_sa_tr, y_sa_tr)
        val_m = evaluate_regressor(y_sa_va, pipe.predict(X_sa_va), max_score=5.0)
        test_m = evaluate_regressor(y_sa_te, pipe.predict(X_sa_te), max_score=5.0)

        reg_results[name] = {
            "cv_5fold": {
                "mae_mean": round(float(np.mean(cv_maes)), 5),
                "mae_std": round(float(np.std(cv_maes)), 5),
                "rmse_mean": round(float(np.mean(cv_rmses)), 5),
                "rmse_std": round(float(np.std(cv_rmses)), 5),
                "r2_mean": round(float(np.mean(cv_r2s)), 5),
            },
            "validation_metrics": val_m,
            "test_metrics": test_m,
        }
        if val_m["rmse"] < best_reg_val_rmse:
            best_reg_val_rmse = val_m["rmse"]
            best_reg_name = name
            best_reg_model = pipe

    # Train PyTorch Neural Rubric Calibrator (runs on CUDA on Colab/Kaggle GPUs, portable CPU state_dict for Render/HF)
    mlp_metrics, mlp_ckpt = train_pytorch_rubric_mlp(
        X_train=X_sa_tr,
        y_train=y_sa_tr,
        X_val=X_sa_va,
        y_val=y_sa_va,
        X_test=X_sa_te,
        y_test=y_sa_te,
        device_str=hw_info["device"],
        epochs=args.mlp_epochs,
    )
    torch.save(mlp_ckpt, MODELS_DIR / "pytorch_rubric_mlp.pt")
    reg_results["pytorch_neural_mlp"] = mlp_metrics

    finetuned_st_path: Optional[str] = None
    if args.finetune_st_gpu:
        finetuned_st_path = finetune_sentence_transformer_on_gpu(
            sa_train=sa_train,
            device_str=hw_info["device"],
            epochs=args.st_epochs,
        )

    # Compute validation residual SD to calibrate prediction confidence intervals at inference
    val_residuals = np.abs(y_sa_va - np.clip(best_reg_model.predict(X_sa_va), 0.0, 5.0))
    residual_sd = float(np.std(val_residuals)) if len(val_residuals) > 1 else 0.45

    joblib.dump(
        {
            "model": best_reg_model,
            "feature_cols": SHORT_ANSWER_FEATURE_COLS,
            "model_name": best_reg_name,
            "scale_max": 5.0,
            "val_residual_sd": residual_sd,
            "trained_on": hw_info,
        },
        MODELS_DIR / "rubric_calibrator.joblib",
    )

    # =========================================================================
    # 3. OCR TEXT EVALUATION (CER, WER, ROUGE-1 / ROUGE-2 / ROUGE-L)
    # =========================================================================
    ocr_metrics_test = evaluate_ocr_metrics(
        references=sa_test["student_clean"].tolist(),
        hypotheses=sa_test["ocr_student_clean"].tolist(),
    )
    ocr_metrics_full = evaluate_ocr_metrics(
        references=sa_df["student_clean"].tolist(),
        hypotheses=sa_df["ocr_student_clean"].tolist(),
    )

    # Save complete metrics report
    metrics_payload = {
        "experiment_config": {
            "random_state": RANDOM_STATE,
            "split_ratio": "70/15/15 (train/val/test)",
            "group_column": "student_id",
            "cross_validation_folds": 5,
            "compute_hardware": hw_info,
            "finetuned_sentence_transformer": finetuned_st_path,
        },
        "splits": {
            "mcq_classification_split": mcq_split_info,
            "short_answer_regression_split": sa_split_info,
        },
        "mcq_classification": {
            "selected_production_model": best_mcq_name,
            "models": mcq_results,
        },
        "short_answer_rubric_calibration": {
            "selected_production_model": best_reg_name,
            "models": reg_results,
        },
        "ocr_text_evaluation": {
            "test_split": ocr_metrics_test,
            "full_corpus": ocr_metrics_full,
        },
    }

    metrics_path = REPORTS_DIR / "metrics.json"
    metrics_path.write_text(json.dumps(metrics_payload, indent=2), encoding="utf-8")

    best_mcq_test = mcq_results[best_mcq_name]["test_metrics"]
    best_reg_test = reg_results[best_reg_name]["test_metrics"]
    print(f"[04_train_evaluate] Saved full evaluation metrics to {metrics_path}")
    print(
        f"[04_train_evaluate] Best MCQ Model ({best_mcq_name}) -> "
        f"Test F1-macro={best_mcq_test['f1_macro']:.4f}, ROC-AUC={best_mcq_test['roc_auc_ovr_macro']:.4f}"
    )
    print(
        f"[04_train_evaluate] Best Rubric Model ({best_reg_name}) -> "
        f"Test MAE={best_reg_test['mae']:.4f}, RMSE={best_reg_test['rmse']:.4f}, R2={best_reg_test['r2']:.4f}"
    )
    print(
        f"[04_train_evaluate] OCR Metrics (Test) -> "
        f"CER={ocr_metrics_test['cer']:.4f}, WER={ocr_metrics_test['wer']:.4f}, ROUGE-L={ocr_metrics_test['rougeL_f1']:.4f}"
    )


if __name__ == "__main__":
    main()
