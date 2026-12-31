import type { LlmProviderName } from "../config.js";

export type LlmStage = "extract" | "synth" | "critic";
export type LlmEffort = "low" | "medium";

export const LLM_STAGES: readonly LlmStage[] = ["extract", "synth", "critic"];

/**
 * Models per provider and stage: the default first, then fallbacks for when a provider retires it.
 * A retired model stopped every brief from being written in December 2026 without anyone noticing.
 * Checked on 2026-12-31 against the OpenRouter catalogue and the providers' retirement pages.
 */
const STAGE_MODELS: Record<Exclude<LlmProviderName, "none">, Record<LlmStage, readonly string[]>> = {
  openrouter: {
    extract: ["anthropic/claude-haiku-5.5", "openai/gpt-6-luna"],
    synth: ["anthropic/claude-sonnet-5.6", "openai/gpt-6.2-sol"],
    critic: ["anthropic/claude-opus-5.6", "openai/gpt-6.2-sol"],
  },
  anthropic: {
    extract: ["claude-haiku-5-5"],
    synth: ["claude-sonnet-5-6", "claude-sonnet-5-5"],
    critic: ["claude-opus-5-6", "claude-opus-5-5"],
  },
  openai: {
    extract: ["gpt-6-luna"],
    synth: ["gpt-6.2-sol"],
    critic: ["gpt-6.2-sol"],
  },
  gemini: {
    extract: ["gemini-3.5-flash-lite", "gemini-3.8-flash"],
    synth: ["gemini-3.8-flash"],
    critic: ["gemini-3.8-flash"],
  },
  ollama: {
    extract: ["llama3.1:8b"],
    synth: ["llama3.1:8b"],
    critic: ["llama3.1:8b"],
  },
};

/** Default model for a stage, followed by its fallbacks. */
export function stageModels(provider: LlmProviderName, stage: LlmStage): readonly string[] {
  return provider === "none" ? [] : STAGE_MODELS[provider][stage];
}

/**
 * Retirement dates the OpenRouter catalogue does not show, by model name without the vendor prefix.
 * Source: https://developers.openai.com/api/docs/deprecations (read 2026-12-31).
 */
const KNOWN_RETIREMENTS: Record<string, string> = {
  "gpt-4o-mini": "2027-01-14",
  "gpt-4.1-mini": "2027-01-14",
};

export function knownRetirement(model: string): string | undefined {
  return KNOWN_RETIREMENTS[bareModelName(model)];
}

export interface ModelTraits {
  /** Current Claude and GPT models answer HTTP 400 to a custom temperature. */
  temperature: boolean;
  /** Thinks before answering. The thinking counts towards max_tokens, so it needs headroom. */
  reasoning: boolean;
}

export function modelTraits(model: string): ModelTraits {
  const name = bareModelName(model);
  if (name.startsWith("claude-")) {
    // Haiku/Sonnet/Opus 4.5 and older think only on request and reject the effort setting
    const major = /^claude-(?:[a-z]+-)?(\d+)(?:[.-](\d{1,2})(?!\d))?/.exec(name);
    const version = major ? Number(major[1]) + Number(major[2] ?? 0) / 10 : 5;
    return { temperature: false, reasoning: version >= 4.6 };
  }
  if (/^(gpt-[5-9]|o\d)/.test(name)) return { temperature: false, reasoning: true };
  if (/^gemini-(2\.5|[3-9])/.test(name)) return { temperature: false, reasoning: true };
  return { temperature: true, reasoning: false };
}

function bareModelName(model: string): string {
  return model.trim().toLowerCase().replace(/^.*\//, "").replace(/:.*$/, "");
}
