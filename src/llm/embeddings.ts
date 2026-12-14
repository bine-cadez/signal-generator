import type { AppConfig } from "../config.js";
import { fetchJson } from "../utils/http.js";
import { budgetRemaining, LlmBudgetExceededError, type LlmCallBudget } from "./provider.js";

export interface EmbeddingClient {
  readonly enabled: boolean;
  readonly provider: "cloudflare_ai" | "openrouter" | "openai" | "gemini" | "ollama" | "none";
  readonly model: string;
  embedTexts(texts: string[]): Promise<number[][]>;
}

const EMBED_BATCH_SIZE = 48;

/**
 * Pluggable embedding client for semantic problem clustering:
 * 1. Cloudflare Workers AI (`@cf/baai/bge-base-en-v1.5`) — $0 within 10k free neurons/day
 * 2. OpenRouter (`openai/text-embedding-3-small`) — ~$0.02 / 1M tokens (~$0.002 per 1k signals)
 * 3. OpenAI (`text-embedding-3-small`)
 * 4. Gemini (`gemini-embedding-001`) — $0 Google AI Studio free tier
 * 5. Ollama (`nomic-embed-text`) — $0 local
 * Falls back cleanly to disabled (`enabled: false`), letting triangulator use boilerplate-stripped TF-IDF.
 */
export function createEmbeddingClient(
  config: AppConfig,
  options: { budget?: LlmCallBudget; disabled?: boolean } = {},
): EmbeddingClient {
  if (options.disabled) {
    return disabledEmbedder();
  }

  // 1. Cloudflare Workers AI binding (zero external HTTP subrequests, $0 free daily neurons)
  if (config.workersAi) {
    const ai = config.workersAi;
    const model = "@cf/baai/bge-base-en-v1.5";
    return {
      enabled: true,
      provider: "cloudflare_ai",
      model,
      async embedTexts(texts: string[]): Promise<number[][]> {
        const out: number[][] = [];
        for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
          const slice = texts.slice(i, i + EMBED_BATCH_SIZE);
          const res = (await ai.run(model, { text: slice })) as { data?: number[][] };
          if (!Array.isArray(res?.data) || res.data.length !== slice.length) {
            throw new Error("Cloudflare Workers AI embedding response shape mismatch");
          }
          out.push(...res.data);
        }
        return out;
      },
    };
  }

  const budget = options.budget;
  const chargeBudget = () => {
    if (!budget) return;
    if (budgetRemaining(budget) <= 0) throw new LlmBudgetExceededError(budget.max);
    budget.used++;
  };

  // 2. OpenRouter / OpenAI OpenAI-compatible embeddings endpoint
  if (
    (config.llmProvider === "openrouter" && config.openrouterApiKey) ||
    (config.llmProvider === "openai" && config.openaiApiKey)
  ) {
    const isOpenRouter = config.llmProvider === "openrouter";
    const url = isOpenRouter
      ? "https://openrouter.ai/api/v1/embeddings"
      : "https://api.openai.com/v1/embeddings";
    const apiKey = isOpenRouter ? config.openrouterApiKey! : config.openaiApiKey!;
    const model = config.llmEmbedModel || (isOpenRouter ? "openai/text-embedding-3-small" : "text-embedding-3-small");

    return {
      enabled: true,
      provider: isOpenRouter ? "openrouter" : "openai",
      model,
      async embedTexts(texts: string[]): Promise<number[][]> {
        const out: number[][] = [];
        for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
          chargeBudget();
          const slice = texts.slice(i, i + EMBED_BATCH_SIZE);
          const res = await fetchJson<{ data?: Array<{ index?: number; embedding?: number[] }> }>(url, {
            method: "POST",
            timeoutMs: 30_000,
            retries: 1,
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
              ...(isOpenRouter ? { "HTTP-Referer": "https://github.com/local/signal-radar", "X-Title": "Signal Radar" } : {}),
            },
            body: JSON.stringify({ model, input: slice }),
          });
          const rows = (res.data ?? []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
          if (rows.length !== slice.length || rows.some((r) => !Array.isArray(r.embedding))) {
            throw new Error(`Invalid embeddings response from ${config.llmProvider}/${model}`);
          }
          out.push(...rows.map((r) => r.embedding!));
        }
        return out;
      },
    };
  }

  // 3. Google Gemini batchEmbedContents
  if (config.llmProvider === "gemini" && config.geminiApiKey) {
    const model = config.llmEmbedModel || "gemini-embedding-001";
    const apiKey = config.geminiApiKey;
    return {
      enabled: true,
      provider: "gemini",
      model,
      async embedTexts(texts: string[]): Promise<number[][]> {
        const out: number[][] = [];
        for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
          chargeBudget();
          const slice = texts.slice(i, i + EMBED_BATCH_SIZE);
          const res = await fetchJson<{ embeddings?: Array<{ values?: number[] }> }>(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`,
            {
              method: "POST",
              timeoutMs: 30_000,
              retries: 1,
              headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
              body: JSON.stringify({
                requests: slice.map((text) => ({
                  model: `models/${model}`,
                  content: { parts: [{ text }] },
                })),
              }),
            },
          );
          const embs = res.embeddings ?? [];
          if (embs.length !== slice.length || embs.some((e) => !Array.isArray(e.values))) {
            throw new Error(`Invalid Gemini embeddings response for ${model}`);
          }
          out.push(...embs.map((e) => e.values!));
        }
        return out;
      },
    };
  }

  // 4. Local Ollama
  if (config.llmProvider === "ollama") {
    const model = config.llmEmbedModel || "nomic-embed-text";
    const baseUrl = config.ollamaBaseUrl.replace(/\/+$/, "");
    return {
      enabled: true,
      provider: "ollama",
      model,
      async embedTexts(texts: string[]): Promise<number[][]> {
        const out: number[][] = [];
        for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
          const slice = texts.slice(i, i + EMBED_BATCH_SIZE);
          const res = await fetchJson<{ embeddings?: number[][] }>(`${baseUrl}/api/embed`, {
            method: "POST",
            timeoutMs: 60_000,
            retries: 1,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model, input: slice }),
          });
          if (!Array.isArray(res.embeddings) || res.embeddings.length !== slice.length) {
            throw new Error(`Invalid Ollama embeddings response for ${model}`);
          }
          out.push(...res.embeddings);
        }
        return out;
      },
    };
  }

  return disabledEmbedder();
}

function disabledEmbedder(): EmbeddingClient {
  return {
    enabled: false,
    provider: "none",
    model: "",
    async embedTexts(): Promise<number[][]> {
      return [];
    },
  };
}

export function denseCosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}
