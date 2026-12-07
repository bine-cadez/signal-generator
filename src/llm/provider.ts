import type { AppConfig, LlmProviderName } from "../config.js";
import { fetchJson } from "../utils/http.js";

export interface LlmClient {
  readonly provider: LlmProviderName;
  readonly model: string;
  readonly enabled: boolean;
  completeJson<T>(systemPrompt: string, userPrompt: string, maxTokens?: number): Promise<T>;
}

export function createLlmClient(config: AppConfig): LlmClient {
  const { llmProvider: provider, llmModel: model } = config;
  const enabled = isProviderReady(config);

  return {
    provider,
    model,
    enabled,
    async completeJson<T>(systemPrompt: string, userPrompt: string, maxTokens = 2400): Promise<T> {
      if (!enabled) {
        throw new Error("No LLM provider configured");
      }

      let rawText = "";
      if (provider === "gemini") {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey!)}`;
        const res = await fetchJson<{
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        }>(url, {
          method: "POST",
          timeoutMs: 45_000,
          headers: { "Content-Type": "application/json" },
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
        const res = await fetchJson<{
          choices?: Array<{ message?: { content?: string } }>;
        }>(url, {
          method: "POST",
          timeoutMs: 45_000,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
            ...(provider === "openrouter" ? { "HTTP-Referer": "https://github.com/local/signal-radar", "X-Title": "Signal Radar" } : {}),
          },
          body: JSON.stringify({
            model,
            temperature: 0.4,
            max_tokens: maxTokens,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
          }),
        });
        rawText = res.choices?.[0]?.message?.content || "";
      } else if (provider === "anthropic") {
        const res = await fetchJson<{
          content?: Array<{ type: string; text?: string }>;
        }>("https://api.anthropic.com/v1/messages", {
          method: "POST",
          timeoutMs: 45_000,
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
            timeoutMs: 90_000,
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

      return parseJsonLoose<T>(rawText);
    },
  };
}

function isProviderReady(config: AppConfig): boolean {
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
      return Boolean(config.llmModel && config.llmModel !== "deterministic-heuristic");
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
