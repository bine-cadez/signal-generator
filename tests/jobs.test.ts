import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig, type AppConfig } from "../src/config.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import { createApp, type JobState } from "../src/server/app.js";

interface JobsResponse {
  runningJob: string | null;
  currentJob: JobState | null;
  lastJob: JobState | null;
}

function makeApp(overrides: Partial<AppConfig> = {}) {
  const db = openDatabase(":memory:");
  const repo = new SignalRepository(createSqliteDriver(db));
  const config: AppConfig = {
    ...loadConfig(),
    llmProvider: "none",
    serperApiKey: undefined,
    dashboardPassword: undefined,
    ...overrides,
  };
  return { ...createApp(config, repo), repo };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function waitForJob(app: ReturnType<typeof makeApp>["app"], jobId: string, timeoutMs = 5_000): Promise<JobState> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const data = (await (await app.request("/api/jobs/current")).json()) as JobsResponse;
    if (!data.currentJob && data.lastJob?.id === jobId) return data.lastJob;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Job ${jobId} did not finish in ${timeoutMs}ms`);
}

const postJson = (app: ReturnType<typeof makeApp>["app"], path: string, body: unknown = {}) =>
  app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("Async background jobs", () => {
  it("returns 202 Accepted for analyze, tracks it in /api/jobs/current, and rejects concurrent jobs with 409", async () => {
    // Gate the (stubbed) LLM extraction call so the job is observably "running"
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await gate;
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"atoms":[]}' } }] }), { status: 200 });
      }),
    );
    const { app, repo } = makeApp({
      llmProvider: "openrouter",
      openrouterApiKey: "test-key-not-real",
      llmModel: "stub/model",
      llmExtractModel: "stub/extract",
      llmSynthModel: "stub/synth",
      llmExtractMode: "auto",
      maxLlmCallsPerRun: 10,
    });
    await repo.insertRawItems([
      {
        source: "reddit_arctic_shift",
        externalId: "j1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "QuickBooks invoice reconciliation is a nightmare",
        body: "Manual invoice reconciliation in Excel every week.",
        url: "https://reddit.com/r/accounting/j1",
      },
    ]);

    const res = await postJson(app, "/api/run/analyze");
    expect(res.status).toBe(202);
    const accepted = (await res.json()) as { ok: boolean; accepted: boolean; job: JobState };
    expect(accepted.ok).toBe(true);
    expect(accepted.accepted).toBe(true);
    expect(accepted.job.kind).toBe("analyze");
    expect(accepted.job.status).toBe("running");

    // While running, the job is visible and a second job is refused
    await new Promise((r) => setTimeout(r, 20));
    const current = (await (await app.request("/api/jobs/current")).json()) as JobsResponse;
    expect(current.currentJob?.id).toBe(accepted.job.id);
    expect(current.currentJob?.phase).toBe("extracting");
    expect(current.runningJob).toBe("analyze");
    const conflict = await postJson(app, "/api/run/pipeline");
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { job: JobState }).job.id).toBe(accepted.job.id);
    release();

    const finished = await waitForJob(app, accepted.job.id);
    expect(finished.status).toBe("completed");
    expect(finished.phase).toBe("done");
    expect(finished.finishedAt).toBeTruthy();
    expect(finished.summary).toMatch(/^1 signals kept/);

    const overview = (await (await app.request("/api/overview")).json()) as { currentJob: unknown; lastJob: JobState };
    expect(overview.currentJob).toBeNull();
    expect(overview.lastJob.id).toBe(accepted.job.id);
    expect((await repo.getOverviewStats()).totals.signalAtoms).toBe(1);
  });

  it("runs the full pipeline asynchronously through every phase", async () => {
    const { app } = makeApp();
    // No matching collector ids → no network access in tests
    const res = await postJson(app, "/api/run/pipeline", { collectorIds: ["__none__"] });
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: JobState };
    expect(job.kind).toBe("pipeline");

    const phases = new Set<string>();
    const deadline = Date.now() + 5_000;
    let finished: JobState | null = null;
    while (!finished && Date.now() < deadline) {
      const data = (await (await app.request("/api/jobs/current")).json()) as JobsResponse;
      if (data.currentJob) phases.add(data.currentJob.phase);
      else if (data.lastJob?.id === job.id) finished = data.lastJob;
      await new Promise((r) => setTimeout(r, 1));
    }
    expect(finished?.status).toBe("completed");
    expect(finished?.phase).toBe("done");
    expect(finished?.report).toMatchObject({ opportunitiesCount: 0 });
  });

  it("supports blocking ?sync=true and body { sync: true } for scripts", async () => {
    const { app } = makeApp();
    const res = await postJson(app, "/api/run/analyze?sync=true");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; job: JobState; clustersCount: number };
    expect(body.ok).toBe(true);
    expect(body.job.status).toBe("completed");
    expect(body.clustersCount).toBe(0);

    const res2 = await postJson(app, "/api/run/collect", { sync: true, collectorIds: ["__none__"] });
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as { fetched: number; inserted: number; job: JobState };
    expect(body2.fetched).toBe(0);
    expect(body2.job.kind).toBe("collect");
  });

  it("marks failed jobs with status=failed and an error message", async () => {
    const { app, repo } = makeApp();
    // Force a failure inside the job by breaking the repository method extraction relies on
    repo.getUnprocessedRawItems = async () => {
      throw new Error("database is locked");
    };
    const res = await postJson(app, "/api/run/analyze");
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: JobState };
    const finished = await waitForJob(app, job.id);
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("database is locked");
    expect(finished.phase).toBe("extracting");
  });

  it("rejects invalid run bodies", async () => {
    const { app } = makeApp();
    const res = await postJson(app, "/api/run/collect", { maxItemsPerCollector: "lots" });
    expect(res.status).toBe(400);
  });
});
