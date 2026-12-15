"""
deploy_to_hf_space.py — 1-Command Deploy of ExamVision AI ML Pipeline to Hugging Face Spaces
============================================================================================
Stages ONLY the lightweight (~1.6 MB) production inference files + trained `models/`
(no datasets!) and uploads them directly to a free 16 GB RAM Docker Space on Hugging Face.

Usage:
  1. Add `HF_TOKEN=hf_...` (Write token from https://huggingface.co/settings/tokens) to `.env`
  2. Run: `python deploy_to_hf_space.py --space-name examvision-ml-api`
  3. Copy the printed `https://<user>-examvision-ml-api.hf.space` URL into Vercel as `FASTAPI_URL`.
"""

from __future__ import annotations

import argparse
import os
import shutil
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
EV_DIR = BASE_DIR.parent
BUNDLE_DIR = BASE_DIR / "hf_space_bundle"

FILES_TO_INCLUDE = [
    "Dockerfile",
    "README.md",
    "requirements-deploy.txt",
    "api_server.py",
    "03_preprocessing_cv_nlp.py",
]


def stage_bundle() -> Path:
    if BUNDLE_DIR.exists():
        shutil.rmtree(BUNDLE_DIR)
    BUNDLE_DIR.mkdir(parents=True, exist_ok=True)

    for fname in FILES_TO_INCLUDE:
        src = BASE_DIR / fname
        if src.exists():
            shutil.copy2(src, BUNDLE_DIR / fname)

    models_src = BASE_DIR / "models"
    if models_src.exists():
        shutil.copytree(models_src, BUNDLE_DIR / "models")

    total_kb = sum(p.stat().st_size for p in BUNDLE_DIR.rglob("*") if p.is_file()) / 1024
    print(f"[hf-deploy] Staged clean Docker Space bundle at {BUNDLE_DIR} ({total_kb:.1f} KB)")
    return BUNDLE_DIR


def main() -> None:
    load_dotenv(EV_DIR / ".env")
    load_dotenv(BASE_DIR / ".env")

    parser = argparse.ArgumentParser(description="Deploy ExamVision FastAPI + Models to Hugging Face Spaces")
    parser.add_argument("--space-name", default="examvision-ml-api", help="Target Hugging Face Space name")
    parser.add_argument("--private", action="store_true", help="Create Space as private")
    parser.add_argument("--stage-only", action="store_true", help="Only stage `hf_space_bundle/` without uploading")
    args = parser.parse_args()

    bundle = stage_bundle()
    if args.stage_only:
        print("[hf-deploy] Stage-only complete. Drag & drop `hf_space_bundle/` files into your HF Docker Space, or set HF_TOKEN and re-run without --stage-only.")
        return

    token = (os.getenv("HF_TOKEN") or "").strip()
    if not token:
        raise SystemExit(
            "HF_TOKEN not found in `.env`. Create a free Write token at https://huggingface.co/settings/tokens, "
            "add `HF_TOKEN=hf_...` to `Exam Vision/.env`, and re-run `python deploy_to_hf_space.py`."
        )

    from huggingface_hub import HfApi

    api = HfApi(token=token)
    username = api.whoami()["name"]
    repo_id = f"{username}/{args.space_name}"
    print(f"[hf-deploy] Creating/updating Docker Space: https://huggingface.co/spaces/{repo_id}")

    api.create_repo(
        repo_id=repo_id,
        repo_type="space",
        space_sdk="docker",
        private=args.private,
        exist_ok=True,
    )
    api.upload_folder(
        folder_path=str(bundle),
        repo_id=repo_id,
        repo_type="space",
        commit_message="Deploy ExamVision AI FastAPI + real-data trained models",
    )

    public_url = f"https://{username.lower().replace('_', '-')}-{args.space_name.lower().replace('_', '-')}.hf.space"
    print("\n" + "=" * 72)
    print(f"SUCCESS! Hugging Face Space building at: https://huggingface.co/spaces/{repo_id}")
    print(f"Swagger UI (once Ready):                 {public_url}/docs")
    print(f"Paste into Vercel Env as FASTAPI_URL:    {public_url}")
    print("=" * 72)


if __name__ == "__main__":
    main()
