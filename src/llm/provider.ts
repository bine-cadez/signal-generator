import type { AppConfig, LlmProviderName } from "../config.js";
import { fetchJson, HttpError } from "../utils/http.js";
import { createEmbeddingClient, type EmbeddingClient } from "./embeddings.js";

export interface LlmClient {
  readonly provider: LlmProviderName;
  readonly model: string;
  readonly enabled: boolean;
  /** Shared per-run call budget (undefined = unlimited). */
  readonly budget?: LlmCallBudget;
  completeJson<T>(systemPrompt: string, userPrompt: string, maxTokens?: number): Promise<T>;
}

/**
 * Shared, mutable LLM call counter. Pass the same budget to several stage clients so the combined
 * extraction + synthesis spend of one pipeline run can never exceed `max` calls.
 */
export interface LlmCallBudget {
  readonly max: number;
  used: number;
}

export function createLlmBudget(max: number): LlmCallBudget {
  return { max: Math.max(0, Math.floor(max)), used: 0 };
}

export function budgetRemaining(budget: LlmCallBudget | undefined): number {
  return budget ? Math.max(0, budget.max - budget.used) : Number.POSITIVE_INFINITY;
}

export class LlmBudgetExceededError extends Error {
  constructor(max: number) {
    super(`LLM call budget exhausted (MAX_LLM_CALLS_PER_RUN=${max})`);
    this.name = "LlmBudgetExceededError";
  }
}

export interface LlmClientOptions {
  /** Use this model instead of config.llmModel. */
  modelOverride?: string;
  /** Convenience: create a private budget with this many calls (ignored if `budget` is given). */
  maxCalls?: number;
  /** Shared budget object (see createLlmBudget). */
  budget?: LlmCallBudget;
  /** Force a disabled client (e.g. LLM_EXTRACT_MODE=heuristic). */
  disabled?: boolean;
}

/** LLM HTTP calls retry transient failures (429/5xx/timeouts) twice with backoff; 4xx fail fast. */
const LLM_RETRIES = 2;

export function createLlmClient(config: AppConfig, options: LlmClientOptions = {}): LlmClient {
  const provider = config.llmProvider;
  const model = options.modelOverride?.trim() || config.llmModel;
  const enabled = !options.disabled && isProviderReady(config, model);
  const budget = options.budget ?? (options.maxCalls !== undefined ? createLlmBudget(options.maxCalls) : undefined);

  return {
    provider,
    model: enabled ? model : options.disabled ? "deterministic-heuristic" : model,
    enabled,
    budget,
    async completeJson<T>(systemPrompt: string, userPrompt: string, maxTokens = 2400): Promise<T> {
      if (!enabled) {
        throw new Error("No LLM provider configured");
      }
      if (budget) {
        if (budget.used >= budget.max) throw new LlmBudgetExceededError(budget.max);
        budget.used++;
      }

      let rawText = "";
      if (provider === "gemini") {
        // API key travels in a header (not the query string) so it can never leak into error logs
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
        const res = await fetchJson<{
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        }>(url, {
          method: "POST",
          timeoutMs: 60_000,
          retries: LLM_RETRIES,
          headers: { "Content-Type": "application/json", "x-goog-api-key": config.geminiApiKey! },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.4,
              maxOutputTokens: maxTokens,
              responseMimeType: "application/json",
            },
          }),
        });
        rawText = res.candidates?.[0]?.content?.parts?.[0]?.text || "";
      } else if (provider === "openrouter" || provider === "openai") {
        const url =
          provider === "openrouter"
            ? "https://openrouter.ai/api/v1/chat/completions"
            : "https://api.openai.com/v1/chat/completions";
        const apiKey = provider === "openrouter" ? config.openrouterApiKey! : config.openaiApiKey!;
        const headers = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          ...(provider === "openrouter" ? { "HTTP-Referer": "https://github.com/local/signal-radar", "X-Title": "Signal Radar" } : {}),
        };
        const buildBody = (withResponseFormat: boolean) =>
          JSON.stringify({
            model,
            temperature: 0.4,
            max_tokens: maxTokens,
            ...(withResponseFormat ? { response_format: { type: "json_object" } } : {}),
            messages: [
              { role: "system", content: withResponseFormat ? systemPrompt : `${systemPrompt}\nReturn ONLY valid JSON with no markdown fences.` },
              { role: "user", content: userPrompt },
            ],
          });
        type ChatResponse = { choices?: Array<{ message?: { content?: string } }> };
        let res: ChatResponse;
        try {
          res = await fetchJson<ChatResponse>(url, {
            method: "POST",
            timeoutMs: 60_000,
            retries: LLM_RETRIES,
            headers,
            body: buildBody(true),
          });
        } catch (error) {
          // Some models/routes reject JSON mode with HTTP 400 — retry once without it and rely on parseJsonLoose
          if (!isResponseFormatRejection(error)) throw error;
          console.warn(`[llm] ${provider}/${model} rejected response_format; retrying without JSON mode`);
          res = await fetchJson<ChatResponse>(url, {
            method: "POST",
            timeoutMs: 60_000,
            retries: LLM_RETRIES,
            headers,
            body: buildBody(false),
          });
        }
        rawText = res.choices?.[0]?.message?.content || "";
      } else if (provider === "anthropic") {
        const res = await fetchJson<{
          content?: Array<{ type: string; text?: string }>;
        }>("https://api.anthropic.com/v1/messages", {
          method: "POST",
          timeoutMs: 60_000,
          retries: LLM_RETRIES,
          headers: {
            "Content-Type": "application/json",
            "x-api-key": config.anthropicApiKey!,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model,
            max_tokens: maxTokens,
            temperature: 0.4,
            system: `${systemPrompt}\nReturn ONLY valid JSON with no markdown fences.`,
            messages: [{ role: "user", content: userPrompt }],
          }),
        });
        rawText = res.content?.find((c) => c.type === "text")?.text || "";
      } else if (provider === "ollama") {
        const res = await fetchJson<{ message?: { content?: string } }>(
          `${config.ollamaBaseUrl.replace(/\/+$/, "")}/api/chat`,
          {
            method: "POST",
            timeoutMs: 120_000,
            retries: LLM_RETRIES,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              model,
              stream: false,
              format: "json",
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userPrompt },
              ],
            }),
          },
        );
        rawText = res.message?.content || "";
      }

      if (!rawText.trim()) {
        throw new Error(`Empty completion from ${provider}/${model}`);
      }
      return parseJsonLoose<T>(rawText);
    },
  };
}

export interface StageLlmClients {
  extract: LlmClient;
  synth: LlmClient;
  critic: LlmClient;
  embed: EmbeddingClient;
  budget: LlmCallBudget;
}

/**
 * Build the per-run stage clients sharing ONE call budget (MAX_LLM_CALLS_PER_RUN):
 * - extract: LLM_EXTRACT_MODEL (disabled when LLM_EXTRACT_MODE=heuristic → $0 extraction)
 * - synth:   LLM_SYNTH_MODEL
 * - critic:  LLM_CRITIC_MODEL (defaults to LLM_SYNTH_MODEL)
 * - embed:   Cloudflare Workers AI ($0) or OpenRouter/OpenAI/Gemini/Ollama embeddings
 */
export function createStageLlmClients(config: AppConfig, budget = createLlmBudget(config.maxLlmCallsPerRun)): StageLlmClients {
  return {
    extract: createLlmClient(config, {
      modelOverride: config.llmExtractModel,
      budget,
      disabled: config.llmExtractMode === "heuristic",
    }),
    synth: createLlmClient(config, { modelOverride: config.llmSynthModel, budget }),
    critic: createLlmClient(config, { modelOverride: config.llmCriticModel, budget }),
    embed: createEmbeddingClient(config, { budget }),
    budget,
  };
}

function isResponseFormatRejection(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    error.status === 400 &&
    /response_format|json_object|json mode|json_schema|structured output/i.test(error.body)
  );
}

function isProviderReady(config: AppConfig, model: string): boolean {
  switch (config.llmProvider) {
    case "gemini":
      return Boolean(config.geminiApiKey);
    case "openrouter":
      return Boolean(config.openrouterApiKey);
    case "openai":
      return Boolean(config.openaiApiKey);
    case "anthropic":
      return Boolean(config.anthropicApiKey);
    case "ollama":
      return Boolean(model && model !== "deterministic-heuristic");
    default:
      return false;
  }
}

export function parseJsonLoose<T>(text: string): T {
  const trimmed = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const firstObj = trimmed.indexOf("{");
    const lastObj = trimmed.lastIndexOf("}");
    if (firstObj !== -1 && lastObj > firstObj) {
      return JSON.parse(trimmed.slice(firstObj, lastObj + 1)) as T;
    }
    const firstArr = trimmed.indexOf("[");
    const lastArr = trimmed.lastIndexOf("]");
    if (firstArr !== -1 && lastArr > firstArr) {
      return JSON.parse(trimmed.slice(firstArr, lastArr + 1)) as T;
    }
    throw new Error(`Failed to parse LLM JSON output: ${trimmed.slice(0, 160)}`);
  }
}
