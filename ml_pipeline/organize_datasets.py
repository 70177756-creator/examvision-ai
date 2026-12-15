"""
organize_datasets.py — Extract, Organize & Clean Up Uploaded Examination Datasets
=================================================================================
Extracts every uploaded dataset archive from `Exam Vision/` into structured domain folders
under `Exam Vision/ml_pipeline/data/raw/`, verifies extraction, deletes the source `.zip`
archives immediately to conserve disk space, and writes `real_datasets_inventory.json`.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import zipfile
from pathlib import Path
from typing import Dict, List

EV_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = Path(__file__).resolve().parent / "data" / "raw"
ANN_DIR = Path(__file__).resolve().parent / "data" / "annotations"

# Exact mapping of uploaded zip files -> structured domain destination under data/raw/
ZIP_TARGETS: Dict[str, str] = {
    "A Dataset of Digitized Student Examination Papers,.zip": "mendeley_csv/digitized_exam_papers",
    "Dataset for Automated Marking System for Essay Que.zip": "mendeley_csv/essay_marking_dataset",
    "Teacher Key-Mark Codes for Handwritten Examination.zip": "mendeley_csv/teacher_key_mark_codes",
    "Automated-OMR-Sheet-Evaluation-and-Grading-System-main.zip": "mcq_images/automated_omr_grading",
    "wild-omr-release.zip": "mcq_images/wild_omr",
    "Tamaulipas Multiple-Choice-Question Exam Image Dat.zip": "mcq_images/tamaulipas_mcq",
    "datasetv1.zip": "mcq_images/omr_yolo_v1",
    "datasetv2.zip": "mcq_images/omr_yolo_v2",
    "Handwriting224.zip": "pakistani_exam_sheets/handwriting224",
    "UHWR.zip": "urdu_arabic_handwriting/uhwr",
    "bg2sctsysf-1.zip": "urdu_arabic_handwriting/urdu_chars_mendeley",
    "data.zip": "urdu_arabic_handwriting/urdu_chars_41k",
    "Arabic Handwritten Alphabets, Words and Paragraphs Per User (AHAWP).zip": "urdu_arabic_handwriting/ahawp",
    "CROHME23.zip": "math_handwriting/crohme23",
}

STANDALONE_MOVES: Dict[str, str] = {
    "DrawEduMath_QA.csv": "math_handwriting/drawedumath/DrawEduMath_QA.csv",
    "DrawEduMath_QA_with_Model_Answers.csv": "math_handwriting/drawedumath/DrawEduMath_QA_with_Model_Answers.csv",
    "Groundtruth-Unicode.xlsx": "urdu_arabic_handwriting/khatt_gt/Groundtruth-Unicode.xlsx",
    "KHATT.py": "urdu_arabic_handwriting/khatt_gt/KHATT.py",
}


def safe_extract_zip(zip_path: Path, dest_dir: Path) -> int:
    """Extract zip skipping __MACOSX & .DS_Store junk; handles Windows long paths via \\\\?\\ prefix."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    extracted_count = 0
    with zipfile.ZipFile(zip_path, "r") as zf:
        for info in zf.infolist():
            name = info.filename
            if info.is_dir() or "__MACOSX" in name or name.endswith(".DS_Store") or "/._" in name:
                continue
            # Sanitize relative path
            rel_parts = [p.strip() for p in Path(name).parts if p not in ("", ".", "..")]
            if not rel_parts:
                continue
            target = dest_dir.joinpath(*rel_parts)
            target_str = str(target.resolve())
            if os.name == "nt" and not target_str.startswith("\\\\?\\") and len(target_str) > 240:
                target_str = "\\\\?\\" + target_str
            parent_str = os.path.dirname(target_str)
            os.makedirs(parent_str, exist_ok=True)
            with zf.open(info, "r") as src, open(target_str, "wb") as dst:
                shutil.copyfileobj(src, dst, length=1024 * 256)
            extracted_count += 1
    return extracted_count


def main() -> None:
    inventory: List[Dict[str, object]] = []

    # 1. Remove old synthetic sample files so raw folders contain ONLY real datasets
    synth_csv = RAW_DIR / "mendeley_csv" / "mendeley_pakistani_stem_sample.csv"
    if synth_csv.exists():
        synth_csv.unlink()
        print("[clean] Removed synthetic mendeley_pakistani_stem_sample.csv")

    synth_omr_dir = RAW_DIR / "mcq_images"
    if synth_omr_dir.exists():
        removed_synth_imgs = 0
        for p in synth_omr_dir.glob("pakistani_omr_sheet_*.png"):
            p.unlink()
            removed_synth_imgs += 1
        if removed_synth_imgs:
            print(f"[clean] Removed {removed_synth_imgs} synthetic pakistani_omr_sheet_*.png files")

    # 2. Move standalone dataset files
    for fname, rel_dest in STANDALONE_MOVES.items():
        src = EV_DIR / fname
        if src.exists():
            dst = RAW_DIR / rel_dest
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dst))
            print(f"[move] {fname} -> data/raw/{rel_dest}")
            inventory.append(
                {"source": fname, "destination": f"data/raw/{rel_dest}", "status": "moved", "files": 1}
            )

    # 3. Extract Database with GT.rar if present (using Windows bsdtar / 7z if available, else move)
    rar_src = EV_DIR / "Database with GT.rar"
    if rar_src.exists():
        rar_dest_dir = RAW_DIR / "urdu_arabic_handwriting" / "database_with_gt"
        rar_dest_dir.mkdir(parents=True, exist_ok=True)
        extracted_rar = False
        for cmd in (
            ["tar", "-xf", str(rar_src), "-C", str(rar_dest_dir)],
            ["7z", "x", "-y", f"-o{rar_dest_dir}", str(rar_src)],
        ):
            try:
                res = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
                if res.returncode == 0 and any(rar_dest_dir.rglob("*")):
                    extracted_rar = True
                    break
            except Exception:
                continue
        if extracted_rar:
            rar_src.unlink()
            cnt = sum(1 for p in rar_dest_dir.rglob("*") if p.is_file())
            print(f"[rar] Extracted & deleted Database with GT.rar -> {cnt} files")
            inventory.append(
                {
                    "source": "Database with GT.rar",
                    "destination": "data/raw/urdu_arabic_handwriting/database_with_gt",
                    "status": "extracted_and_deleted",
                    "files": cnt,
                }
            )
        else:
            shutil.move(str(rar_src), str(rar_dest_dir / rar_src.name))
            print("[rar] Moved Database with GT.rar into data/raw/urdu_arabic_handwriting/database_with_gt/")
            inventory.append(
                {
                    "source": "Database with GT.rar",
                    "destination": "data/raw/urdu_arabic_handwriting/database_with_gt/Database with GT.rar",
                    "status": "moved_archive",
                    "files": 1,
                }
            )

    # 4. Extract zips sequentially (smallest -> largest) and delete each zip immediately after verification
    ordered_zips = sorted(
        [(EV_DIR / name, rel) for name, rel in ZIP_TARGETS.items() if (EV_DIR / name).exists()],
        key=lambda x: x[0].stat().st_size,
    )

    for zp, rel_dest in ordered_zips:
        dest_dir = RAW_DIR / rel_dest
        size_mb = zp.stat().st_size / (1024 * 1024)
        print(f"[unzip] Extracting {zp.name} ({size_mb:.1f} MB) -> data/raw/{rel_dest} ...", flush=True)
        count = safe_extract_zip(zp, dest_dir)
        if count > 0:
            zp.unlink()
            print(f"[done]  Extracted {count:,} files and DELETED {zp.name}", flush=True)
            inventory.append(
                {
                    "source": zp.name,
                    "destination": f"data/raw/{rel_dest}",
                    "status": "extracted_and_deleted",
                    "files": count,
                }
            )
        else:
            print(f"[warn]  0 files extracted from {zp.name}; keeping archive for inspection.", flush=True)

    # 5. Also extract nested zips inside AHAWP if present, then delete nested zips
    ahawp_dir = RAW_DIR / "urdu_arabic_handwriting" / "ahawp"
    if ahawp_dir.exists():
        for nested_zip in list(ahawp_dir.rglob("*.zip")):
            ndest = nested_zip.parent / nested_zip.stem
            print(f"[unzip-nested] {nested_zip.name} -> {ndest.name} ...", flush=True)
            cnt = safe_extract_zip(nested_zip, ndest)
            if cnt > 0:
                nested_zip.unlink()
                print(f"[done-nested]  Extracted {cnt:,} files and DELETED {nested_zip.name}", flush=True)

    ANN_DIR.mkdir(parents=True, exist_ok=True)
    inv_path = ANN_DIR / "real_datasets_inventory.json"
    inv_path.write_text(json.dumps(inventory, indent=2), encoding="utf-8")
    print(f"\n[COMPLETE] Saved inventory to {inv_path} ({len(inventory)} datasets organized).")


if __name__ == "__main__":
    main()
