import { ExamQuestion } from "@/types/exam";

export interface VisionOcrExtractedAnswer {
  questionId: string;
  text: string;
  selectedOption?: string;
  ocrConfidence: number;
}

export interface VisionOcrResult {
  usedVisionApi: boolean;
  provider: string;
  model: string;
  rawTranscript: string;
  answersByQuestionId: Record<string, VisionOcrExtractedAnswer>;
  error?: string;
}

const NVIDIA_BASE_URL =
  process.env.NVIDIA_API_BASE || "https://integrate.api.nvidia.com/v1";

const NVIDIA_VISION_MODELS = [
  process.env.NVIDIA_VISION_MODEL || "nvidia/nemotron-3.5-super-vl-120b-a12b",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
];

function resolveNvidiaOrVisionKey(): { key: string; isNvidia: boolean } {
  const nv = (process.env.NVIDIA_API_KEY || "").trim();
  if (nv.startsWith("nvapi-")) {
    return { key: nv, isNvidia: true };
  }
  const ai = (process.env.AI_API_KEY || process.env.VLM_API_KEY || "").trim();
  if (ai.startsWith("nvapi-")) {
    return { key: ai, isNvidia: true };
  }
  return { key: ai, isNvidia: false };
}

function extractJsonBlock(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Calls NVIDIA NIM Vision-Language Model (`meta/llama-3.2-90b-vision-instruct`) to transcribe
 * handwritten exam pages & detect bubbled MCQ options directly from a camera/uploaded image.
 */
export async function runNvidiaVisionHandwritingOcr(
  imageDataUrl: string,
  questions: ExamQuestion[]
): Promise<VisionOcrResult> {
  const { key, isNvidia } = resolveNvidiaOrVisionKey();

  if (!key || !imageDataUrl.startsWith("data:image")) {
    return {
      usedVisionApi: false,
      provider: "none",
      model: "none",
      rawTranscript: "",
      answersByQuestionId: {},
      error: !key
        ? "NVIDIA_API_KEY is not configured in environment."
        : "No valid base64 image supplied for Vision OCR.",
    };
  }

  const questionSpec = questions.map((q) => ({
    questionId: q.id,
    questionNumber: q.number,
    type: q.type,
    prompt: q.prompt,
  }));

  const systemPrompt =
    "You are an expert academic exam OCR transcriber for handwritten STEM & Pakistani board (BISE/FBISE) answer sheets and OMR bubble sheets. " +
    "Read ONLY what is actually written or bubbled in the image. NEVER hallucinate answers that are not visible. " +
    "Do NOT output student names or roll numbers (mask them as [MASKED_PII]). " +
    "Return strictly valid JSON with keys: `rawTranscript` (string) and `answers` (array of objects with `questionId`, `text`, `selectedOption` for MCQ as A/B/C/D/AMBIGUOUS/BLANK, and `ocrConfidence` from 0.0 to 1.0).";

  const userPrompt =
    `Transcribe the handwritten answers and/or MCQ bubble marks visible in this exam sheet image and map them to these exam questions:\n` +
    `${JSON.stringify(questionSpec, null, 2)}\n\n` +
    `If a question's answer is not visible on this page, set "text": "" and "ocrConfidence": 0.50. ` +
    `For MATH questions, write clean ASCII math (e.g. "3*x^2 + 2" or "(v - u)/t"). Return ONLY JSON.`;

  if (isNvidia) {
    let lastError = "";
    for (const modelName of NVIDIA_VISION_MODELS) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 35000);
        const res = await fetch(`${NVIDIA_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: modelName,
            temperature: 0.0,
            max_tokens: 1200,
            chat_template_kwargs: { enable_thinking: false },
            messages: [
              { role: "system", content: systemPrompt },
              {
                role: "user",
                content: [
                  { type: "text", text: userPrompt },
                  {
                    type: "image_url",
                    image_url: { url: imageDataUrl },
                  },
                ],
              },
            ],
          }),
        });
        clearTimeout(timer);

        if (!res.ok) {
          lastError = `NVIDIA NIM HTTP ${res.status} (${modelName})`;
          continue;
        }

        const data = await res.json();
        const content: string = data?.choices?.[0]?.message?.content || "";
        const parsed = extractJsonBlock(content);
        const answersMap: Record<string, VisionOcrExtractedAnswer> = {};

        if (parsed && Array.isArray(parsed.answers)) {
          for (const item of parsed.answers as Record<string, unknown>[]) {
            const qId = String(item.questionId || "");
            if (!qId) continue;
            const txt = String(item.text || "").trim();
            const sel = item.selectedOption
              ? String(item.selectedOption).trim().toUpperCase()
              : undefined;
            const conf = Math.max(
              0.1,
              Math.min(0.99, Number(item.ocrConfidence ?? (txt ? 0.88 : 0.5)))
            );
            answersMap[qId] = {
              questionId: qId,
              text: txt || (sel && sel !== "BLANK" ? sel : ""),
              selectedOption: sel,
              ocrConfidence: Number(conf.toFixed(4)),
            };
          }
        }

        return {
          usedVisionApi: true,
          provider: "nvidia-nim-vision",
          model: modelName,
          rawTranscript: String(parsed?.rawTranscript || content).trim(),
          answersByQuestionId: answersMap,
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : "NVIDIA Vision request failed";
      }
    }

    return {
      usedVisionApi: false,
      provider: "nvidia-nim-vision",
      model: NVIDIA_VISION_MODELS[0],
      rawTranscript: "",
      answersByQuestionId: {},
      error: lastError || "NVIDIA NIM Vision OCR timed out.",
    };
  }

  // Optional Gemini Multimodal Vision fallback if GEMINI_API_KEY / AI_API_KEY (AIza*) is provided
  try {
    const mimeMatch = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/);
    if (!mimeMatch) {
      return {
        usedVisionApi: false,
        provider: "gemini-vision",
        model: "gemini-2.5-flash",
        rawTranscript: "",
        answersByQuestionId: {},
        error: "Invalid image data URL",
      };
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${
      process.env.VLM_MODEL || "gemini-2.5-flash"
    }:generateContent?key=${key}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: `${systemPrompt}\n\n${userPrompt}` },
              { inline_data: { mime_type: mimeMatch[1], data: mimeMatch[2] } },
            ],
          },
        ],
        generationConfig: { temperature: 0.0, maxOutputTokens: 1024 },
      }),
    });
    if (res.ok) {
      const data = await res.json();
      const content: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const parsed = extractJsonBlock(content);
      const answersMap: Record<string, VisionOcrExtractedAnswer> = {};
      if (parsed && Array.isArray(parsed.answers)) {
        for (const item of parsed.answers as Record<string, unknown>[]) {
          const qId = String(item.questionId || "");
          if (!qId) continue;
          answersMap[qId] = {
            questionId: qId,
            text: String(item.text || "").trim(),
            selectedOption: item.selectedOption
              ? String(item.selectedOption).trim().toUpperCase()
              : undefined,
            ocrConfidence: Number(
              Math.max(0.1, Math.min(0.99, Number(item.ocrConfidence ?? 0.88))).toFixed(4)
            ),
          };
        }
      }
      return {
        usedVisionApi: true,
        provider: "gemini-vision",
        model: process.env.VLM_MODEL || "gemini-2.5-flash",
        rawTranscript: String(parsed?.rawTranscript || content).trim(),
        answersByQuestionId: answersMap,
      };
    }
  } catch {
    // Fallback
  }

  return {
    usedVisionApi: false,
    provider: "none",
    model: "none",
    rawTranscript: "",
    answersByQuestionId: {},
    error: "Vision OCR provider unavailable.",
  };
}
