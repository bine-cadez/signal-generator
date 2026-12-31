import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudflareEnv, SignalWorkflowPayload, WorkflowInstanceStatusLike } from "../src/cf-env.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/client.js";
import { createD1Driver, openD1, type D1DatabaseLike, type D1PreparedStatementLike } from "../src/db/d1.js";
import { SignalRepository } from "../src/db/repository.js";
import { EVIDENCE_TABLES } from "../src/db/schema.js";
import {
  createCloudflareJobBackend,
  executeSignalWorkflowSteps,
  type WorkflowStepRunner,
} from "../src/pipeline/workflow-runner.js";
import { createApp, type JobState } from "../src/server/app.js";
import { jsonResponse, llmConfig, marketProduct, plainReviews, reviews, stubLlm } from "./fixtures.js";

/**
 * Emulates Cloudflare D1's async prepare/bind/all/first/run/batch API over an in-memory SQLite DB
 * so we exercise the exact `createD1Driver` adapter code path in Vitest.
 */
function createFakeD1(sqlite = openDatabase(":memory:")): { d1: D1DatabaseLike; batchSizes: number[] } {
  const batchSizes: number[] = [];

  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async all<T = Record<string, unknown>>() {
      const results = sqlite.prepare(sql).all(...(params as Array<string | number | null>)) as T[];
      return { results };
    },
    async first<T = Record<string, unknown>>() {
      const row = sqlite.prepare(sql).get(...(params as Array<string | number | null>)) as T | undefined;
      return row ?? null;
    },
    async run() {
      const res = sqlite.prepare(sql).run(...(params as Array<string | number | null>));
      return { meta: { changes: Number(res.changes ?? 0) } };
    },
  });

  const d1: D1DatabaseLike = {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch(statements) {
      batchSizes.push(statements.length);
      const out: Array<{ meta?: { changes?: number } }> = [];
      sqlite.exec("BEGIN");
      try {
        for (const s of statements) {
          out.push(await s.run());
        }
        sqlite.exec("COMMIT");
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
      return out;
    },
  };

  return { d1, batchSizes };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Cloudflare D1 adapter + durable Workflows", () => {
  it("chunks D1 batches at 50 statements and supports full repository round-trips", async () => {
    const { d1, batchSizes } = createFakeD1();
    const repo = new SignalRepository(createD1Driver(d1));

    const items = Array.from({ length: 120 }, (_, i) => ({
      source: "reddit_arctic_shift",
      externalId: `d1-${i}`,
      pillar: "1_direct_pain" as const,
      defaultVectors: ["pain_friction" as const],
      title: `QuickBooks reconciliation issue #${i}`,
      body: `Manual invoice reconciliation takes hours every week (#${i}).`,
      url: `https://reddit.com/r/accounting/${i}`,
    }));

    const inserted = await repo.insertRawItems(items);
    expect(inserted).toBe(120);
    // 120 statements split into 50 + 50 + 20 batches for D1 safety
    expect(batchSizes).toEqual([50, 50, 20]);

    const stats = await repo.getOverviewStats();
    expect(stats.totals.rawItems).toBe(120);
    expect(stats.totals.unprocessedRaw).toBe(120);
  });

  it("adds the evidence tables to an existing D1 database by itself, once, and again after a failure", async () => {
    const migration = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
    // Vite cannot resolve node:sqlite in an import
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const sqlite = new DatabaseSync(":memory:");
    for (const name of ["0001_init.sql", "0002_quality_engine.sql"]) sqlite.exec(migration(name));
    const { d1, batchSizes } = createFakeD1(sqlite);
    const batch = d1.batch.bind(d1);
    d1.batch = vi.fn(batch).mockRejectedValueOnce(new Error("D1 is busy")) as typeof d1.batch;

    await expect(openD1(d1)).rejects.toThrow("D1 is busy");
    const repo = new SignalRepository(await openD1(d1));
    await openD1(d1);
    expect(batchSizes).toEqual([EVIDENCE_TABLES.length]);
    await repo.saveMarketProducts([marketProduct()]);
    expect(await repo.listPaidProducts({})).toHaveLength(1);

    // The migration file for wrangler creates the same tables
    const sql = (text: string) => text.replace(/^--.*$/gm, "").replace(/\s+/g, " ").trim();
    expect(sql(migration("0003_evidence.sql")).split("; ").map((x) => x.replace(/;$/, ""))).toEqual(EVIDENCE_TABLES.map(sql));
  });

  it("adds a column that a table got later, and copes with another request that adds it at the same time", async () => {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const sqlite = new DatabaseSync(":memory:");
    const evidence = readFileSync(new URL("../migrations/0003_evidence.sql", import.meta.url), "utf8");
    for (const name of ["0001_init.sql", "0002_quality_engine.sql"]) sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
    sqlite.exec(evidence.replace(/^ *price_100_users REAL,\n/m, ""));
    sqlite.exec("INSERT INTO market_products (anchor, observed_on, marketplace, name, url, pricing, review_count, unhappy_count) VALUES ('old', '2026-12-31', 'atlassian', 'Old', 'https://x', 'paid', 9, 1)");

    const { d1 } = createFakeD1(sqlite);
    const prepare = d1.prepare.bind(d1);
    d1.prepare = (query) => {
      if (query.startsWith("ALTER TABLE")) sqlite.exec(query); // the other request is faster
      return prepare(query);
    };
    const repo = new SignalRepository(await openD1(d1));
    await repo.saveMarketProducts([marketProduct({ price100Users: 1800 })]);
    const prices = (await repo.listPaidProducts({})).map((p) => [p.name, p.price100Users]);
    expect(Object.fromEntries(prices)).toEqual({ Old: null, "Timesheets for Jira": 1800 });
  });

  it("shows the schedule that Cloudflare really uses", () => {
    const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    const trigger = wrangler.match(/"crons": \["([^"]+)"\]/)?.[1];
    expect(trigger).toBe("0 8 * * MON,WED,FRI");
    expect(wrangler.match(/"CRON_SCHEDULE": "([^"]+)"/)?.[1]).toBe(trigger);
  });

  it("runs durable multi-step Workflow analyze pipeline end-to-end and persists job state in D1", async () => {
    const { d1 } = createFakeD1();
    const repo = new SignalRepository(createD1Driver(d1));

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}))); // the marketplace search finds nothing
    await repo.insertRawItems(plainReviews());
    await repo.saveMarketProducts([marketProduct()]);

    const stepsRun: string[] = [];
    const stepRunner: WorkflowStepRunner = {
      async do<T>(name: string, fn: () => Promise<T>): Promise<T> {
        stepsRun.push(name);
        const value = await fn();
        // Verify every durable step output is JSON-serializable (Cloudflare Workflows requirement)
        return JSON.parse(JSON.stringify(value)) as T;
      },
    };

    const config = loadConfig({ LLM_PROVIDER: "none" });
    const out = await executeSignalWorkflowSteps(
      config,
      repo,
      { jobId: "job-wf-1", kind: "analyze", params: {} },
      stepRunner,
      "cf-inst-1",
    );

    expect(stepsRun).toContain("init-job");
    expect(stepsRun).toContain("extract-chunk-1");
    expect(stepsRun).toContain("triangulate");
    expect(stepsRun).toContain("synthesize-chunk-1");
    expect(stepsRun).toContain("finalize");

    expect(out).toMatchObject({ extractedCount: 4, clustersCount: 1, opportunitiesCount: 1 });

    const snap = await repo.getJobSnapshot();
    expect(snap.currentJob).toBeNull();
    expect(snap.lastJob?.id).toBe("job-wf-1");
    expect(snap.lastJob?.status).toBe("completed");
    expect(snap.lastJob?.phase).toBe("done");
    expect(snap.lastJob?.workflowId).toBe("cf-inst-1");
  });

  it("counts what a failed attempt of a step has spent", async () => {
    const { d1 } = createFakeD1();
    const repo = new SignalRepository(createD1Driver(d1));
    await repo.saveMarketProducts([marketProduct()]);
    await repo.insertRawItems(reviews(6));
    const llm = stubLlm();
    vi.spyOn(repo, "saveOpportunities").mockRejectedValueOnce(new Error("D1 is not reachable"));
    const repeatOnce: WorkflowStepRunner = { do: (_name, attempt) => attempt().catch(attempt) };

    const out = await executeSignalWorkflowSteps(llmConfig(), repo, { jobId: "job-wf-2", kind: "analyze", params: {} }, repeatOnce);
    expect(out.opportunitiesCount).toBe(1);
    expect(llm.count("write")).toBe(2);
    expect(out.llmCallsUsed).toBe(llm.calls.length);
    expect(out.llmCostUsd).toBeCloseTo(llm.calls.length * 0.01);
  });

  it("holds the cost limit when a step goes on in a new process", async () => {
    const { d1 } = createFakeD1();
    const repo = new SignalRepository(createD1Driver(d1));
    await repo.saveMarketProducts([marketProduct()]);
    await repo.insertRawItems(reviews(6));
    const llm = stubLlm();
    vi.spyOn(repo, "saveOpportunities").mockRejectedValue(new Error("D1 is not reachable"));

    // Like Cloudflare: what a finished step returned is kept, and everything else starts from the beginning
    const finished = new Map<string, string>();
    const steps: WorkflowStepRunner = {
      async do<T>(name: string, callback: () => Promise<T>): Promise<T> {
        if (!finished.has(name)) finished.set(name, JSON.stringify((await callback()) ?? null));
        return JSON.parse(finished.get(name)!) as T;
      },
    };
    // Reading, grouping, screening, writing and attacking cost 0.05
    const config = llmConfig({ MAX_LLM_COST_PER_RUN_USD: "0.08" });
    const attempt = () => executeSignalWorkflowSteps(config, repo, { jobId: "job-wf-3", kind: "analyze", params: {} }, steps);
    for (let i = 0; i < 3; i++) await expect(attempt()).rejects.toThrow("D1 is not reachable");
    expect(llm.calls.length).toBe(8);
    expect(await repo.getRunSpend("job-wf-3")).toEqual({ calls: 8, costUsd: expect.closeTo(0.08) });
    expect(await repo.getRunSpend("another run")).toEqual({ calls: 0, costUsd: 0 });
  });

  it("sends the digest once, also when the result has to be stored again", async () => {
    const { d1 } = createFakeD1();
    const repo = new SignalRepository(createD1Driver(d1));
    await repo.saveMarketProducts([marketProduct()]);
    await repo.insertRawItems(reviews(6));
    const sent: string[] = [];
    let status = 200;
    stubLlm({}, (url) => {
      if (!url.includes("hooks.slack.com")) return undefined;
      sent.push(url);
      return jsonResponse({}, status);
    });
    const update = repo.updateJob.bind(repo);
    let failures = 1;
    vi.spyOn(repo, "updateJob").mockImplementation((id, patch) => (patch.report && failures-- > 0 ? Promise.reject(new Error("D1 is busy")) : update(id, patch)));
    const repeatOnce: WorkflowStepRunner = { do: (_name, attempt) => attempt().catch(attempt) };
    const run = (jobId: string) =>
      executeSignalWorkflowSteps(llmConfig({ SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/secret" }), repo, { jobId, kind: "analyze", params: { notifyWebhooks: true } }, repeatOnce);

    expect((await run("job-wf-4")).warnings).toEqual([]);
    expect(sent).toHaveLength(1);

    // A failure is reported, without the address, and nothing is sent twice
    status = 500;
    expect((await run("job-wf-5")).warnings).toEqual(["Digest webhook failed: Slack (HTTP 500)"]);
    expect(sent).toHaveLength(2);
    expect((await repo.getJob("job-wf-5"))?.report).toMatchObject({ warnings: ["Digest webhook failed: Slack (HTTP 500)"] });
  });

  it("launches Cloudflare Workflows via POST /api/run/pipeline, guards 409 conflicts, reconciles errors, and streams downloadable Markdown", async () => {
    const { d1 } = createFakeD1();
    const repo = new SignalRepository(createD1Driver(d1));

    const instances = new Map<string, { params: SignalWorkflowPayload; status: WorkflowInstanceStatusLike }>();
    const env: CloudflareEnv = {
      DB: d1,
      SIGNAL_PIPELINE: {
        async create(opts) {
          const id = opts?.id || "wf-generated";
          instances.set(id, {
            params: opts!.params!,
            status: { status: "running" },
          });
          return {
            id,
            async status() {
              return instances.get(id)!.status;
            },
          };
        },
        async get(id) {
          const entry = instances.get(id);
          if (!entry) throw new Error("Not found");
          return {
            id,
            async status() {
              return entry.status;
            },
          };
        },
      },
    };

    const config = loadConfig({ LLM_PROVIDER: "none" });
    const jobBackend = createCloudflareJobBackend(env, repo);
    const { app } = createApp(config, repo, { jobBackend, runtime: "cloudflare-workers" });

    // 1. Trigger workflow → 202 Accepted
    const res = await app.request("/api/run/pipeline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: JobState };
    expect(job.status).toBe("running");
    expect(instances.has(job.id)).toBe(true);

    // 2. Concurrent trigger → 409 Conflict
    const conflict = await app.request("/api/run/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(conflict.status).toBe(409);

    // 3. Simulate Workflow failing externally → GET /api/jobs/current auto-reconciles D1
    instances.get(job.id)!.status = { status: "errored", error: { message: "Upstream worker killed" } };
    const polled = (await (await app.request("/api/jobs/current")).json()) as {
      currentJob: JobState | null;
      lastJob: JobState | null;
    };
    expect(polled.currentJob).toBeNull();
    expect(polled.lastJob?.id).toBe(job.id);
    expect(polled.lastJob?.status).toBe("failed");
    expect(polled.lastJob?.error).toContain("Upstream worker killed");

    // 4. Downloadable Markdown works without Node fs
    const mdRes = await app.request("/api/export/markdown?download=true");
    expect(mdRes.status).toBe(200);
    expect(mdRes.headers.get("content-type")).toContain("text/markdown");
    expect(mdRes.headers.get("content-disposition")).toContain("attachment;");
    expect(await mdRes.text()).toContain("Signal Radar — Opportunity Dossiers");

    // 5. Health endpoint reports cloudflare-workers runtime
    const health = (await (await app.request("/api/health")).json()) as { runtime: string; cron: { enabled: boolean } };
    expect(health.runtime).toBe("cloudflare-workers");
    expect(health.cron.enabled).toBe(true);
  });
});
