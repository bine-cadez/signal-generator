import type { AppConfig, LlmProviderName } from "../config.js";
import { fetchJson, HttpError } from "../utils/http.js";
import { knownRetirement, LLM_STAGES, stageModels, type LlmStage } from "./models.js";

export interface StageModelCheck {
  stage: LlmStage;
  configured: string;
  /** Model the run will use. Null when neither the configured model nor a fallback is available. */
  effective: string | null;
  status: "ok" | "retiring" | "replaced" | "unavailable" | "unverified";
  retiresOn?: string;
}

export interface LlmPreflight {
  checkedAt: string;
  provider: LlmProviderName;
  /** False when a run could not use the LLM at all: rejected key, no credit left, or no model available. */
  ready: boolean;
  stages: StageModelCheck[];
  /** OpenRouter only: what is left of the key's own spending limit (null = the key has no limit). */
  keyCreditUsd?: number | null;
  warnings: string[];
}

export const PREFLIGHT_SETTING = "llm_preflight";

const RETIRING_SOON_DAYS = 45;
const LOW_CREDIT_USD = 2;
const ENV_NAME: Record<LlmStage, string> = {
  extract: "LLM_EXTRACT_MODEL",
  synth: "LLM_SYNTH_MODEL",
  critic: "LLM_CRITIC_MODEL",
};

/** Looks one model up. Undefined means the provider could not be asked. */
type ModelLookup = (model: string) => Promise<{ exists: boolean; retiresOn?: string } | undefined>;

/**
 * Check before a run that the configured models still exist, using the providers' free model
 * endpoints, so a retired model is replaced and reported instead of failing on every theme.
 */
export async function runLlmPreflight(config: AppConfig, now = new Date()): Promise<LlmPreflight> {
  const provider = config.llmProvider;
  const result: LlmPreflight = { checkedAt: now.toISOString(), provider, ready: true, stages: [], warnings: [] };
  if (provider === "none") return result;

  if (provider === "openrouter") {
    const key = await checkOpenRouterKey(config);
    result.keyCreditUsd = key.creditUsd;
    if (key.problem) {
      result.ready = false;
      result.warnings.push(key.problem);
    } else if (typeof key.creditUsd === "number" && key.creditUsd < LOW_CREDIT_USD) {
      result.warnings.push(`The OpenRouter key has only $${key.creditUsd.toFixed(2)} left of its spending limit.`);
    }
  }

  const lookup = await createModelLookup(config);
  for (const stage of LLM_STAGES) {
    if (stage === "extract" && config.llmExtractMode === "heuristic") continue;
    const check = await checkStage(config, stage, lookup, now);
    result.stages.push(check);
    const env = ENV_NAME[stage];
    if (check.status === "retiring") {
      result.warnings.push(`${check.configured} is retired on ${check.retiresOn}. Set ${env} to ${stageModels(provider, stage)[0]}.`);
    } else if (check.status === "replaced") {
      result.warnings.push(`${check.configured} is no longer available; using ${check.effective}. Update ${env}.`);
    } else if (check.status === "unavailable") {
      result.warnings.push(`${check.configured} is no longer available and no fallback was found. Update ${env}.`);
      result.ready = false;
    }
  }
  return result;
}

/** The config with every retired model swapped for the one the preflight picked. */
export function applyPreflight(config: AppConfig, preflight: LlmPreflight): AppConfig {
  const pick = (stage: LlmStage, current: string) =>
    preflight.stages.find((s) => s.stage === stage)?.effective ?? current;
  return {
    ...config,
    llmExtractModel: pick("extract", config.llmExtractModel),
    llmSynthModel: pick("synth", config.llmSynthModel),
    llmCriticModel: pick("critic", config.llmCriticModel),
  };
}

async function checkStage(config: AppConfig, stage: LlmStage, lookup: ModelLookup, now: Date): Promise<StageModelCheck> {
  const configured = { extract: config.llmExtractModel, synth: config.llmSynthModel, critic: config.llmCriticModel }[stage];
  const found = await lookup(configured);
  const retiresOn = found?.retiresOn ?? knownRetirement(configured);
  const daysLeft = retiresOn ? (Date.parse(retiresOn) - now.getTime()) / 86_400_000 : Number.POSITIVE_INFINITY;

  if (found?.exists !== false && daysLeft > 0) {
    if (daysLeft <= RETIRING_SOON_DAYS) return { stage, configured, effective: configured, status: "retiring", retiresOn };
    return { stage, configured, effective: configured, status: found ? "ok" : "unverified" };
  }
  for (const candidate of stageModels(config.llmProvider, stage)) {
    if (candidate !== configured && (await lookup(candidate))?.exists !== false) {
      return { stage, configured, effective: candidate, status: "replaced", retiresOn };
    }
  }
  return { stage, configured, effective: null, status: "unavailable", retiresOn };
}

async function checkOpenRouterKey(config: AppConfig): Promise<{ creditUsd?: number | null; problem?: string }> {
  try {
    const res = await fetchJson<{ data?: { limit_remaining?: number | null } }>("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${config.openrouterApiKey ?? ""}` },
    });
    const creditUsd = res.data?.limit_remaining;
    if (typeof creditUsd === "number" && creditUsd <= 0) {
      return { creditUsd, problem: "The OpenRouter key has used up its spending limit." };
    }
    return { creditUsd };
  } catch (error) {
    if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
      return { problem: `OpenRouter rejected the API key (HTTP ${error.status}).` };
    }
    return {};
  }
}

async function createModelLookup(config: AppConfig): Promise<ModelLookup> {
  if (config.llmProvider === "openrouter") {
    const catalog = await fetchOpenRouterCatalog();
    return async (model) => {
      if (!catalog) return undefined;
      const entry = catalog.get(model);
      return entry ? { exists: true, retiresOn: entry.retiresOn } : { exists: false };
    };
  }

  const cache = new Map<string, ReturnType<ModelLookup>>();
  return (model) => {
    const cached = cache.get(model) ?? lookupDirect(config, model);
    cache.set(model, cached);
    return cached;
  };
}

async function fetchOpenRouterCatalog(): Promise<Map<string, { retiresOn?: string }> | undefined> {
  try {
    const res = await fetchJson<{ data?: Array<{ id: string; expiration_date?: string | null }> }>(
      "https://openrouter.ai/api/v1/models",
      { timeoutMs: 20_000 },
    );
    if (!Array.isArray(res.data) || res.data.length === 0) return undefined;
    return new Map(res.data.map((m) => [m.id, { retiresOn: m.expiration_date ?? undefined }]));
  } catch (error) {
    console.warn(`[llm] Could not read the OpenRouter model list: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
    return undefined;
  }
}

async function lookupDirect(config: AppConfig, model: string): ReturnType<ModelLookup> {
  const request = modelInfoRequest(config, encodeURIComponent(model));
  if (!request) return undefined; // Ollama models are local
  try {
    await fetchJson(request.url, { headers: request.headers });
    return { exists: true };
  } catch (error) {
    return error instanceof HttpError && error.status === 404 ? { exists: false } : undefined;
  }
}

function modelInfoRequest(config: AppConfig, id: string): { url: string; headers: Record<string, string> } | undefined {
  switch (config.llmProvider) {
    case "anthropic":
      return {
        url: `https://api.anthropic.com/v1/models/${id}`,
        headers: { "x-api-key": config.anthropicApiKey ?? "", "anthropic-version": "2023-06-01" },
      };
    case "openai":
      return { url: `https://api.openai.com/v1/models/${id}`, headers: { Authorization: `Bearer ${config.openaiApiKey ?? ""}` } };
    case "gemini":
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${id}`,
        headers: { "x-goog-api-key": config.geminiApiKey ?? "" },
      };
    default:
      return undefined;
  }
}
