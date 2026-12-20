/**
 * ExamVision AI — Centralized Server-Side NVIDIA NIM API Client
 *
 * Responsibilities:
 * - Server-only authenticated access to NVIDIA NIM OpenAI-compatible endpoints
 * - Configurable Vision and Grading/Reasoning models via standard NVIDIA_* env vars
 * - Text inference, multimodal image inference, and structured JSON parsing
 * - Request timeouts, bounded retries, exponential backoff, and HTTP 429 Retry-After support
 * - Strict separation of retryable vs. permanent (auth/config/404) errors
 * - Token usage & latency tracking with safe logging (never logs API keys or student text)
 *
 * NOTE: Does NOT require VLM_API_KEY / VLM_MODEL / VLM_PROVIDER and NEVER silently
 * transmits student data to third-party fallback providers.
 */

export const DEFAULT_NVIDIA_API_BASE = "https://integrate.api.nvidia.com/v1";
export const DEFAULT_NVIDIA_VISION_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
export const DEFAULT_NVIDIA_GRADING_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";
export const DEFAULT_NVIDIA_TIMEOUT_MS = 45_000;
export const DEFAULT_NVIDIA_MAX_RETRIES = 2;

export type NvidiaErrorCode =
  | "CLIENT_SIDE_FORBIDDEN"
  | "CONFIG_ERROR"
  | "AUTH_ERROR"
  | "MODEL_NOT_FOUND"
  | "BAD_REQUEST"
  | "RATE_LIMITED"
  | "SERVER_ERROR"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "PARSE_ERROR";

export class NvidiaApiError extends Error {
  readonly code: NvidiaErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly model?: string;
  readonly retryAfterMs?: number;

  constructor(params: {
    code: NvidiaErrorCode;
    message: string;
    retryable: boolean;
    status?: number;
    model?: string;
    retryAfterMs?: number;
  }) {
    super(params.message);
    this.name = "NvidiaApiError";
    this.code = params.code;
    this.retryable = params.retryable;
    this.status = params.status;
    this.model = params.model;
    this.retryAfterMs = params.retryAfterMs;
  }
}

export interface NvidiaClientConfig {
  apiKey: string;
  apiBase: string;
  visionModel: string;
  gradingModel: string;
  timeoutMs: number;
  maxRetries: number;
}

export interface NvidiaTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface NvidiaInferenceResult {
  text: string;
  model: string;
  latencyMs: number;
  attempts: number;
  usage: NvidiaTokenUsage;
  requestId?: string;
}

export interface NvidiaJsonResult<T> extends NvidiaInferenceResult {
  data: T;
}

export interface NvidiaTextRequest {
  systemPrompt?: string;
  userPrompt: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  disableThinking?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
  /** Optional absolute epoch-ms deadline constraining all attempts and backoff sleeps. */
  deadlineAtMs?: number;
}

export interface NvidiaVisionRequest {
  systemPrompt?: string;
  userPrompt: string;
  /** One or more base64 data URLs (`data:image/jpeg;base64,...`) or HTTPS image URLs. */
  images: string[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  disableThinking?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
  /** Optional absolute epoch-ms deadline constraining all attempts and backoff sleeps. */
  deadlineAtMs?: number;
}

export interface NvidiaClientDeps {
  config?: Partial<NvidiaClientConfig>;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: (event: string, meta: Record<string, unknown>) => void;
}

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new NvidiaApiError({
      code: "CLIENT_SIDE_FORBIDDEN",
      message: "NvidiaClient is server-side only and cannot be executed in a browser bundle.",
      retryable: false,
    });
  }
}

function cleanEnvValue(raw: string | undefined): string {
  return (raw || "").trim().replace(/^["']|["']$/g, "");
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const clean = cleanEnvValue(raw);
  if (!clean) return fallback;
  const n = Number(clean);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function resolveNvidiaConfig(
  overrides?: Partial<NvidiaClientConfig>
): NvidiaClientConfig {
  assertServerSide();
  const apiKey = cleanEnvValue(overrides?.apiKey ?? process.env.NVIDIA_API_KEY);
  const apiBase = (
    cleanEnvValue(overrides?.apiBase ?? process.env.NVIDIA_API_BASE) ||
    DEFAULT_NVIDIA_API_BASE
  ).replace(/\/+$/, "");
  const visionModel =
    cleanEnvValue(overrides?.visionModel ?? process.env.NVIDIA_VISION_MODEL) ||
    DEFAULT_NVIDIA_VISION_MODEL;
  const gradingModel =
    cleanEnvValue(overrides?.gradingModel ?? process.env.NVIDIA_GRADING_MODEL) ||
    DEFAULT_NVIDIA_GRADING_MODEL;
  const timeoutMs =
    overrides?.timeoutMs !== undefined
      ? Math.max(100, Math.min(180_000, Math.round(overrides.timeoutMs)))
      : parsePositiveInt(
          process.env.NVIDIA_REQUEST_TIMEOUT_MS,
          DEFAULT_NVIDIA_TIMEOUT_MS,
          1_000,
          180_000
        );
  const maxRetries =
    overrides?.maxRetries !== undefined
      ? Math.max(0, Math.min(5, Math.round(overrides.maxRetries)))
      : parsePositiveInt(
          process.env.NVIDIA_MAX_RETRIES,
          DEFAULT_NVIDIA_MAX_RETRIES,
          0,
          5
        );

  return {
    apiKey,
    apiBase,
    visionModel,
    gradingModel,
    timeoutMs,
    maxRetries,
  };
}

/**
 * Returns a non-secret configuration snapshot safe for diagnostics and health checks.
 */
export function getSafeNvidiaConfigSnapshot(
  overrides?: Partial<NvidiaClientConfig>
): Omit<NvidiaClientConfig, "apiKey"> & { apiKeyConfigured: boolean } {
  const cfg = resolveNvidiaConfig(overrides);
  return {
    apiKeyConfigured: Boolean(cfg.apiKey && cfg.apiKey.startsWith("nvapi-")),
    apiBase: cfg.apiBase,
    visionModel: cfg.visionModel,
    gradingModel: cfg.gradingModel,
    timeoutMs: cfg.timeoutMs,
    maxRetries: cfg.maxRetries,
  };
}

/**
 * Robustly extracts a JSON object or array from an LLM response (handles markdown code fences).
 */
export function parseStructuredJson<T = Record<string, unknown>>(rawText: string): T {
  const trimmed = (rawText || "").trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const objStart = candidate.indexOf("{");
    const objEnd = candidate.lastIndexOf("}");
    if (objStart !== -1 && objEnd > objStart) {
      try {
        return JSON.parse(candidate.slice(objStart, objEnd + 1)) as T;
      } catch {
        // Fall through to array attempt
      }
    }
    const arrStart = candidate.indexOf("[");
    const arrEnd = candidate.lastIndexOf("]");
    if (arrStart !== -1 && arrEnd > arrStart) {
      try {
        return JSON.parse(candidate.slice(arrStart, arrEnd + 1)) as T;
      } catch {
        // Fall through to error
      }
    }
  }

  throw new NvidiaApiError({
    code: "PARSE_ERROR",
    message: "Model response did not contain valid JSON.",
    retryable: false,
  });
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const secs = Number(headerVal.trim());
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.min(Number.MAX_SAFE_INTEGER, Math.round(secs * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultSafeLogger(event: string, meta: Record<string, unknown>): void {
  if (process.env.NODE_ENV === "test") return;
  console.info(`[NvidiaClient] ${event}`, JSON.stringify(meta));
}

export class NvidiaClient {
  private readonly cfg: NvidiaClientConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly logger: (event: string, meta: Record<string, unknown>) => void;

  constructor(deps: NvidiaClientDeps = {}) {
    assertServerSide();
    this.cfg = resolveNvidiaConfig(deps.config);
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.sleepImpl = deps.sleepImpl ?? defaultSleep;
    this.logger = deps.logger ?? defaultSafeLogger;
  }

  private validateCredentials(): void {
    if (!this.cfg.apiKey) {
      throw new NvidiaApiError({
        code: "CONFIG_ERROR",
        message: "NVIDIA_API_KEY is missing in server environment configuration.",
        retryable: false,
      });
    }
    if (!this.cfg.apiKey.startsWith("nvapi-")) {
      throw new NvidiaApiError({
        code: "CONFIG_ERROR",
        message: "NVIDIA_API_KEY format is invalid (expected 'nvapi-' prefix).",
        retryable: false,
      });
    }
    try {
      const parsed = new URL(this.cfg.apiBase);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Error("Invalid protocol");
      }
    } catch {
      throw new NvidiaApiError({
        code: "CONFIG_ERROR",
        message: `NVIDIA_API_BASE is not a valid URL: ${this.cfg.apiBase}`,
        retryable: false,
      });
    }
  }

  private classifyHttpError(status: number, model: string, retryAfterMs?: number): NvidiaApiError {
    if (status === 401 || status === 403) {
      return new NvidiaApiError({
        code: "AUTH_ERROR",
        message: `NVIDIA NIM authentication/authorization failed (HTTP ${status}). Verify NVIDIA_API_KEY permissions.`,
        retryable: false,
        status,
        model,
      });
    }
    if (status === 404) {
      return new NvidiaApiError({
        code: "MODEL_NOT_FOUND",
        message: `NVIDIA NIM model '${model}' is not accessible for this account (HTTP 404).`,
        retryable: false,
        status,
        model,
      });
    }
    if (status === 429) {
      return new NvidiaApiError({
        code: "RATE_LIMITED",
        message: `NVIDIA NIM rate limit exceeded for '${model}' (HTTP 429).`,
        retryable: true,
        status,
        model,
        retryAfterMs,
      });
    }
    if (status >= 500 && status <= 599) {
      return new NvidiaApiError({
        code: "SERVER_ERROR",
        message: `NVIDIA NIM transient server error (HTTP ${status}) on '${model}'.`,
        retryable: true,
        status,
        model,
        retryAfterMs,
      });
    }
    return new NvidiaApiError({
      code: "BAD_REQUEST",
      message: `NVIDIA NIM rejected request for '${model}' (HTTP ${status}).`,
      retryable: false,
      status,
      model,
    });
  }

  private async executeChatCompletion(params: {
    model: string;
    messages: Record<string, unknown>[];
    temperature: number;
    maxTokens: number;
    disableThinking: boolean;
    timeoutMs: number;
    maxRetries: number;
    deadlineAtMs?: number;
  }): Promise<NvidiaInferenceResult> {
    this.validateCredentials();

    const body: Record<string, unknown> = {
      model: params.model,
      messages: params.messages,
      temperature: params.temperature,
      max_tokens: params.maxTokens,
    };
    if (
      params.disableThinking &&
      (/nemotron/i.test(params.model) || /qwen/i.test(params.model))
    ) {
      body.chat_template_kwargs = { enable_thinking: false };
    }

    const totalAttempts = params.maxRetries + 1;
    let lastError: NvidiaApiError | null = null;

    for (let attempt = 1; attempt <= totalAttempts; attempt++) {
      let attemptTimeoutMs = params.timeoutMs;
      if (params.deadlineAtMs !== undefined) {
        const remaining = params.deadlineAtMs - Date.now();
        if (remaining <= 50) {
          throw new NvidiaApiError({
            code: "TIMEOUT",
            message: `NVIDIA NIM request to '${params.model}' exhausted overall deadline before attempt ${attempt}.`,
            retryable: true,
            model: params.model,
          });
        }
        attemptTimeoutMs = Math.min(attemptTimeoutMs, remaining);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), attemptTimeoutMs);
      const t0 = Date.now();

      try {
        const res = await this.fetchImpl(`${this.cfg.apiBase}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.cfg.apiKey}`,
          },
          redirect: "error",
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        const latencyMs = Date.now() - t0;
        const requestId = res.headers.get("x-request-id") || undefined;

        if (!res.ok) {
          clearTimeout(timer);
          const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
          const err = this.classifyHttpError(res.status, params.model, retryAfterMs);
          lastError = err;

          this.logger("request_failed", {
            model: params.model,
            attempt,
            totalAttempts,
            status: res.status,
            code: err.code,
            retryable: err.retryable,
            latencyMs,
            requestId,
          });

          if (!err.retryable || attempt >= totalAttempts) {
            throw err;
          }

          const backoffMs =
            err.retryAfterMs !== undefined
              ? Math.min(30_000, err.retryAfterMs)
              : Math.min(12_000, 600 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200));
          if (params.deadlineAtMs !== undefined && Date.now() + backoffMs >= params.deadlineAtMs - 100) {
            throw err;
          }
          await this.sleepImpl(backoffMs);
          continue;
        }

        const json = (await res.json().catch((error: unknown) => {
          if (!(error instanceof SyntaxError)) throw error;
          throw new NvidiaApiError({
            code: "PARSE_ERROR", message: "NVIDIA returned an invalid response body.",
            retryable: false, model: params.model,
          });
        })) as {
          choices?: { message?: { content?: string } }[];
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
          };
        };

        clearTimeout(timer);
        const text = String(json?.choices?.[0]?.message?.content ?? "").trim();
        const usage: NvidiaTokenUsage = {
          promptTokens: Number(json?.usage?.prompt_tokens ?? 0),
          completionTokens: Number(json?.usage?.completion_tokens ?? 0),
          totalTokens: Number(json?.usage?.total_tokens ?? 0),
        };

        this.logger("request_ok", {
          model: params.model,
          attempt,
          latencyMs,
          totalTokens: usage.totalTokens,
          requestId,
        });

        return {
          text,
          model: params.model,
          latencyMs,
          attempts: attempt,
          usage,
          requestId,
        };
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof NvidiaApiError) {
          throw err;
        }
        const latencyMs = Date.now() - t0;
        const isAbort =
          err instanceof Error &&
          (err.name === "AbortError" || /abort|timeout/i.test(err.message));

        const wrapped = new NvidiaApiError({
          code: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
          message: isAbort
            ? `NVIDIA NIM request to '${params.model}' timed out after ${attemptTimeoutMs}ms.`
            : `Network error calling NVIDIA NIM '${params.model}': ${
                err instanceof Error ? err.message : "unknown error"
              }`,
          retryable: true,
          model: params.model,
        });
        lastError = wrapped;

        this.logger("request_exception", {
          model: params.model,
          attempt,
          totalAttempts,
          code: wrapped.code,
          latencyMs,
        });

        if (attempt >= totalAttempts) {
          throw wrapped;
        }

        const backoffMs = Math.min(
          10_000,
          600 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200)
        );
        if (params.deadlineAtMs !== undefined && Date.now() + backoffMs >= params.deadlineAtMs - 100) {
          throw wrapped;
        }
        await this.sleepImpl(backoffMs);
      }
    }

    throw (
      lastError ||
      new NvidiaApiError({
        code: "NETWORK_ERROR",
        message: "NVIDIA NIM request failed after retries.",
        retryable: false,
        model: params.model,
      })
    );
  }

  /**
   * Lightweight connectivity and authentication check via `GET /v1/models`.
   */
  async checkHealth(): Promise<{
    ok: boolean;
    latencyMs: number;
    catalogCount: number;
    visionModelListed: boolean;
    gradingModelListed: boolean;
  }> {
    this.validateCredentials();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(15_000, this.cfg.timeoutMs));
    const t0 = Date.now();
    try {
      const res = await this.fetchImpl(`${this.cfg.apiBase}/models`, {
        method: "GET",
        headers: { Authorization: `Bearer ${this.cfg.apiKey}` },
        signal: controller.signal,
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - t0;
      if (!res.ok) {
        throw this.classifyHttpError(res.status, "models");
      }
      const data = (await res.json()) as { data?: { id?: string }[] };
      const ids = new Set((data.data || []).map((m) => String(m.id || "")));
      return {
        ok: true,
        latencyMs,
        catalogCount: ids.size,
        visionModelListed: ids.has(this.cfg.visionModel),
        gradingModelListed: ids.has(this.cfg.gradingModel),
      };
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof NvidiaApiError) throw err;
      throw new NvidiaApiError({
        code: "NETWORK_ERROR",
        message: err instanceof Error ? err.message : "Health check failed.",
        retryable: true,
      });
    }
  }

  /**
   * Text / reasoning inference using the configured grading model (or explicit override).
   */
  async inferText(req: NvidiaTextRequest): Promise<NvidiaInferenceResult> {
    const messages: Record<string, unknown>[] = [];
    if (req.systemPrompt?.trim()) {
      messages.push({ role: "system", content: req.systemPrompt.trim() });
    }
    messages.push({ role: "user", content: req.userPrompt });

    return this.executeChatCompletion({
      model: req.model || this.cfg.gradingModel,
      messages,
      temperature: req.temperature ?? 0.0,
      maxTokens: req.maxTokens ?? 1200,
      disableThinking: req.disableThinking ?? true,
      timeoutMs: req.timeoutMs ?? this.cfg.timeoutMs,
      maxRetries: req.maxRetries ?? this.cfg.maxRetries,
      deadlineAtMs: req.deadlineAtMs,
    });
  }

  /**
   * Structured JSON text inference with strict JSON parsing.
   */
  async inferJson<T = Record<string, unknown>>(
    req: NvidiaTextRequest
  ): Promise<NvidiaJsonResult<T>> {
    const res = await this.inferText(req);
    const data = parseStructuredJson<T>(res.text);
    return { ...res, data };
  }

  /**
   * Multimodal image + text inference using the configured vision model (or explicit override).
   */
  async inferVision(req: NvidiaVisionRequest): Promise<NvidiaInferenceResult> {
    const validImages = (req.images || []).filter(
      (u) => typeof u === "string" && (u.startsWith("data:image/") || u.startsWith("https://"))
    );
    if (validImages.length === 0) {
      throw new NvidiaApiError({
        code: "BAD_REQUEST",
        message: "inferVision requires at least one valid data:image/* or https:// image URL.",
        retryable: false,
      });
    }

    const userContent: Record<string, unknown>[] = [{ type: "text", text: req.userPrompt }];
    for (const url of validImages) {
      userContent.push({ type: "image_url", image_url: { url } });
    }

    const messages: Record<string, unknown>[] = [];
    if (req.systemPrompt?.trim()) {
      messages.push({ role: "system", content: req.systemPrompt.trim() });
    }
    messages.push({ role: "user", content: userContent });

    return this.executeChatCompletion({
      model: req.model || this.cfg.visionModel,
      messages,
      temperature: req.temperature ?? 0.0,
      maxTokens: req.maxTokens ?? 1600,
      disableThinking: req.disableThinking ?? true,
      timeoutMs: req.timeoutMs ?? this.cfg.timeoutMs,
      maxRetries: req.maxRetries ?? this.cfg.maxRetries,
      deadlineAtMs: req.deadlineAtMs,
    });
  }

  /**
   * Multimodal image -> structured JSON inference.
   */
  async inferVisionJson<T = Record<string, unknown>>(
    req: NvidiaVisionRequest
  ): Promise<NvidiaJsonResult<T>> {
    const res = await this.inferVision(req);
    const data = parseStructuredJson<T>(res.text);
    return { ...res, data };
  }
}

let cachedDefaultClient: NvidiaClient | null = null;

export function getNvidiaClient(): NvidiaClient {
  if (!cachedDefaultClient) {
    cachedDefaultClient = new NvidiaClient();
  }
  return cachedDefaultClient;
}
