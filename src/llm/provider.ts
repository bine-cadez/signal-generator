import type { AppConfig, LlmProviderName } from "../config.js";
import { computeBackoffMs, fetchJson, HttpError, isRetryableError, isTimeoutError, sleep, type FetchOptions } from "../utils/http.js";
import { createEmbeddingClient, type EmbeddingClient } from "./embeddings.js";
import { modelTraits, stageModels, type LlmEffort, type LlmStage } from "./models.js";

export interface LlmClient {
  readonly provider: LlmProviderName;
  /** The model in use now. It changes when the provider reports the configured one as gone. */
  readonly model: string;
  readonly enabled: boolean;
  /** Shared per-run call budget (undefined = unlimited). */
  readonly budget?: LlmCallBudget;
  completeJson<T>(systemPrompt: string, userPrompt: string, maxTokens?: number): Promise<T>;
}

/**
 * Shared, mutable meter for one pipeline run. Pass the same budget to several stage clients so the
 * combined extraction + synthesis spend can never exceed `max` calls or `maxCostUsd`.
 */
export interface LlmCallBudget {
  readonly max: number;
  used: number;
  /** 0 = no cost limit. Only OpenRouter reports the cost of each call. */
  readonly maxCostUsd: number;
  costUsd: number;
  /** The dearest reply so far. Nobody reports what a call cost that timed out, so it counts as one of these. */
  dearestReplyUsd: number;
  inputTokens: number;
  outputTokens: number;
  /** One line per model that had to be replaced during the run. */
  modelSwitches: string[];
  /** Called after every request, so that the amount survives when the process does not. */
  onSpend?: () => Promise<void>;
}

export function createLlmBudget(max: number, maxCostUsd = 0): LlmCallBudget {
  return {
    max: Math.max(0, Math.floor(max)),
    used: 0,
    maxCostUsd: Math.max(0, maxCostUsd),
    costUsd: 0,
    dearestReplyUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    modelSwitches: [],
  };
}

function costLimitReached(budget: LlmCallBudget): boolean {
  return budget.maxCostUsd > 0 && budget.costUsd >= budget.maxCostUsd;
}

export function budgetRemaining(budget: LlmCallBudget | undefined): number {
  if (!budget) return Number.POSITIVE_INFINITY;
  return costLimitReached(budget) ? 0 : Math.max(0, budget.max - budget.used);
}

export class LlmBudgetExceededError extends Error {
  constructor(budget: LlmCallBudget) {
    super(
      costLimitReached(budget)
        ? `LLM cost budget exhausted (MAX_LLM_COST_PER_RUN_USD=${budget.maxCostUsd}, spent $${budget.costUsd.toFixed(2)})`
        : `LLM call budget exhausted (MAX_LLM_CALLS_PER_RUN=${budget.max})`,
    );
    this.name = "LlmBudgetExceededError";
  }
}

/** Count one request, or refuse it when the run is out of calls or money. Repeated requests cost money too. */
export function chargeCall(budget: LlmCallBudget | undefined): void {
  if (!budget) return;
  if (budgetRemaining(budget) <= 0) throw new LlmBudgetExceededError(budget);
  budget.used++;
}

/** Add what a request cost, and store the new total. */
export async function chargeCost(budget: LlmCallBudget | undefined, costUsd: number): Promise<void> {
  if (!budget) return;
  budget.costUsd += costUsd;
  budget.dearestReplyUsd = Math.max(budget.dearestReplyUsd, costUsd);
  await budget.onSpend?.();
}

export interface LlmClientOptions {
  /** Use this model instead of config.llmModel. */
  modelOverride?: string;
  /** Tried in order when the provider says the model is gone. */
  fallbackModels?: readonly string[];
  /** Convenience: create a private budget with this many calls (ignored if `budget` is given). */
  maxCalls?: number;
  /** Shared budget object (see createLlmBudget). */
  budget?: LlmCallBudget;
  /** Force a disabled client (e.g. LLM_EXTRACT_MODE=heuristic). */
  disabled?: boolean;
  /** Thinking effort for models that support it. Default "medium". */
  effort?: LlmEffort;
  timeoutMs?: number;
}

/** Transient failures (429/5xx) are retried twice, a timeout once, other 4xx not at all. */
const MAX_RETRIES = 2;
const MAX_TIMEOUT_RETRIES = 1;
const DEFAULT_TIMEOUT_MS = 120_000;
/** Extra room for thinking, which providers count towards the output limit. */
const REASONING_HEADROOM: Record<LlmEffort, number> = { low: 3_000, medium: 8_000 };

export function createLlmClient(config: AppConfig, options: LlmClientOptions = {}): LlmClient {
  const provider = config.llmProvider;
  let model = options.modelOverride?.trim() || config.llmModel;
  const enabled = !options.disabled && isProviderReady(config, model);
  const budget = options.budget ?? (options.maxCalls !== undefined ? createLlmBudget(options.maxCalls) : undefined);
  const fallbacks = [...new Set(options.fallbackModels ?? [])].filter((m) => m && m !== model);
  /** Models that rejected JSON mode. They get the instruction in words instead. */
  const withoutJsonMode = new Set<string>();

  /** Switch to the next fallback. Returns false when none is left. */
  function replaceModel(failed: string, reason: string): boolean {
    if (model !== failed) return true; // A parallel call already switched
    const next = fallbacks.shift();
    if (!next) return false;
    const note = `${failed} is unavailable (${reason}); using ${next} instead`;
    console.warn(`[llm] ${note}`);
    budget?.modelSwitches.push(note);
    model = next;
    return true;
  }

  return {
    provider,
    get model() {
      return options.disabled ? "deterministic-heuristic" : model;
    },
    enabled,
    budget,
    async completeJson<T>(systemPrompt: string, userPrompt: string, maxTokens = 2400): Promise<T> {
      if (!enabled) throw new Error("No LLM provider configured");

      let outputLimit = maxTokens;
      let retries = 0;
      let timeouts = 0;
      for (;;) {
        chargeCall(budget);
        const current = model;
        const jsonMode = !withoutJsonMode.has(current);
        let reply: Completion;
        try {
          reply = await sendChat(config, {
            model: current,
            system: systemPrompt,
            user: userPrompt,
            maxTokens: outputLimit,
            effort: options.effort ?? "medium",
            timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
            jsonMode,
          });
        } catch (error) {
          const timedOut = isTimeoutError(error);
          await chargeCost(budget, timedOut ? (budget?.dearestReplyUsd ?? 0) : 0);
          if (isModelUnavailable(error) && replaceModel(current, errorSummary(error))) continue;
          if (jsonMode && isResponseFormatRejection(error)) {
            console.warn(`[llm] ${provider}/${current} rejected response_format; going on without JSON mode`);
            withoutJsonMode.add(current);
            continue;
          }
          if (!isRetryableError(error) || retries >= MAX_RETRIES || (timedOut && ++timeouts > MAX_TIMEOUT_RETRIES)) throw error;
          await sleep((error instanceof HttpError ? error.retryAfterMs : null) ?? computeBackoffMs(retries));
          retries++;
          continue;
        }

        if (budget) {
          budget.inputTokens += reply.inputTokens;
          budget.outputTokens += reply.outputTokens;
        }
        await chargeCost(budget, reply.costUsd);
        if (reply.stop === "refused") throw new Error(`${provider}/${current} declined the request`);
        // In JSON mode a cut-off reply can still be valid JSON with empty fields, so never accept it
        if (reply.stop === "length") {
          if (outputLimit > maxTokens) {
            throw new Error(`${provider}/${current} reply was cut off twice (limit ${outputLimit} tokens)`);
          }
          outputLimit = maxTokens * 2;
          continue;
        }
        if (!reply.text.trim()) throw new Error(`Empty completion from ${provider}/${current}`);
        return parseJsonLoose<T>(reply.text);
      }
    },
  };
}

interface ChatRequest {
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  effort: LlmEffort;
  timeoutMs: number;
  /** Ask the provider to enforce JSON. The reply is parsed leniently either way. */
  jsonMode: boolean;
}

interface Completion {
  text: string;
  stop: "done" | "length" | "refused";
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const JSON_ONLY = "\nReturn ONLY valid JSON with no markdown fences.";

/** Send one request. It is never repeated here, because every attempt has to be counted. */
async function sendChat(config: AppConfig, req: ChatRequest): Promise<Completion> {
  const traits = modelTraits(req.model);
  const maxTokens = req.maxTokens + (traits.reasoning ? REASONING_HEADROOM[req.effort] : 0);
  const http = { method: "POST", timeoutMs: req.timeoutMs, retries: 0 } satisfies FetchOptions;

  switch (config.llmProvider) {
    case "openrouter":
    case "openai": {
      const isOpenRouter = config.llmProvider === "openrouter";
      const url = isOpenRouter
        ? "https://openrouter.ai/api/v1/chat/completions"
        : "https://api.openai.com/v1/chat/completions";
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${isOpenRouter ? config.openrouterApiKey! : config.openaiApiKey!}`,
        ...(isOpenRouter ? { "HTTP-Referer": "https://github.com/local/signal-radar", "X-Title": "Signal Radar" } : {}),
      };
      const reasoning = !traits.reasoning
        ? {}
        : isOpenRouter
          ? { reasoning: { effort: req.effort } }
          : { reasoning_effort: req.effort };
      const res = await fetchJson<{
        choices?: Array<{ message?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
        error?: { message?: string };
      }>(url, {
        ...http,
        headers,
        body: JSON.stringify({
          model: req.model,
          ...(traits.temperature ? { temperature: 0.2 } : {}),
          ...(!isOpenRouter && traits.reasoning ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
          ...reasoning,
          ...(req.jsonMode ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: req.jsonMode ? req.system : `${req.system}${JSON_ONLY}` },
            { role: "user", content: req.user },
          ],
        }),
      });
      // OpenRouter can answer HTTP 200 with an error object when the upstream provider fails
      if (!res.choices?.length && res.error) throw new Error(`${req.model}: ${res.error.message ?? "provider error"}`);
      const choice = res.choices?.[0];
      return {
        text: choice?.message?.content || "",
        stop:
          choice?.finish_reason === "length"
            ? "length"
            : choice?.finish_reason === "content_filter" || choice?.message?.refusal
              ? "refused"
              : "done",
        inputTokens: res.usage?.prompt_tokens ?? 0,
        outputTokens: res.usage?.completion_tokens ?? 0,
        costUsd: res.usage?.cost ?? 0,
      };
    }

    case "anthropic": {
      const res = await fetchJson<{
        content?: Array<{ type: string; text?: string }>;
        stop_reason?: string | null;
        usage?: { input_tokens?: number; output_tokens?: number };
      }>("https://api.anthropic.com/v1/messages", {
        ...http,
        headers: {
          "Content-Type": "application/json",
          "x-api-key": config.anthropicApiKey!,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: req.model,
          max_tokens: maxTokens,
          ...(traits.reasoning ? { output_config: { effort: req.effort } } : {}),
          system: `${req.system}${JSON_ONLY}`,
          messages: [{ role: "user", content: req.user }],
        }),
      });
      return {
        text: res.content?.find((c) => c.type === "text")?.text || "",
        stop: res.stop_reason === "max_tokens" ? "length" : res.stop_reason === "refusal" ? "refused" : "done",
        inputTokens: res.usage?.input_tokens ?? 0,
        outputTokens: res.usage?.output_tokens ?? 0,
        costUsd: 0,
      };
    }

    case "gemini": {
      // API key travels in a header (not the query string) so it can never leak into error logs
      const res = await fetchJson<{
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>;
        promptFeedback?: { blockReason?: string };
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
      }>(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(req.model)}:generateContent`, {
        ...http,
        headers: { "Content-Type": "application/json", "x-goog-api-key": config.geminiApiKey! },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.system }] },
          contents: [{ role: "user", parts: [{ text: req.user }] }],
          generationConfig: {
            ...(traits.temperature ? { temperature: 0.2 } : {}),
            maxOutputTokens: maxTokens,
            responseMimeType: "application/json",
          },
        }),
      });
      const candidate = res.candidates?.[0];
      const finish = candidate?.finishReason ?? "";
      return {
        text: (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join(""),
        stop:
          finish === "MAX_TOKENS"
            ? "length"
            : res.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCKLIST|SPII/.test(finish)
              ? "refused"
              : "done",
        inputTokens: res.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0),
        costUsd: 0,
      };
    }

    case "ollama": {
      const res = await fetchJson<{
        message?: { content?: string };
        done_reason?: string;
        prompt_eval_count?: number;
        eval_count?: number;
      }>(`${config.ollamaBaseUrl.replace(/\/+$/, "")}/api/chat`, {
        ...http,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: req.model,
          stream: false,
          format: "json",
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
        }),
      });
      return {
        text: res.message?.content || "",
        stop: res.done_reason === "length" ? "length" : "done",
        inputTokens: res.prompt_eval_count ?? 0,
        outputTokens: res.eval_count ?? 0,
        costUsd: 0,
      };
    }

    default:
      throw new Error("No LLM provider configured");
  }
}

export interface StageLlmClients {
  extract: LlmClient;
  synth: LlmClient;
  critic: LlmClient;
  embed: EmbeddingClient;
  budget: LlmCallBudget;
}

/** Client for one pipeline stage, with that stage's model, effort and fallbacks. */
export function createStageLlmClient(config: AppConfig, stage: LlmStage, budget?: LlmCallBudget): LlmClient {
  const model = { extract: config.llmExtractModel, synth: config.llmSynthModel, critic: config.llmCriticModel }[stage];
  return createLlmClient(config, {
    modelOverride: model,
    fallbackModels: config.llmProvider === "ollama" ? [] : stageModels(config.llmProvider, stage),
    budget,
    disabled: stage === "extract" && config.llmExtractMode === "heuristic",
    effort: stage === "extract" ? "low" : "medium",
    timeoutMs: stage === "extract" ? 90_000 : 150_000,
  });
}

/**
 * Build the per-run stage clients sharing ONE budget (MAX_LLM_CALLS_PER_RUN, MAX_LLM_COST_PER_RUN_USD):
 * - extract: LLM_EXTRACT_MODEL (disabled when LLM_EXTRACT_MODE=heuristic → $0 extraction)
 * - synth:   LLM_SYNTH_MODEL
 * - critic:  LLM_CRITIC_MODEL
 * - embed:   Cloudflare Workers AI ($0) or OpenRouter/OpenAI/Gemini/Ollama embeddings
 */
export function createStageLlmClients(
  config: AppConfig,
  budget = createLlmBudget(config.maxLlmCallsPerRun, config.maxLlmCostPerRunUsd),
): StageLlmClients {
  return {
    extract: createStageLlmClient(config, "extract", budget),
    synth: createStageLlmClient(config, "synth", budget),
    critic: createStageLlmClient(config, "critic", budget),
    embed: createEmbeddingClient(config, { budget }),
    budget,
  };
}

/** The provider says this model id does not exist (any more), as opposed to a broken request. */
export function isModelUnavailable(error: unknown): boolean {
  if (!(error instanceof HttpError)) return false;
  if (error.status === 404) return true;
  return error.status === 400 && /not a valid model|model\b.{0,80}\b(not found|does not exist|no longer available)/i.test(error.body);
}

function errorSummary(error: unknown): string {
  if (!(error instanceof HttpError)) return error instanceof Error ? error.message.slice(0, 120) : String(error);
  const message = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(error.body)?.[1] ?? error.body;
  return `HTTP ${error.status}: ${message.replace(/\s+/g, " ").slice(0, 120)}`;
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
