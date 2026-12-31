import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPreflight, runLlmPreflight } from "../src/llm/preflight.js";
import { assessRunHealth, jobOutcome, summarizeRun } from "../src/pipeline/health.js";
import type { CollectorRunResult } from "../src/types.js";
import { jsonResponse, llmConfig, memoryRepo } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

const CURRENT = ["anthropic/claude-haiku-5.5", "anthropic/claude-sonnet-5.6", "anthropic/claude-opus-5.6"].map((id) => ({ id }));

/** OpenRouter's list of models and its answer about the key. Without a list, the request fails. */
function stubOpenRouter(models: Array<{ id: string; expiration_date?: string }> | null, key: { status?: number; left?: number } = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/api/v1/key")) return jsonResponse({ data: { limit_remaining: key.left ?? null } }, key.status);
      if (url.endsWith("/api/v1/models")) return models ? jsonResponse({ data: models }) : jsonResponse({}, 404);
      throw new Error(`Unexpected request: ${url}`);
    }),
  );
}

describe("model check before a run", () => {
  it("replaces a retired model and names the setting to change", async () => {
    stubOpenRouter(CURRENT);
    const config = llmConfig({ LLM_SYNTH_MODEL: "anthropic/claude-sonnet-4" });
    const check = await runLlmPreflight(config);

    expect(check.ready).toBe(true);
    expect(check.stages.map((s) => [s.stage, s.status])).toEqual([["extract", "ok"], ["synth", "replaced"], ["critic", "replaced"]]);
    expect(check.warnings[0]).toBe("anthropic/claude-sonnet-4 is no longer available; using anthropic/claude-sonnet-5.6. Update LLM_SYNTH_MODEL.");
    const used = applyPreflight(config, check);
    expect([used.llmSynthModel, used.llmCriticModel]).toEqual(["anthropic/claude-sonnet-5.6", "anthropic/claude-opus-5.6"]);
  });

  it("warns while a model still works and replaces it once its date has passed", async () => {
    stubOpenRouter([...CURRENT, { id: "openai/gpt-4o-mini" }, { id: "vendor/soon-gone", expiration_date: "2027-01-20" }]);
    const config = llmConfig({ LLM_EXTRACT_MODEL: "openai/gpt-4o-mini", LLM_SYNTH_MODEL: "vendor/soon-gone", LLM_CRITIC_MODEL: CURRENT[2].id });
    const states = async (day: string) => (await runLlmPreflight(config, new Date(day))).stages.map((s) => `${s.status}: ${s.effective}`);

    expect(await states("2026-10-01")).toEqual(["ok: openai/gpt-4o-mini", "ok: vendor/soon-gone", "ok: anthropic/claude-opus-5.6"]);
    expect(await states("2026-12-31")).toEqual(["retiring: openai/gpt-4o-mini", "retiring: vendor/soon-gone", "ok: anthropic/claude-opus-5.6"]);
    expect(await states("2027-02-01")).toEqual(["replaced: anthropic/claude-haiku-5.5", "replaced: anthropic/claude-sonnet-5.6", "ok: anthropic/claude-opus-5.6"]);
  });

  it("says that a run cannot work with a rejected key, without credit or without any model", async () => {
    stubOpenRouter(CURRENT, { status: 401 });
    expect(await runLlmPreflight(llmConfig())).toMatchObject({ ready: false, warnings: ["OpenRouter rejected the API key (HTTP 401)."] });
    stubOpenRouter(CURRENT, { left: 0 });
    expect(await runLlmPreflight(llmConfig())).toMatchObject({ ready: false, warnings: ["The OpenRouter key has used up its spending limit."] });
    stubOpenRouter([{ id: "vendor/something-else" }]);
    expect((await runLlmPreflight(llmConfig())).stages.every((s) => s.status === "unavailable" && s.effective === null)).toBe(true);
  });

  it("keeps the configured models when the provider cannot be asked", async () => {
    stubOpenRouter(null, { left: 1.5 });
    const check = await runLlmPreflight(llmConfig());
    expect(check.ready).toBe(true);
    expect(check.stages.every((s) => s.status === "unverified" && s.effective === s.configured)).toBe(true);
    expect(check.warnings).toEqual(["The OpenRouter key has only $1.50 left of its spending limit."]);
  });
});

describe("run health", () => {
  const source = (collectorId: string, status: "ok" | "skipped" | "error", message?: string) => ({ collectorId, status, message });

  it("calls a run failed when no brief could be written, as in December 2026", () => {
    const health = assessRunHealth({
      collectors: [source("hn_algolia", "ok")],
      synthesis: { llmCount: 0, failedCount: 12, firstError: "HTTP 404: claude-sonnet-4 is no longer available" },
    });
    expect(health.status).toBe("failed");
    expect(jobOutcome(health)).toEqual({ status: "failed", phase: "done", error: expect.stringContaining("all 12 attempts failed. HTTP 404: claude-sonnet-4") });
    expect(summarizeRun({ inserted: 9, extracted: 5, discarded: 4, themes: 2, written: 0, visible: 0, costUsd: 0, health })).toMatch(/^Failed: No brief could be written/);
  });

  it("names the sources that failed or went silent and still finishes the run", () => {
    const health = assessRunHealth({
      collectors: [source("hn_algolia", "ok"), source("reddit_arctic_shift", "error", "HTTP 500"), source("serper_pain_dorks", "skipped")],
      silent: [{ collectorId: "apify_b2b_reviews", message: null }],
      synthesis: { llmCount: 3, failedCount: 1, firstError: "Timeout" },
    });
    expect(health).toEqual({
      status: "degraded",
      problems: [
        "1 brief(s) could not be written; the next run tries again. Timeout",
        "1 of 2 sources failed: reddit_arctic_shift (HTTP 500)",
        "Returned nothing in their last 3 runs: apify_b2b_reviews",
      ],
    });
    expect(jobOutcome(health)).toMatchObject({ status: "completed", error: null });
  });

  it("says that problems are waiting because the run was out of money", () => {
    const health = assessRunHealth({ synthesis: { llmCount: 3, failedCount: 0, overBudgetCount: 4 } });
    expect(health).toEqual({ status: "degraded", problems: [expect.stringMatching(/out of calls or money before 4 problem\(s\).*MAX_LLM_COST_PER_RUN_USD/)] });
  });

  it("fails when every source failed or the LLM read nothing", () => {
    expect(assessRunHealth({ collectors: [source("a", "error"), source("b", "error"), source("c", "skipped")] }).status).toBe("failed");
    expect(assessRunHealth({ extraction: { llmBatches: 0, fallbackBatches: 2, fallbackItems: 30 } }).status).toBe("failed");
    expect(assessRunHealth({ extraction: { llmBatches: 5, fallbackBatches: 1, fallbackItems: 10 } }).status).toBe("degraded");
    expect(assessRunHealth({ collectors: [source("a", "ok"), source("c", "skipped")] })).toEqual({ status: "ok", problems: [] });
  });

  it("finds sources that returned nothing three times in a row", async () => {
    const repo = memoryRepo();
    const log = (collectorId: string, fetched: number, fields: Partial<CollectorRunResult> = {}) =>
      repo.logCollectorRun({ collectorId, pillar: "1_direct_pain", status: "ok", fetched, inserted: 0, durationMs: 1, ...fields });
    for (const fetched of [0, 0, 0]) await log("always_empty", fetched);
    await log("always_empty", 0, { message: "HTTP 403" });
    for (const fetched of [0, 5, 0]) await log("sometimes_empty", fetched);
    for (const fetched of [0, 0]) await log("new_source", fetched);
    for (const fetched of [0, 0, 0]) await log("needs_a_key", fetched, { status: "skipped" });
    for (const fetched of [0, 0, 0]) await log("switched_off", fetched);
    const inUse = ["always_empty", "sometimes_empty", "new_source", "needs_a_key"];
    expect(await repo.listSilentCollectors(inUse)).toEqual([{ collectorId: "always_empty", message: "HTTP 403" }]);
  });
});
