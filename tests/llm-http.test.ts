import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig, type AppConfig } from "../src/config.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import {
  createLlmBudget,
  createLlmClient,
  createStageLlmClients,
  LlmBudgetExceededError,
} from "../src/llm/provider.js";
import { extractSignals, requeueUnreviewedItems } from "../src/pipeline/extractor.js";
import { runFullPipeline } from "../src/pipeline/runner.js";
import { fetchText, HttpError, parseRetryAfter } from "../src/utils/http.js";
import { llmConfig, memoryRepo, reviews, stubLlm } from "./fixtures.js";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("fetchText retry classification", () => {
  it("retries 429 (respecting Retry-After) and 503 with backoff, then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("slow down", { status: 429, headers: { "Retry-After": "0" } }))
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response("ok-body", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const text = await fetchText("https://api.example.com/x", { retries: 2, retryBaseMs: 1 });
    expect(text).toBe("ok-body");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("retries network errors and timeouts", async () => {
    const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchText("https://api.example.com/x", { retries: 2, retryBaseMs: 1 })).resolves.toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([400, 401, 403, 404, 422])("does NOT retry deterministic HTTP %i", async (status) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status }));
    vi.stubGlobal("fetch", fetchMock);
    const err = await fetchText("https://api.example.com/x", { retries: 3, retryBaseMs: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(status);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up after the configured retries on persistent 5xx", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response("boom", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchText("https://api.example.com/x", { retries: 2, retryBaseMs: 1 })).rejects.toThrow(/HTTP 502/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("caps Retry-After at 15s and redacts query strings (API keys) from errors", async () => {
    expect(parseRetryAfter("120")).toBe(15_000);
    expect(parseRetryAfter("2")).toBe(2_000);
    expect(parseRetryAfter(null)).toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("denied", { status: 401 })));
    const err = (await fetchText("https://api.example.com/x?key=SECRET123", { retries: 0 }).catch((e) => e)) as Error;
    expect(err.message).not.toContain("SECRET123");
  });
});

describe("Split extract/synth models, extract mode, and per-run LLM budget", () => {
  function openRouterConfig(env: Record<string, string>): AppConfig {
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "test-key-not-real");
    vi.stubEnv("LLM_MODEL", "base/model");
    // Neutralize anything the developer's local .env might set
    for (const k of ["LLM_EXTRACT_MODEL", "LLM_SYNTH_MODEL", "LLM_EXTRACT_MODE", "MAX_LLM_CALLS_PER_RUN"]) vi.stubEnv(k, "");
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    return { ...loadConfig(), serperApiKey: undefined };
  }

  it("defaults both stage models to LLM_MODEL and MAX_LLM_CALLS_PER_RUN to 160", () => {
    const config = openRouterConfig({});
    expect(config.llmExtractModel).toBe("base/model");
    expect(config.llmSynthModel).toBe("base/model");
    expect(config.llmExtractMode).toBe("auto");
    expect(config.maxLlmCallsPerRun).toBe(160);
  });

  it("routes extraction and synthesis to their own models", async () => {
    const config = openRouterConfig({
      LLM_EXTRACT_MODEL: "cheap/extractor",
      LLM_SYNTH_MODEL: "smart/synth",
      MAX_LLM_CALLS_PER_RUN: "7",
    });
    expect(config.maxLlmCallsPerRun).toBe(7);
    const clients = createStageLlmClients(config);
    expect(clients.extract.model).toBe("cheap/extractor");
    expect(clients.synth.model).toBe("smart/synth");
    expect(clients.budget.max).toBe(7);

    const models: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        models.push(JSON.parse(String(init.body)).model);
        return jsonResponse({ choices: [{ message: { content: '{"ok":true}' } }] });
      }),
    );
    await clients.extract.completeJson("sys", "user");
    await clients.synth.completeJson("sys", "user");
    expect(models).toEqual(["cheap/extractor", "smart/synth"]);
    expect(clients.budget.used).toBe(2);
  });

  it("uses OLLAMA_MODEL whether the provider is named or only found", () => {
    for (const env of [{ OLLAMA_MODEL: "qwen3" }, { OLLAMA_MODEL: "qwen3", LLM_PROVIDER: "ollama" }]) {
      expect(loadConfig(env)).toMatchObject({ llmProvider: "ollama", llmExtractModel: "qwen3", llmCriticModel: "qwen3" });
    }
  });

  it("LLM_EXTRACT_MODE=heuristic keeps extraction at $0 while synthesis stays on the LLM", async () => {
    const config = openRouterConfig({ LLM_EXTRACT_MODE: "heuristic", LLM_SYNTH_MODEL: "smart/synth" });
    expect(config.llmExtractMode).toBe("heuristic");
    const clients = createStageLlmClients(config);
    expect(clients.extract.enabled).toBe(false);
    expect(clients.synth.enabled).toBe(true);

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems([
      {
        source: "reddit_arctic_shift",
        externalId: "h1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "Invoice reconciliation nightmare",
        body: "Manual work every week.",
        url: "https://reddit.com/h1",
      },
    ]);
    const res = await extractSignals(repo, clients.extract);
    expect(res.mode).toBe("heuristic");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("enforces MAX_LLM_CALLS_PER_RUN as a hard cap", async () => {
    const config = openRouterConfig({});
    const fetchMock = vi.fn(async () => jsonResponse({ choices: [{ message: { content: '{"atoms":[]}' } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createLlmClient(config, { maxCalls: 2 });
    await client.completeJson("s", "u");
    await client.completeJson("s", "u");
    await expect(client.completeJson("s", "u")).rejects.toBeInstanceOf(LlmBudgetExceededError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caps a whole pipeline run and falls back to heuristic atoms when the budget runs out", async () => {
    const config = openRouterConfig({ MAX_LLM_CALLS_PER_RUN: "3" });
    const fetchMock = vi.fn(async () => jsonResponse({ choices: [{ message: { content: '{"atoms":[]}' } }] }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems(
      Array.from({ length: 60 }, (_, i) => ({
        source: "reddit_arctic_shift",
        externalId: `b${i}`,
        pillar: "1_direct_pain" as const,
        defaultVectors: ["pain_friction" as const],
        title: `Distinct topic number ${i} widget${i} gadget${i}`,
        body: `Body text ${i}.`,
        url: `https://reddit.com/b${i}`,
      })),
    );
    const report = await runFullPipeline(config, repo, {
      skipCollect: true,
      maxBriefs: 2,
      llmClients: createStageLlmClients(config, createLlmBudget(config.maxLlmCallsPerRun)),
    });
    expect(report.llm.callsUsed).toBeLessThanOrEqual(3);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(3);
    expect(report.extractedCount).toBe(60);
    expect(report.extractionFallbackItems).toBeGreaterThan(0);
    expect(report.warnings.join(" ")).toMatch(/budget/i);
  });

  it("retries once without response_format when the model rejects JSON mode with HTTP 400", async () => {
    const config = openRouterConfig({});
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      if (body.response_format) {
        return jsonResponse({ error: { message: "response_format json_object is not supported by this model" } }, 400);
      }
      return jsonResponse({ choices: [{ message: { content: 'Sure! ```json\n{"title":"X"}\n```' } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const client = createLlmClient(config);
    const out = await client.completeJson<{ title: string }>("sys", "user");
    expect(out.title).toBe("X");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodies[0].response_format).toBeDefined();
    expect(bodies[1].response_format).toBeUndefined();
    // It is remembered, so the next call does not pay for the same refusal
    await client.completeJson("sys", "user");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("charges every attempt, and one that timed out like the dearest reply so far", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const reply = (cost: number) => jsonResponse({ choices: [{ message: { content: "{}" } }], usage: { cost } });
    const timeout = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply(0.04))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(reply(0.02))
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(reply(0.01))
      .mockRejectedValue(timeout());
    vi.stubGlobal("fetch", fetchMock);
    const stored: Array<[number, number]> = [];
    const budget = createLlmBudget(20);
    budget.onSpend = async () => void stored.push([budget.used, Math.round(budget.costUsd * 100)]);
    const client = createLlmClient(openRouterConfig({}), { budget });
    const ask = async () => {
      const answer = client.completeJson("sys", "user").catch((e: Error) => e.name);
      await vi.runAllTimersAsync();
      return answer;
    };
    try {
      expect([await ask(), await ask(), await ask()]).toEqual([{}, {}, {}]);
      expect(stored).toEqual([[1, 4], [2, 4], [3, 6], [4, 10], [5, 11]]);
      // A second timeout is not worth a third attempt
      expect(await ask()).toBe("TimeoutError");
      expect(stored.slice(5)).toEqual([[6, 15], [7, 19]]);
      expect(fetchMock).toHaveBeenCalledTimes(7);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not retry other 400s and surfaces extraction failures as warnings + heuristic fallback", async () => {
    const config = openRouterConfig({});
    const fetchMock = vi.fn(async () => jsonResponse({ error: { message: "invalid model id" } }, 400));
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems([
      {
        source: "reddit_arctic_shift",
        externalId: "w1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "Invoice reconciliation nightmare",
        body: "Manual work every week.",
        url: "https://reddit.com/w1",
      },
    ]);
    const res = await extractSignals(repo, createLlmClient(config));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.extracted).toBe(1);
    expect(res.fallbackBatches).toBe(1);
    expect(res.fallbackItems).toBe(1);
    expect(res.mode).toBe("heuristic");
    expect(res.warnings[0]).toMatch(/HTTP 400/);
    expect(warn).toHaveBeenCalled();
  });

  it("takes a request that customers voted for as theirs, whoever wrote it down", async () => {
    const repo = memoryRepo();
    await repo.insertRawItems(reviews(1, { source: "idea_boards", metadata: { anchor: "platform:jira", votes: 60, thread: "idea:X-1" } }));
    stubLlm({ extract: (user) => ({ atoms: (JSON.parse(user) as { items: Array<{ rawItemId: number; body: string }> }).items.map((i) => ({ rawItemId: i.rawItemId, isActionable: true, speakerRole: "vendor", quoteEvidence: i.body })) }) });
    await extractSignals(repo, createStageLlmClients(llmConfig()).extract);
    const [atom] = await repo.listSignalAtoms({ limit: 5 });
    expect(atom.evidence).toMatchObject({ speaker: "observer", kind: "request", votes: 60, verified: true });
  });

  it("reads an item again that the model left out, but never a sales pitch", async () => {
    const repo = memoryRepo();
    const [review] = reviews(1);
    const pitch = { ...review, source: "idea_boards", externalId: "pitch", body: "Our app already exports weekend hours. Try it and tell us what you think." };
    await repo.insertRawItems([review, pitch]);
    stubLlm({
      extract: (user) => ({
        atoms: (JSON.parse(user) as { items: Array<{ rawItemId: number; where: string }> }).items
          .filter((item) => item.where === "idea_boards")
          .map((item) => ({ rawItemId: item.rawItemId, isActionable: true, speakerRole: "vendor" })),
      }),
    });
    const { extract } = createStageLlmClients(llmConfig());
    await extractSignals(repo, extract);
    expect(await repo.getUnprocessedRawItems()).toEqual([]);

    await requeueUnreviewedItems(repo, extract);
    expect((await repo.getUnprocessedRawItems()).map((r) => r.source)).toEqual([review.source]);
  });

  it("re-queues heuristic atoms for LLM re-extraction", async () => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems([
      {
        source: "reddit_arctic_shift",
        externalId: "r1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "Invoice reconciliation nightmare",
        body: "Manual work every week.",
        url: "https://reddit.com/r1",
      },
    ]);
    const none = createLlmClient({ ...loadConfig(), llmProvider: "none" });
    await extractSignals(repo, none);
    expect((await repo.getUnprocessedRawItems()).length).toBe(0);
    expect(await repo.requeueHeuristicAtomsForReextract()).toBe(1);
    expect((await repo.getUnprocessedRawItems()).length).toBe(1);

    const config = openRouterConfig({});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  atoms: [{ rawItemId: 1, signalVector: "pain_friction", summary: "LLM summary", keywords: ["invoice"] }],
                }),
              },
            },
          ],
        }),
      ),
    );
    const res = await extractSignals(repo, createLlmClient(config));
    expect(res.mode).toBe("llm");
    const atoms = await repo.listSignalAtoms({ limit: 10 });
    expect(atoms).toHaveLength(1);
    expect(atoms[0].extractionMode).toBe("llm");
    expect(atoms[0].summary).toBe("LLM summary");
  });
});
