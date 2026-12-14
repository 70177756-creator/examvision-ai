---
title: ExamVision AI Grading API
emoji: 📝
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# ExamVision AI — Modular ML, CV, NLP & Symbolic Grading Pipeline

Production AI & Data Science workflow for scanning, preprocessing, calibrating, and grading **Pakistani Board (BISE / FBISE / FSc / Matric)** and University STEM exams.

## Workflow Architecture (Local Dev -> Colab/Kaggle Free GPUs -> Render / HF Spaces)

1. **Local Development (CPU)**: Fast iteration using `01_data_prep.py` -> `02_eda_sda.py` -> `03_preprocessing_cv_nlp.py` -> `04_train_evaluate.py` and `uvicorn api_server:app --reload`.
2. **Model Training on Free GPUs (Google Colab / Kaggle T4 or P100)**:
   - Open `colab_kaggle_gpu_training.ipynb` in **Google Colab** (`Runtime -> T4 GPU`) or **Kaggle** (`Accelerator -> GPU T4 x2 / P100`).
   - Runs CUDA-accelerated embedding (`batch_size=256`), fine-tunes `sentence-transformers/all-MiniLM-L6-v2` (`--finetune-st-gpu`), trains the PyTorch Neural Rubric Calibrator (`models/pytorch_rubric_mlp.pt`) + Scikit-Learn baselines on the full `2,442`-row `nkazi/MohlerASAG` + Pakistani STEM corpus, and exports CPU-portable weights (`examvision_gpu_trained_artifacts.zip`).
   - Unzip `models/` back into `Exam Vision/ml_pipeline/models/` before pushing to Render or Hugging Face Spaces.
3. **Cloud Production Deployment**:
   - **Render**: Connect your GitHub repository to Render Blueprints (`render.yaml`) or create a Python Web Service with Root Directory `Exam Vision/ml_pipeline`, Build Command `pip install -r requirements-deploy.txt`, and Start Command `uvicorn api_server:app --host 0.0.0.0 --port $PORT`.
   - **Hugging Face Spaces**: Create a new Space selecting **Docker** SDK (`Blank`), push the contents of `Exam Vision/ml_pipeline/` (including `Dockerfile`, `README.md`, and `models/`), and add `VLM_API_KEY` in Space Secrets if using live VLM rationale generation.

## Quickstart (Local Development)

```powershell
cd "Exam Vision\ml_pipeline"
pip install -r requirements.txt

python 01_data_prep.py
python 02_eda_sda.py
python 03_preprocessing_cv_nlp.py
python 04_train_evaluate.py

# Run end-to-end verification tests
python verify_e2e.py

# Start local dev server (http://127.0.0.1:8000/docs)
python api_server.py
```
