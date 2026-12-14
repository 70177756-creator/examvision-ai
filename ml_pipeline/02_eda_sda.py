"""
02_eda_sda.py — Automated Exploratory Data Analysis (EDA) & Statistical Data Analysis (SDA)
==========================================================================================
Audits raw short-answer exam CSVs and MCQ bubble sheet images:
  - Missing values & duplicate record checks
  - Image resolution, brightness, contrast, and Laplacian variance blur audit via OpenCV
  - Class balance analysis (MCQ options & Short-Answer rubric tiers)
  - Descriptive statistics: Mean, Median, Mode, Standard Deviation (SD), Skewness, IQR
  - Outlier detection using both 1.5x IQR fences and Z-score (|Z| > 3.0 & |Z| > 2.5)
  - Visual charts saved to `reports/eda/` (histograms, box plots, correlation heatmap, class balance)
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List

import cv2
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
from scipy import stats

BASE_DIR = Path(__file__).resolve().parent
RAW_DIR = BASE_DIR / "data" / "raw"
REPORTS_EDA_DIR = BASE_DIR / "reports" / "eda"
BLUR_THRESHOLD = 85.0


def compute_descriptive_and_outliers(series: pd.Series, name: str) -> Dict[str, Any]:
    """Compute Mean, Median, Mode, SD, IQR outliers, and Z-score outliers for a numeric series."""
    clean = pd.to_numeric(series, errors="coerce").dropna()
    if clean.empty:
        return {"feature": name, "count": 0}

    mean_val = float(clean.mean())
    median_val = float(clean.median())
    mode_res = clean.round(2).mode()
    mode_val = float(mode_res.iloc[0]) if not mode_res.empty else median_val
    sd_val = float(clean.std(ddof=1)) if len(clean) > 1 else 0.0

    q1 = float(clean.quantile(0.25))
    q3 = float(clean.quantile(0.75))
    iqr = q3 - q1
    lower_fence = q1 - 1.5 * iqr
    upper_fence = q3 + 1.5 * iqr
    iqr_outliers = clean[(clean < lower_fence) | (clean > upper_fence)]

    if sd_val > 1e-12:
        z_scores = np.abs((clean - mean_val) / sd_val)
        z3_outliers = clean[z_scores > 3.0]
        z25_outliers = clean[z_scores > 2.5]
    else:
        z3_outliers = pd.Series([], dtype=float)
        z25_outliers = pd.Series([], dtype=float)

    return {
        "feature": name,
        "count": int(len(clean)),
        "mean": round(mean_val, 4),
        "median": round(median_val, 4),
        "mode": round(mode_val, 4),
        "std_dev": round(sd_val, 4),
        "min": round(float(clean.min()), 4),
        "q1": round(q1, 4),
        "q3": round(q3, 4),
        "max": round(float(clean.max()), 4),
        "iqr": round(iqr, 4),
        "skewness": round(float(stats.skew(clean)), 4) if len(clean) > 2 else 0.0,
        "iqr_bounds": [round(lower_fence, 4), round(upper_fence, 4)],
        "iqr_outlier_count": int(len(iqr_outliers)),
        "iqr_outlier_examples": [round(float(x), 3) for x in iqr_outliers.head(5).tolist()],
        "zscore_gt3_outlier_count": int(len(z3_outliers)),
        "zscore_gt2_5_outlier_count": int(len(z25_outliers)),
    }


def audit_images_with_opencv(sheets_df: pd.DataFrame) -> pd.DataFrame:
    """Inspect every raw exam sheet image directly with OpenCV for resolution, blur, and contrast."""
    records: List[Dict[str, Any]] = []
    for _, row in sheets_df.iterrows():
        img_path = BASE_DIR / str(row["image_path"])
        img = cv2.imread(str(img_path))
        if img is None:
            continue
        h, w = img.shape[:2]
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        brightness = float(gray.mean())
        contrast_sd = float(gray.std())
        records.append(
            {
                "sheet_id": row["sheet_id"],
                "student_id": row["student_id"],
                "width": w,
                "height": h,
                "megapixels": round((w * h) / 1e6, 4),
                "laplacian_variance": round(lap_var, 3),
                "mean_brightness": round(brightness, 3),
                "contrast_sd": round(contrast_sd, 3),
                "is_blurry": bool(lap_var < BLUR_THRESHOLD),
            }
        )
    return pd.DataFrame(records)


def main() -> None:
    REPORTS_EDA_DIR.mkdir(parents=True, exist_ok=True)
    sns.set_theme(style="whitegrid", palette="deep")

    sa_path = RAW_DIR / "short_answer_submissions_raw.csv"
    sheets_path = RAW_DIR / "mcq_sheets_metadata_raw.csv"
    bubbles_path = RAW_DIR / "mcq_bubbles_raw.csv"

    if not sa_path.exists() or not sheets_path.exists():
        raise FileNotFoundError("Raw datasets missing. Run `01_data_prep.py` first.")

    sa_df = pd.read_csv(sa_path)
    sheets_raw_df = pd.read_csv(sheets_path)
    bubbles_df = pd.read_csv(bubbles_path)

    # 1. Missing values & duplicate audits
    sa_missing = {
        col: {
            "missing_count": int(sa_df[col].isna().sum()),
            "missing_pct": round(float(sa_df[col].isna().mean() * 100.0), 3),
        }
        for col in sa_df.columns
    }
    exact_duplicates = int(sa_df.duplicated().sum())
    key_duplicates = int(sa_df.duplicated(subset=["student_id", "question_id", "source_dataset"]).sum())

    # 2. Enrich text & rubric diagnostic features for EDA correlation analysis
    sa_df["student_word_count"] = sa_df["student_answer"].fillna("").astype(str).apply(lambda s: len(s.split()))
    sa_df["reference_word_count"] = sa_df["reference_answer"].fillna("").astype(str).apply(lambda s: len(s.split()))
    sa_df["student_char_len"] = sa_df["student_answer"].fillna("").astype(str).apply(len)

    def keyword_hit_ratio(row: pd.Series) -> float:
        kws = [k.strip().lower() for k in str(row.get("rubric_keywords", "")).split(";") if k.strip()]
        if not kws:
            return 0.0
        ans = str(row.get("student_answer", "")).lower()
        return sum(1 for k in kws if k in ans) / len(kws)

    sa_df["keyword_overlap_ratio"] = sa_df.apply(keyword_hit_ratio, axis=1)
    sa_df["score_pct"] = (pd.to_numeric(sa_df["score"], errors="coerce") / sa_df["max_score"].replace(0, 5.0)) * 100.0
    sa_df["grade_tier"] = pd.cut(
        sa_df["score"],
        bins=[-1.0, 1.5, 3.0, 4.2, 100.0],
        labels=["Low (0-1.5)", "Partial (1.5-3.0)", "Good (3.0-4.2)", "Excellent (4.2+)"],
    )

    # 3. OpenCV image resolution & blur audit
    img_audit_df = audit_images_with_opencv(sheets_raw_df)
    sheet_acc = bubbles_df.groupby("sheet_id")["is_correct"].mean().rename("sheet_mcq_accuracy")
    img_audit_df = img_audit_df.merge(sheet_acc, on="sheet_id", how="left")

    # 4. Class balance checks
    mcq_class_counts = bubbles_df["marked_option"].value_counts().to_dict()
    mcq_class_pct = (bubbles_df["marked_option"].value_counts(normalize=True) * 100.0).round(2).to_dict()
    grade_tier_counts = sa_df["grade_tier"].value_counts().astype(int).to_dict()

    # 5. SDA: Mean, Median, Mode, SD, IQR & Z-Score Outliers
    sda_stats = {
        "short_answer_score": compute_descriptive_and_outliers(sa_df["score"], "short_answer_score"),
        "student_word_count": compute_descriptive_and_outliers(sa_df["student_word_count"], "student_word_count"),
        "keyword_overlap_ratio": compute_descriptive_and_outliers(sa_df["keyword_overlap_ratio"], "keyword_overlap_ratio"),
        "image_laplacian_variance": compute_descriptive_and_outliers(
            img_audit_df["laplacian_variance"], "image_laplacian_variance"
        ),
        "image_mean_brightness": compute_descriptive_and_outliers(
            img_audit_df["mean_brightness"], "image_mean_brightness"
        ),
        "sheet_mcq_accuracy": compute_descriptive_and_outliers(
            img_audit_df["sheet_mcq_accuracy"], "sheet_mcq_accuracy"
        ),
    }

    # =========================================================================
    # Visual Chart 1: Histograms + Mean / Median / Mode markers
    # =========================================================================
    fig, axes = plt.subplots(1, 3, figsize=(16, 4.8))
    plot_specs = [
        (sa_df["score"].dropna(), sda_stats["short_answer_score"], "Short-Answer Score Distribution", "Score"),
        (
            sa_df["student_word_count"].dropna(),
            sda_stats["student_word_count"],
            "Student Response Word Count",
            "Words",
        ),
        (
            img_audit_df["laplacian_variance"].dropna(),
            sda_stats["image_laplacian_variance"],
            "Image Sharpness (Laplacian Variance)",
            "Laplacian Var",
        ),
    ]
    for ax, (vals, st_dict, title, xlabel) in zip(axes, plot_specs):
        sns.histplot(vals, kde=True, ax=ax, color="#2563EB", bins=22, alpha=0.6)
        ax.axvline(st_dict["mean"], color="#DC2626", linestyle="--", linewidth=1.8, label=f"Mean: {st_dict['mean']:.2f}")
        ax.axvline(
            st_dict["median"], color="#059669", linestyle="-", linewidth=1.8, label=f"Median: {st_dict['median']:.2f}"
        )
        ax.axvline(st_dict["mode"], color="#D97706", linestyle=":", linewidth=1.8, label=f"Mode: {st_dict['mode']:.2f}")
        ax.set_title(title, fontweight="bold")
        ax.set_xlabel(xlabel)
        ax.legend(fontsize=8.5)
    fig.tight_layout()
    chart1 = REPORTS_EDA_DIR / "01_histograms_distributions.png"
    fig.savefig(chart1, dpi=160)
    plt.close(fig)

    # =========================================================================
    # Visual Chart 2: Box Plots for IQR / Z-score Outlier Detection
    # =========================================================================
    fig, axes = plt.subplots(1, 3, figsize=(15, 4.5))
    sns.boxplot(y=sa_df["score"], ax=axes[0], color="#60A5FA")
    axes[0].set_title("Short-Answer Scores (Outlier Check)", fontweight="bold")
    axes[0].set_ylabel("Rubric Score")

    sns.boxplot(y=sa_df["student_word_count"], ax=axes[1], color="#34D399")
    axes[1].set_title("Student Word Count Box Plot", fontweight="bold")
    axes[1].set_ylabel("Word Count")

    sns.boxplot(y=img_audit_df["laplacian_variance"], ax=axes[2], color="#FBBF24")
    axes[2].axhline(BLUR_THRESHOLD, color="#DC2626", linestyle="--", label=f"Blur Gate ({BLUR_THRESHOLD})")
    axes[2].set_title("OMR Sheet Laplacian Blur Variance", fontweight="bold")
    axes[2].set_ylabel("Laplacian Variance")
    axes[2].legend(fontsize=8.5)

    fig.tight_layout()
    chart2 = REPORTS_EDA_DIR / "02_boxplots_outliers.png"
    fig.savefig(chart2, dpi=160)
    plt.close(fig)

    # =========================================================================
    # Visual Chart 3: Correlation Heatmap (Short Answer + Image Quality)
    # =========================================================================
    fig, axes = plt.subplots(1, 2, figsize=(14.5, 5.5))
    sa_corr = sa_df[
        ["score", "student_word_count", "reference_word_count", "student_char_len", "keyword_overlap_ratio"]
    ].corr()
    sns.heatmap(sa_corr, annot=True, fmt=".2f", cmap="coolwarm", vmin=-1, vmax=1, ax=axes[0])
    axes[0].set_title("Short-Answer NLP Feature Correlations", fontweight="bold")

    img_corr = img_audit_df[
        ["laplacian_variance", "mean_brightness", "contrast_sd", "sheet_mcq_accuracy"]
    ].corr()
    sns.heatmap(img_corr, annot=True, fmt=".2f", cmap="viridis", vmin=-1, vmax=1, ax=axes[1])
    axes[1].set_title("OMR Image Quality & Accuracy Correlations", fontweight="bold")

    fig.tight_layout()
    chart3 = REPORTS_EDA_DIR / "03_correlation_heatmap.png"
    fig.savefig(chart3, dpi=160)
    plt.close(fig)

    # =========================================================================
    # Visual Chart 4: Class Balance & Image Blur Gate Scatter
    # =========================================================================
    fig, axes = plt.subplots(1, 3, figsize=(16, 4.8))
    mcq_order = ["A", "B", "C", "D", "AMBIGUOUS"]
    present_order = [c for c in mcq_order if c in mcq_class_counts]
    sns.countplot(data=bubbles_df, x="marked_option", order=present_order, ax=axes[0], hue="marked_option", legend=False)
    axes[0].set_title("MCQ Bubble Class Balance", fontweight="bold")
    axes[0].set_xlabel("Marked Option")
    axes[0].set_ylabel("Bubble Count")

    sns.countplot(data=sa_df, x="grade_tier", ax=axes[1], hue="grade_tier", legend=False)
    axes[1].set_title("Short-Answer Rubric Tier Balance", fontweight="bold")
    axes[1].tick_params(axis="x", rotation=18)
    axes[1].set_xlabel("Rubric Grade Tier")

    sns.scatterplot(
        data=img_audit_df,
        x="mean_brightness",
        y="laplacian_variance",
        hue="is_blurry",
        palette={False: "#059669", True: "#DC2626"},
        s=65,
        ax=axes[2],
    )
    axes[2].axhline(BLUR_THRESHOLD, color="#DC2626", linestyle="--", label="Blur Threshold")
    axes[2].set_title("Sheet Brightness vs. Sharpness Gate", fontweight="bold")
    axes[2].set_xlabel("Mean Pixel Brightness")
    axes[2].set_ylabel("Laplacian Variance")

    fig.tight_layout()
    chart4 = REPORTS_EDA_DIR / "04_class_balance_and_blur.png"
    fig.savefig(chart4, dpi=160)
    plt.close(fig)

    # Compile comprehensive EDA/SDA JSON summary
    report = {
        "dataset_overview": {
            "short_answer_rows": int(len(sa_df)),
            "unique_students_short_answer": int(sa_df["student_id"].nunique()),
            "mcq_sheets_audited": int(len(img_audit_df)),
            "mcq_bubbles_total": int(len(bubbles_df)),
        },
        "data_hygiene": {
            "missing_values_by_column": sa_missing,
            "exact_duplicate_rows": exact_duplicates,
            "duplicate_student_question_pairs": key_duplicates,
        },
        "image_quality_audit": {
            "resolutions_observed": img_audit_df[["width", "height"]]
            .drop_duplicates()
            .to_dict(orient="records"),
            "blur_laplacian_threshold": BLUR_THRESHOLD,
            "blurry_images_flagged": int(img_audit_df["is_blurry"].sum()),
            "sharp_images_passed": int((~img_audit_df["is_blurry"]).sum()),
        },
        "class_balance": {
            "mcq_option_counts": {str(k): int(v) for k, v in mcq_class_counts.items()},
            "mcq_option_percentages": {str(k): float(v) for k, v in mcq_class_pct.items()},
            "short_answer_grade_tiers": {str(k): int(v) for k, v in grade_tier_counts.items()},
        },
        "statistical_data_analysis": sda_stats,
        "saved_charts": [
            str(p.relative_to(BASE_DIR)).replace("\\", "/")
            for p in [chart1, chart2, chart3, chart4]
        ],
    }

    report_path = REPORTS_EDA_DIR / "eda_sda_summary.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"[02_eda_sda] Saved EDA/SDA summary to {report_path}")
    print(
        f"[02_eda_sda] Missing values detected: {sum(v['missing_count'] for v in sa_missing.values())} | "
        f"Exact duplicates: {exact_duplicates} | Blurry sheets flagged: {report['image_quality_audit']['blurry_images_flagged']}"
    )
    print(f"[02_eda_sda] Charts generated: {report['saved_charts']}")


if __name__ == "__main__":
    main()
