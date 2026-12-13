import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudflareEnv, SignalWorkflowPayload, WorkflowInstanceStatusLike } from "../src/cf-env.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/client.js";
import { createD1Driver, type D1DatabaseLike, type D1PreparedStatementLike } from "../src/db/d1.js";
import { SignalRepository } from "../src/db/repository.js";
import {
  createCloudflareJobBackend,
  executeSignalWorkflowSteps,
  type WorkflowStepRunner,
} from "../src/pipeline/workflow-runner.js";
import { createApp, type JobState } from "../src/server/app.js";

/**
 * Emulates Cloudflare D1's async prepare/bind/all/first/run/batch API over an in-memory SQLite DB
 * so we exercise the exact `createD1Driver` adapter code path in Vitest.
 */
function createFakeD1(): { d1: D1DatabaseLike; batchSizes: number[] } {
  const sqlite = openDatabase(":memory:");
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

  it("runs durable multi-step Workflow analyze pipeline end-to-end and persists job state in D1", async () => {
    const { d1 } = createFakeD1();
    const repo = new SignalRepository(createD1Driver(d1));

    await repo.insertRawItems([
      {
        source: "reddit_arctic_shift",
        externalId: "wf-1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "QuickBooks invoice reconciliation broke after price hike",
        body: "Paying more for QuickBooks while doing manual invoice reconciliation in Excel.",
        url: "https://reddit.com/wf-1",
        industryHint: "Fintech, Tax & Accounting",
      },
      {
        source: "ats_job_boards",
        externalId: "wf-2",
        pillar: "5_hiring_freelance",
        defaultVectors: ["willingness_to_pay"],
        title: "[Hiring | Ramp | $150k] QuickBooks Invoice Reconciliation Specialist",
        body: "Automate SMB QuickBooks invoice reconciliation workflows.",
        url: "https://jobs.example.com/wf-2",
        industryHint: "Fintech, Tax & Accounting",
      },
      {
        source: "federal_register",
        externalId: "wf-3",
        pillar: "6_regulatory_legal",
        defaultVectors: ["timing_trigger"],
        title: "[Rule | Treasury] Mandatory E-Invoicing Reconciliation Audit Trail",
        body: "New federal rule requires automated digital invoice reconciliation audit trails.",
        url: "https://federalregister.gov/wf-3",
        industryHint: "Fintech, Tax & Accounting",
      },
    ]);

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

    expect(out.extractedCount).toBe(3);
    expect(out.clustersCount).toBeGreaterThanOrEqual(1);
    expect(out.opportunitiesCount).toBeGreaterThanOrEqual(1);

    const snap = await repo.getJobSnapshot();
    expect(snap.currentJob).toBeNull();
    expect(snap.lastJob?.id).toBe("job-wf-1");
    expect(snap.lastJob?.status).toBe("completed");
    expect(snap.lastJob?.phase).toBe("done");
    expect(snap.lastJob?.workflowId).toBe("cf-inst-1");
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
