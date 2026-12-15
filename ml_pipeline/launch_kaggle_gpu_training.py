"""
launch_kaggle_gpu_training.py — Push & Run Real-Data GPU Training on Kaggle Free GPU
====================================================================================
Generates a self-contained Kaggle GPU training script (`kaggle_gpu_job/train_examvision_gpu.py`)
embedding the 89 real Mendeley Essay Marking rows alongside live HuggingFace `nkazi/MohlerASAG`
(2,442 real human-graded rows), pushes it to Kaggle with `enable_gpu=true`, and starts training.
"""

from __future__ import annotations

import base64
import gzip
import json
import os
from pathlib import Path

import pandas as pd
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
EV_DIR = BASE_DIR.parent
JOB_DIR = BASE_DIR / "kaggle_gpu_job"


def build_embedded_mendeley_b64() -> str:
    raw_csv = BASE_DIR / "data" / "raw" / "short_answer_submissions_raw.csv"
    df = pd.read_csv(raw_csv)
    mend = df[df["source_dataset"].astype(str).str.contains("mendeley", case=False, na=False)].copy()
    csv_bytes = mend.to_csv(index=False).encode("utf-8")
    return base64.b64encode(gzip.compress(csv_bytes)).decode("ascii")


def main() -> None:
    load_dotenv(EV_DIR / ".env")
    user = (os.getenv("KAGGLE_USERNAME") or "").strip()
    key = (os.getenv("KAGGLE_API_KEY") or os.getenv("KAGGLE_KEY") or "").strip()
    if not user or not key:
        raise SystemExit("Missing KAGGLE_USERNAME or KAGGLE_API_KEY in Exam Vision/.env")

    os.environ["KAGGLE_USERNAME"] = user
    os.environ["KAGGLE_KEY"] = key
    os.environ["KAGGLE_API_TOKEN"] = key

    JOB_DIR.mkdir(parents=True, exist_ok=True)
    mendeley_b64 = build_embedded_mendeley_b64()

    script_source = f'''"""
ExamVision AI — Kaggle Free NVIDIA GPU Model Training Script
Fine-tunes sentence-transformers/all-MiniLM-L6-v2 + PyTorch RubricCalibrationMLP +
RandomForest / Ridge / Lasso on 2,530 REAL human-graded exam answers using CUDA.
"""
import base64, gzip, io, json, os, re, shutil, subprocess, sys, unicodedata
from collections import Counter
from pathlib import Path

# Ensure required packages on Kaggle GPU image
subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "sentence-transformers", "rouge-score", "datasets", "tokenizers"])

import joblib
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from datasets import load_dataset
from rouge_score import rouge_scorer
from sentence_transformers import InputExample, SentenceTransformer, losses
from sklearn.ensemble import RandomForestRegressor
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import Lasso, Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import StratifiedGroupKFold, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from tokenizers import Tokenizer, models, pre_tokenizers, trainers
from torch.utils.data import DataLoader

RANDOM_STATE = 42
np.random.seed(RANDOM_STATE)
torch.manual_seed(RANDOM_STATE)

OUT_DIR = Path("/kaggle/working")
MODELS_DIR = OUT_DIR / "models"
MODELS_DIR.mkdir(parents=True, exist_ok=True)

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
GPU_NAME = torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
print(f"[Kaggle GPU] PyTorch={{torch.__version__}} | Device={{DEVICE}} | GPU={{GPU_NAME}}", flush=True)

MENDELEY_GZIP_B64 = "{mendeley_b64}"

def clean_exam_text(text):
    if text is None or (isinstance(text, float) and np.isnan(text)):
        return ""
    s = unicodedata.normalize("NFKC", str(text))
    s = re.sub(r"<[^>]+>", " ", s)
    s = s.replace("\\r", " ").replace("\\n", " ")
    s = re.sub(r"[^\\w\\s\\+\\-\\*/=\\^\\(\\)\\.,'%]", " ", s)
    return re.sub(r"\\s+", " ", s).strip().lower()

def extract_rubric_keywords(ref_text, top_k=6):
    stops = {{"the","and","for","that","this","with","from","are","was","were","will","would","could","should","into","when","where","which","while","have","has","had","been","being","also","used","using","each","other","than","then","them","they","their","there","such","only","between"}}
    toks = re.findall(r"[a-z]{{4,}}", clean_exam_text(ref_text))
    seen = []
    for t in toks:
        if t not in stops and t not in seen:
            seen.append(t)
        if len(seen) >= top_k:
            break
    return seen if seen else ["concept", "definition"]

def extract_ngrams(tokens, n):
    return [" ".join(tokens[i:i+n]) for i in range(len(tokens) - n + 1)] if len(tokens) >= n else []

def ngram_f1(s_toks, r_toks, n):
    c1, c2 = Counter(extract_ngrams(s_toks, n)), Counter(extract_ngrams(r_toks, n))
    if not c1 or not c2:
        return 0.0
    ov = sum((c1 & c2).values())
    return float((2.0 * ov) / (sum(c1.values()) + sum(c2.values())))

def simulate_ocr_noise(text, rng, p=0.03):
    conf = {{"o":"0","O":"0","l":"1","I":"1","s":"5","m":"rn","d":"cl"}}
    out = []
    for ch in str(text):
        r = rng.random()
        if r < p * 0.65 and ch in conf: out.append(conf[ch])
        elif r < p * 0.85 and ch.isalpha(): continue
        else: out.append(ch)
    return "".join(out)

# 1. Load 100% REAL Datasets: All 2,442 MohlerASAG + 89 Mendeley Essay Marking
rng = np.random.default_rng(RANDOM_STATE)
ds = load_dataset("nkazi/MohlerASAG")
mohler_raw = pd.concat([ds[s].to_pandas() for s in ds.keys()], ignore_index=True)

def parse_mid(val):
    m = re.match(r"^(E\\d+\\.Q\\d+)\\.(A\\d+)$", str(val).strip())
    return (m.group(1).replace(".", "_"), f"UNT_STU_{{m.group(2)}}") if m else ("UNT_Q00", "UNT_STU_A00")

parsed = mohler_raw["id"].apply(parse_mid)
mohler_df = pd.DataFrame({{
    "record_id": mohler_raw["id"].astype(str).apply(lambda x: f"MOHLER_{{x}}"),
    "student_id": [p[1] for p in parsed],
    "question_id": [p[0] for p in parsed],
    "question": mohler_raw["question"].astype(str),
    "reference_answer": mohler_raw["instructor_answer"].astype(str),
    "student_answer": mohler_raw["student_answer"].astype(str),
    "ocr_student_answer": mohler_raw["student_answer"].astype(str).apply(lambda s: simulate_ocr_noise(re.sub(r"<[^>]+>", " ", s), rng)),
    "score": mohler_raw["score_avg"].astype(float),
    "max_score": 5.0,
    "rubric_keywords": mohler_raw["instructor_answer"].astype(str).apply(lambda s: ";".join(extract_rubric_keywords(s))),
    "source_dataset": "real_public:huggingface/nkazi/MohlerASAG",
}})

mendeley_csv = gzip.decompress(base64.b64decode(MENDELEY_GZIP_B64)).decode("utf-8")
mendeley_df = pd.read_csv(io.StringIO(mendeley_csv))

sa_df = pd.concat([mendeley_df[mohler_df.columns], mohler_df], ignore_index=True)
sa_df = sa_df.drop_duplicates().drop_duplicates(subset=["student_id", "question_id", "source_dataset"]).dropna(subset=["student_answer", "reference_answer", "score"]).reset_index(drop=True)
sa_df["score"] = np.clip(pd.to_numeric(sa_df["score"], errors="coerce").fillna(0.0), 0.0, 5.0)
sa_df["normalized_score"] = sa_df["score"] / 5.0
sa_df["question_clean"] = sa_df["question"].apply(clean_exam_text)
sa_df["reference_clean"] = sa_df["reference_answer"].apply(clean_exam_text)
sa_df["student_clean"] = sa_df["student_answer"].apply(clean_exam_text)
sa_df["ocr_student_clean"] = sa_df["ocr_student_answer"].fillna(sa_df["student_answer"]).apply(clean_exam_text)
print(f"[Kaggle GPU] Real short-answer rows loaded: {{len(sa_df)}} (synthetic=0)", flush=True)

# 2. Leak-free Student-Grouped Stratified 70/15/15 Split
sa_df["score_bin"] = pd.qcut(sa_df["normalized_score"], q=4, labels=False, duplicates="drop")
stu_strata = sa_df.groupby("student_id")["score_bin"].agg(lambda s: s.mode().iloc[0]).reset_index()
counts = stu_strata["score_bin"].value_counts()
rare = counts[counts < 4].index
if len(rare) > 0:
    stu_strata.loc[stu_strata["score_bin"].isin(rare), "score_bin"] = counts.idxmax()

tr_s, tmp_s = train_test_split(stu_strata, test_size=0.30, stratify=stu_strata["score_bin"], random_state=RANDOM_STATE)
va_s, te_s = train_test_split(tmp_s, test_size=0.50, stratify=tmp_s["score_bin"] if (tmp_s["score_bin"].value_counts() >= 2).all() else None, random_state=RANDOM_STATE)
s_tr, s_va, s_te = set(tr_s["student_id"]), set(va_s["student_id"]), set(te_s["student_id"])
assert not (s_tr & s_va) and not (s_tr & s_te) and not (s_va & s_te)

sa_train = sa_df[sa_df["student_id"].isin(s_tr)].reset_index(drop=True)
sa_val = sa_df[sa_df["student_id"].isin(s_va)].reset_index(drop=True)
sa_test = sa_df[sa_df["student_id"].isin(s_te)].reset_index(drop=True)
print(f"[Kaggle GPU] Grouped Split -> train={{len(sa_train)}}, val={{len(sa_val)}}, test={{len(sa_test)}}", flush=True)

# 3. Fine-Tune Sentence-Transformer on Kaggle NVIDIA GPU (strictly on 70% training split!)
st_model = SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2", device=DEVICE)
train_examples = [
    InputExample(texts=[r["student_clean"], r["reference_clean"]], label=float(np.clip(r["normalized_score"], 0.0, 1.0)))
    for _, r in sa_train.iterrows()
]
train_loader = DataLoader(train_examples, shuffle=True, batch_size=32)
train_loss = losses.CosineSimilarityLoss(st_model)
print("[Kaggle GPU] Fine-tuning all-MiniLM-L6-v2 on GPU for 4 epochs ...", flush=True)
st_model.fit(
    train_objectives=[(train_loader, train_loss)],
    epochs=4,
    warmup_steps=max(10, int(0.1 * len(train_loader) * 4)),
    show_progress_bar=False,
)
ft_dir = MODELS_DIR / "finetuned_sentence_transformer"
st_model.save(str(ft_dir))
print(f"[Kaggle GPU] Saved GPU-fine-tuned Sentence-Transformer -> {{ft_dir}}", flush=True)

# 4. Build BPE Tokenizer + Re-Embed All 2,530 Real Answers with GPU-Fine-Tuned Encoder
bpe = Tokenizer(models.BPE(unk_token="[UNK]"))
bpe.pre_tokenizer = pre_tokenizers.Whitespace()
bpe.train_from_iterator(sa_df["question_clean"].tolist() + sa_df["reference_clean"].tolist() + sa_df["student_clean"].tolist(), trainers.BpeTrainer(vocab_size=2500, min_frequency=2, special_tokens=["[PAD]","[UNK]","[CLS]","[SEP]"]))
bpe.save(str(MODELS_DIR / "bpe_tokenizer.json"))

tfidf = TfidfVectorizer(ngram_range=(1, 3), max_features=3500)
tfidf.fit(sa_df["reference_clean"].tolist() + sa_df["student_clean"].tolist())
tfidf_cos = np.asarray(tfidf.transform(sa_df["student_clean"]).multiply(tfidf.transform(sa_df["reference_clean"])).sum(axis=1)).ravel()

stu_embs = st_model.encode(sa_df["student_clean"].tolist(), batch_size=256, normalize_embeddings=True, show_progress_bar=False)
ref_embs = st_model.encode(sa_df["reference_clean"].tolist(), batch_size=256, normalize_embeddings=True, show_progress_bar=False)

FEATURE_COLS = [
    "emb_cosine_sim", "emb_l2_dist", "tfidf_ngram_cosine",
    "unigram_f1", "bigram_f1", "trigram_f1",
    "bpe_subword_jaccard", "rubric_keyword_coverage",
    "word_length_ratio", "student_word_count", "student_bpe_token_count",
]

feat_rows = []
for i, row in sa_df.iterrows():
    sw, rw = row["student_clean"].split(), row["reference_clean"].split()
    sb, rb = bpe.encode(row["student_clean"]).tokens, bpe.encode(row["reference_clean"]).tokens
    bpe_j = len(set(sb) & set(rb)) / max(1, len(set(sb) | set(rb)))
    kws = [k.strip().lower() for k in str(row["rubric_keywords"]).split(";") if k.strip()]
    kw_cov = sum(1 for k in kws if k in row["student_clean"]) / max(1, len(kws))
    cos_v = float(np.clip(np.dot(stu_embs[i], ref_embs[i]), -1.0, 1.0))
    l2_v = float(np.linalg.norm(stu_embs[i] - ref_embs[i]))
    feat_rows.append({{
        "emb_cosine_sim": cos_v, "emb_l2_dist": l2_v, "tfidf_ngram_cosine": float(tfidf_cos[i]),
        "unigram_f1": ngram_f1(sw, rw, 1), "bigram_f1": ngram_f1(sw, rw, 2), "trigram_f1": ngram_f1(sw, rw, 3),
        "bpe_subword_jaccard": bpe_j, "rubric_keyword_coverage": kw_cov,
        "word_length_ratio": min(len(sw), max(1, len(rw)*2)) / max(1, len(rw)),
        "student_word_count": float(len(sw)), "student_bpe_token_count": float(len(sb)),
    }})

feat_df = pd.concat([sa_df, pd.DataFrame(feat_rows)], axis=1)
tr_df = feat_df[feat_df["student_id"].isin(s_tr)].reset_index(drop=True)
va_df = feat_df[feat_df["student_id"].isin(s_va)].reset_index(drop=True)
te_df = feat_df[feat_df["student_id"].isin(s_te)].reset_index(drop=True)

X_all, y_all, b_all, g_all = feat_df[FEATURE_COLS].to_numpy(float), feat_df["score"].to_numpy(float), feat_df["score_bin"].to_numpy(int), feat_df["student_id"].to_numpy(str)
X_tr, y_tr = tr_df[FEATURE_COLS].to_numpy(float), tr_df["score"].to_numpy(float)
X_va, y_va = va_df[FEATURE_COLS].to_numpy(float), va_df["score"].to_numpy(float)
X_te, y_te = te_df[FEATURE_COLS].to_numpy(float), te_df["score"].to_numpy(float)

def eval_reg(yt, yp):
    c = np.clip(yp, 0.0, 5.0)
    return {{"mae": round(float(mean_absolute_error(yt, c)), 5), "rmse": round(float(np.sqrt(mean_squared_error(yt, c))), 5), "r2": round(float(r2_score(yt, c)), 5)}}

cands = {{
    "ridge_regression": Pipeline([("s", StandardScaler()), ("r", Ridge(alpha=3.0, random_state=RANDOM_STATE))]),
    "lasso_regression": Pipeline([("s", StandardScaler()), ("r", Lasso(alpha=0.02, max_iter=5000, random_state=RANDOM_STATE))]),
    "random_forest_regressor": Pipeline([("r", RandomForestRegressor(n_estimators=300, max_depth=8, min_samples_leaf=3, random_state=RANDOM_STATE))]),
}}

sgkf = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=RANDOM_STATE)
reg_results, best_name, best_rmse, best_model = {{}}, "", 999.0, None

for name, pipe in cands.items():
    cv_m, cv_r, cv_r2 = [], [], []
    for ti, vi in sgkf.split(X_all, b_all, g_all):
        pipe.fit(X_all[ti], y_all[ti])
        fm = eval_reg(y_all[vi], pipe.predict(X_all[vi]))
        cv_m.append(fm["mae"]); cv_r.append(fm["rmse"]); cv_r2.append(fm["r2"])
    pipe.fit(X_tr, y_tr)
    vm, tm = eval_reg(y_va, pipe.predict(X_va)), eval_reg(y_te, pipe.predict(X_te))
    reg_results[name] = {{
        "cv_5fold": {{"mae_mean": round(float(np.mean(cv_m)), 5), "mae_std": round(float(np.std(cv_m)), 5), "rmse_mean": round(float(np.mean(cv_r)), 5), "rmse_std": round(float(np.std(cv_r)), 5), "r2_mean": round(float(np.mean(cv_r2)), 5)}},
        "validation_metrics": vm, "test_metrics": tm,
    }}
    if vm["rmse"] < best_rmse:
        best_rmse, best_name, best_model = vm["rmse"], name, pipe

joblib.dump({{"model": best_model, "feature_cols": FEATURE_COLS, "model_name": best_name, "scale_max": 5.0, "trained_on": {{"platform": "kaggle_free_gpu", "device": DEVICE, "gpu_name": GPU_NAME}}}}, MODELS_DIR / "rubric_calibrator.joblib")

# 5. Train PyTorch Neural Rubric Calibrator on Kaggle GPU (exporting CPU-portable state_dict)
class RubricCalibrationMLP(nn.Module):
    def __init__(self, d):
        super().__init__()
        self.net = nn.Sequential(nn.LayerNorm(d), nn.Linear(d, 128), nn.GELU(), nn.Dropout(0.20), nn.Linear(128, 32), nn.GELU(), nn.Linear(32, 1))
    def forward(self, x): return self.net(x).squeeze(-1)

mu, sd = X_tr.mean(0, keepdims=True), X_tr.std(0, keepdims=True) + 1e-6
Xtr_n, Xva_n, Xte_n = ((X_tr - mu)/sd).astype(np.float32), ((X_va - mu)/sd).astype(np.float32), ((X_te - mu)/sd).astype(np.float32)
mlp = RubricCalibrationMLP(X_tr.shape[1]).to(DEVICE)
opt = torch.optim.AdamW(mlp.parameters(), lr=3e-3, weight_decay=1e-2)
loss_fn = nn.SmoothL1Loss()
tXtr, tytr, tXva = torch.from_numpy(Xtr_n).to(DEVICE), torch.from_numpy(y_tr.astype(np.float32)).to(DEVICE), torch.from_numpy(Xva_n).to(DEVICE)

best_v, best_st = 999.0, None
for _ in range(180):
    mlp.train(); opt.zero_grad(); loss = loss_fn(mlp(tXtr), tytr); loss.backward(); opt.step()
    mlp.eval()
    with torch.no_grad():
        vm = eval_reg(y_va, mlp(tXva).cpu().numpy())
        if vm["rmse"] < best_v:
            best_v = vm["rmse"]
            best_st = {{k: v.detach().cpu().clone() for k, v in mlp.state_dict().items()}}

mlp.load_state_dict(best_st); mlp.to("cpu").eval()
with torch.no_grad():
    mlp_val = eval_reg(y_va, mlp(torch.from_numpy(Xva_n)).numpy())
    mlp_test = eval_reg(y_te, mlp(torch.from_numpy(Xte_n)).numpy())

torch.save({{"state_dict": {{k: v.cpu() for k, v in mlp.state_dict().items()}}, "in_features": int(X_tr.shape[1]), "feature_mean": mu.squeeze(0).tolist(), "feature_std": sd.squeeze(0).tolist(), "feature_cols": FEATURE_COLS, "scale_max": 5.0}}, MODELS_DIR / "pytorch_rubric_mlp.pt")
reg_results["pytorch_neural_mlp"] = {{"trained_on_device": DEVICE, "gpu_name": GPU_NAME, "validation_metrics": mlp_val, "test_metrics": mlp_test}}

gpu_report = {{
    "compute_hardware": {{"platform": "kaggle_free_gpu", "device": DEVICE, "gpu_name": GPU_NAME, "cuda_available": bool(DEVICE == "cuda")}},
    "finetuned_sentence_transformer": "models/finetuned_sentence_transformer",
    "short_answer_regression_split": {{
        "random_state": RANDOM_STATE, "grouped_by": "student_id", "zero_student_leakage_verified": True,
        "unique_students": {{"train": len(s_tr), "val": len(s_va), "test": len(s_te)}},
        "row_counts": {{"train": len(tr_df), "val": len(va_df), "test": len(te_df)}},
    }},
    "short_answer_rubric_calibration": {{"selected_production_model": best_name, "models": reg_results}},
}}
(OUT_DIR / "gpu_metrics.json").write_text(json.dumps(gpu_report, indent=2), encoding="utf-8")
shutil.make_archive(str(OUT_DIR / "examvision_gpu_models"), "zip", str(MODELS_DIR))
print("[Kaggle GPU] DONE! Test metrics:", json.dumps(reg_results[best_name]["test_metrics"]), flush=True)
'''

    (JOB_DIR / "train_examvision_gpu.py").write_text(script_source, encoding="utf-8")

    metadata = {
        "id": f"{user}/examvision-ai-gpu-trainer",
        "title": "ExamVision AI GPU Trainer",
        "code_file": "train_examvision_gpu.py",
        "language": "python",
        "kernel_type": "script",
        "is_private": "true",
        "enable_gpu": "true",
        "enable_tpu": "false",
        "enable_internet": "true",
        "dataset_sources": [],
        "competition_sources": [],
        "kernel_sources": [],
        "model_sources": [],
    }
    (JOB_DIR / "kernel-metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    from kaggle.api.kaggle_api_extended import KaggleApi

    api = KaggleApi()
    api.authenticate()
    res = api.kernels_push(str(JOB_DIR))
    print("[Kaggle Push Result]:", res)
    print(f"Monitor URL: https://www.kaggle.com/code/{user}/examvision-ai-gpu-trainer")


if __name__ == "__main__":
    main()
