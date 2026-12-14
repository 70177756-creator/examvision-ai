# ExamVision AI — Full-Stack Automated Exam Scanning & Rubric Grading Platform

Full-stack **Next.js 15 (App Router, TypeScript, Tailwind CSS)** + **Python FastAPI ML/CV/NLP/SymPy** grading platform designed for Pakistani Board (**BISE / FBISE / FSc / Matric**) and AP STEM assessments.

## Key Features
- **Continuous Camera Page Scanner**: Mobile-friendly rear-camera viewfinder (`getUserMedia`) with real-time `160×120` frame-diff motion & 2D Laplacian sharpness stability detection (~1s steady hold auto-capture, green flash, page counter, anti-duplicate page-flip lock, plus Image & multi-page PDF fallback upload).
- **Exam & Granular Rubric Manager**: Create exams with **MCQ**, **Fill-in-the-Blank**, **Short Answer**, and **Math / Symbolic (SymPy)** questions, each with exact criterion mark weights.
- **Deterministic AI Grading & `< 80%` Human Review Queue**: Routes low-confidence (`< 80%`) items to a dedicated **Needs Review** tab with editable OCR text, AI re-grading, toggleable rubric criteria, and score overrides.
- **Student PII Roll-Number Masking**: Automatically scrubs and HMAC-pseudonymizes student roll numbers, candidate names, CNICs, and emails before any external AI / VLM API request.
- **Neon Serverless PostgreSQL + Drizzle ORM**: Persists `users`, `exams`, `questions`, `submissions`, and `graded_answers` (`JSONB` rubrics & evidence), with automatic zero-config in-memory fallback on Vercel when `DATABASE_URL` is not yet configured.
- **Class Analytics & Branded Exports**: Real-time score distribution charts, difficult-question leaderboards, branded PDF marksheets (`logo.png`), and multi-sheet Excel (`.xlsx`) class result sheets.

## Deploying on Vercel
1. Import this repository in **Vercel** and click **Deploy** (works immediately out-of-the-box with zero required environment variables using the built-in in-memory fallback).
2. *(Optional)* When ready for persistent cloud storage, add `DATABASE_URL` (Neon Serverless PostgreSQL) and `AUTH_SECRET` under **Vercel Project Settings -> Environment Variables**.
