# ExamVision AI — Production Dockerfile (Hugging Face Spaces 16GB Free CPU & Render Compatible)
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HUB_DISABLE_SYMLINKS_WARNING=1 \
    HF_HOME=/tmp/huggingface \
    TORCH_HOME=/tmp/torch \
    MPLCONFIGDIR=/tmp/matplotlib \
    TRANSFORMERS_CACHE=/tmp/huggingface

# System libs required by OpenCV headless & PyMuPDF
RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Non-root user required by Hugging Face Spaces (UID 1000)
RUN useradd -m -u 1000 user && mkdir -p /tmp/huggingface /tmp/torch /tmp/matplotlib && chown -R user:user /tmp/huggingface /tmp/torch /tmp/matplotlib
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH

WORKDIR $HOME/app

COPY --chown=user requirements-deploy.txt ./
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements-deploy.txt

# Pre-cache all-MiniLM-L6-v2 into /tmp/huggingface for instant cold starts
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2')"

COPY --chown=user . .

# Hugging Face Spaces expects port 7860; Render overrides $PORT automatically
EXPOSE 7860
CMD ["sh", "-c", "uvicorn api_server:app --host 0.0.0.0 --port ${PORT:-7860}"]
