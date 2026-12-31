import { Hono, type Context } from "hono";
import { z } from "zod";
import { getCollectorCatalog, runCollectors } from "../collectors/index.js";
import type { AppConfig } from "../config.js";
import type { SignalRepository, StoredJobRecord } from "../db/repository.js";
import { createStageLlmClients } from "../llm/provider.js";
import { PREFLIGHT_SETTING, type LlmPreflight } from "../llm/preflight.js";
import { assessRunHealth, jobOutcome, summarizeRun, type RunHealth } from "../pipeline/health.js";
import {
  formatOpportunitiesMarkdown,
  runFullPipeline,
  type FullPipelineReport,
  type PipelinePhase,
} from "../pipeline/runner.js";
import {
  PILLAR_META,
  type CollectorRunResult,
  type OpportunityDossier,
  type PillarId,
  type TriangulatedCluster,
} from "../types.js";
import { renderDashboardHtml } from "../web/dashboard.js";
import { handleMcpRequest } from "./mcp.js";
import { dashboardAuth, isAuthorizedHeader } from "./security.js";
import { WatchTargetSchema, createWatchTarget } from "./watch-targets.js";

export type JobKind = "collect" | "analyze" | "pipeline" | "cron_pipeline";
export type JobPhase = "queued" | PipelinePhase;
export type JobStatus = "running" | "completed" | "failed";

export interface JobState {
  id: string;
  kind: JobKind;
  status: JobStatus;
  startedAt: string;
  finishedAt: string | null;
  phase: JobPhase;
  summary: string | null;
  error: string | null;
  /** Compact result (heavy prompt packs stripped) — safe to poll every 2s. */
  report: unknown;
  workflowId?: string | null;
}

export interface ServerState {
  /** Kind of the running job (kept for backwards compatibility), or null. */
  runningJob: string | null;
  currentJob: JobState | null;
  lastJob: JobState | null;
  lastReport: FullPipelineReport | null;
  lastError: string | null;
}

export interface JobParams {
  collectorIds?: string[];
  pillars?: PillarId[];
  maxItemsPerCollector?: number;
  notifyWebhooks?: boolean;
}

interface JobOutcome {
  summary: string;
  /** Full payload returned to synchronous callers. */
  full: Record<string, unknown>;
  /** Compact payload stored on the job for polling. */
  compact: unknown;
  health: RunHealth;
}

export type LaunchResult =
  | { accepted: true; job: JobState; done: Promise<{ job: JobState; full: Record<string, unknown> | null }> }
  | { accepted: false; conflict: JobState };

/**
 * Pluggable job execution backend:
 * - Default (Node / Vitest): runs jobs in-process in the background (also supports `sync: true`).
 * - Cloudflare Workers (`src/worker.ts`): spawns durable Cloudflare Workflows and reads state from D1.
 */
export interface JobBackend {
  launch(kind: JobKind, params: JobParams, sync?: boolean): Promise<LaunchResult>;
  getSnapshot(): Promise<{ currentJob: JobState | null; lastJob: JobState | null }>;
}

export interface CreateAppOptions {
  /** Override the default in-process job runner (used by Cloudflare Workers + Workflows). */
  jobBackend?: JobBackend;
  /** Optional Node-only disk writer for Markdown exports. */
  writeExportFile?: (opportunities: OpportunityDossier[], clusters: TriangulatedCluster[]) => string;
  /** Runtime label exposed in authenticated /api/health (e.g. "cloudflare-workers" | "node"). */
  runtime?: string;
}

const OpportunityStatusSchema = z.object({
  status: z.enum(["active", "shortlisted", "dismissed", "quarantined"]),
  dismissReason: z.string().trim().max(160).nullable().optional(),
});

const CollectorToggleSchema = z.object({
  enabled: z.boolean(),
});

const IdeaLensSchema = z.object({
  builderMode: z.enum(["solo", "small_team", "any"]),
  preferredModels: z.array(z.string().trim().min(1).max(60)).min(1).max(12),
  targetPriceBand: z.string().trim().min(1).max(60),
  maxMvpWeeks: z.number().int().min(1).max(26),
  excludedDomains: z.array(z.string().trim().min(1).max(80)).max(15),
  customFocus: z.string().trim().max(400),
  /** Optional, so that older clients keep working. */
  founderProfile: z.string().trim().max(1000).optional(),
});

const RunBodySchema = z
  .object({
    collectorIds: z.array(z.string().max(80)).max(100).optional(),
    pillars: z.array(z.string().max(40)).max(20).optional(),
    maxItemsPerCollector: z.number().int().min(1).max(200).optional(),
    notifyWebhooks: z.boolean().optional(),
    sync: z.boolean().optional(),
  })
  .passthrough();

function publicJob(job: JobState | StoredJobRecord | null): JobState | null {
  return job ? { ...job } : null;
}

export function compactPipelineReport(report: FullPipelineReport): unknown {
  return {
    ...report,
    collectorResults: undefined,
    collectorsOk: report.collectorResults.filter((r) => r.status === "ok").length,
    collectorsFailed: report.collectorResults.filter((r) => r.status === "error").length,
    topOpportunities: report.topOpportunities.map((o) => ({
      id: o.id,
      title: o.title,
      convictionScore: o.convictionScore,
      businessType: o.businessType,
      synthesisMode: o.synthesisMode,
    })),
  };
}

function summarizeCollect(results: CollectorRunResult[]) {
  return {
    fetched: results.reduce((s, r) => s + r.fetched, 0),
    inserted: results.reduce((s, r) => s + r.inserted, 0),
    ok: results.filter((r) => r.status === "ok").length,
    failed: results.filter((r) => r.status === "error").length,
  };
}

export function createApp(config: AppConfig, repo: SignalRepository, options: CreateAppOptions = {}) {
  const app = new Hono();
  const state: ServerState = {
    runningJob: null,
    currentJob: null,
    lastJob: null,
    lastReport: null,
    lastError: null,
  };

  async function executeJobInProcess(
    kind: JobKind,
    params: JobParams,
    setPhase: (p: JobPhase) => void,
  ): Promise<JobOutcome> {
    if (kind === "collect") {
      setPhase("collecting");
      const results = await runCollectors(config, repo, {
        collectorIds: params.collectorIds,
        pillars: params.pillars,
        maxItemsPerCollector: params.maxItemsPerCollector,
      });
      const totals = summarizeCollect(results);
      const ran = results.filter((r) => r.status !== "skipped").map((r) => r.collectorId);
      const health = assessRunHealth({ collectors: results, silent: await repo.listSilentCollectors(ran) });
      return {
        summary: `Collected ${totals.fetched} items (+${totals.inserted} new) from ${totals.ok} source(s)${totals.failed ? `, ${totals.failed} failed` : ""}`,
        full: { fetched: totals.fetched, inserted: totals.inserted, results, health },
        compact: { ...totals, collectors: results.length, health },
        health,
      };
    }

    const isAnalyze = kind === "analyze";
    const report = await runFullPipeline(config, repo, {
      skipCollect: isAnalyze,
      writeExportFile: isAnalyze ? undefined : options.writeExportFile,
      notifyWebhooks: kind === "cron_pipeline" ? params.notifyWebhooks ?? true : params.notifyWebhooks,
      collectOptions: isAnalyze ? undefined : { pillars: params.pillars, collectorIds: params.collectorIds },
      onPhase: setPhase,
    });
    state.lastReport = report;
    const outcome = {
      summary: summarizeRun({
        inserted: isAnalyze ? null : report.totalInserted,
        extracted: report.extractedCount,
        discarded: report.discardedCount,
        themes: report.clustersCount,
        written: report.briefsWritten,
        visible: report.opportunitiesCount,
        costUsd: report.llm.costUsd,
        health: report.health,
      }),
      compact: compactPipelineReport(report),
      health: report.health,
    };
    if (isAnalyze) {
      return {
        ...outcome,
        full: {
          extracted: {
            processed: report.extractedCount,
            extracted: report.extractedCount,
            mode: report.extractionMode,
          },
          clustersCount: report.clustersCount,
          opportunitiesCount: report.opportunitiesCount,
          warnings: report.warnings,
          health: report.health,
          llm: report.llm,
        },
      };
    }
    return { ...outcome, full: { report } };
  }

  /** Default in-process background job runner (used by Node server and Vitest). */
  function launchJobInProcess(kind: JobKind, params: JobParams = {}): LaunchResult {
    if (state.currentJob) return { accepted: false, conflict: { ...state.currentJob } };

    const job: JobState = {
      id: crypto.randomUUID(),
      kind,
      status: "running",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      phase: "queued",
      summary: null,
      error: null,
      report: null,
    };
    state.currentJob = job;
    state.runningJob = kind;
    state.lastError = null;

    const setPhase = (phase: JobPhase) => {
      job.phase = phase;
    };

    // Deferred via a microtask so callers receive the "accepted" response before heavy work begins.
    const done = Promise.resolve()
      .then(() => executeJobInProcess(kind, params, setPhase))
      .then(
        (outcome) => {
          Object.assign(job, jobOutcome(outcome.health));
          job.summary = outcome.summary;
          job.report = outcome.compact;
          state.lastError = job.error;
          return outcome.full;
        },
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          job.status = "failed";
          job.error = message;
          job.summary = `Failed during ${job.phase}: ${message.slice(0, 200)}`;
          state.lastError = message;
          console.error(`[job] ${kind} ${job.id} failed during ${job.phase}:`, message);
          return null;
        },
      )
      .then((full) => {
        job.finishedAt = new Date().toISOString();
        state.lastJob = job;
        state.currentJob = null;
        state.runningJob = null;
        return { job: { ...job }, full };
      });

    return { accepted: true, job: { ...job }, done };
  }

  const backend: JobBackend = options.jobBackend ?? {
    async launch(kind, params) {
      return launchJobInProcess(kind, params);
    },
    async getSnapshot() {
      return {
        currentJob: publicJob(state.currentJob),
        lastJob: publicJob(state.lastJob),
      };
    },
  };

  async function handleRun(c: Context, kind: Exclude<JobKind, "cron_pipeline">) {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = RunBodySchema.safeParse(raw ?? {});
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
    const body = parsed.data;
    const sync = c.req.query("sync") === "true" || body.sync === true;

    const launched = await backend.launch(
      kind,
      {
        collectorIds: body.collectorIds,
        pillars: body.pillars as PillarId[] | undefined,
        maxItemsPerCollector: body.maxItemsPerCollector,
        notifyWebhooks: body.notifyWebhooks,
      },
      sync,
    );
    if (!launched.accepted) {
      return c.json({ error: `Job already running: ${launched.conflict.kind}`, job: launched.conflict }, 409);
    }

    if (!sync) {
      return c.json({ ok: true, accepted: true, job: launched.job }, 202);
    }

    const { job, full } = await launched.done;
    if (job.status === "failed") {
      return c.json({ ok: false, error: job.error, job, ...(full ?? {}) }, 500);
    }
    return c.json({ ok: true, job, ...(full ?? {}) });
  }

  // ---------------------------------------------------------------------------
  // Auth (no-op unless DASHBOARD_PASSWORD is set)
  // ---------------------------------------------------------------------------
  app.use("*", dashboardAuth(config));

  app.get("/", (c) => c.html(renderDashboardHtml()));

  app.get("/api/health", async (c) => {
    const authorized = isAuthorizedHeader(c.req.header("authorization"), config);
    if (!authorized) {
      // Minimal, non-sensitive response for unauthenticated platform health checks
      return c.json({ ok: true });
    }
    const clients = createStageLlmClients(config);
    const snap = await backend.getSnapshot();
    return c.json({
      ok: true,
      runtime: options.runtime ?? "node",
      runningJob: snap.currentJob?.kind ?? null,
      currentJob: publicJob(snap.currentJob),
      lastJob: snap.lastJob ? { ...snap.lastJob, report: undefined } : null,
      llm: {
        provider: clients.synth.provider,
        model: config.llmModel,
        enabled: clients.synth.enabled,
        extractModel: clients.extract.model,
        extractMode: config.llmExtractMode,
        synthModel: clients.synth.model,
        maxCallsPerRun: config.maxLlmCallsPerRun,
      },
      cron: { enabled: options.runtime === "cloudflare-workers" ? true : config.enableCron, schedule: config.cronSchedule },
      authEnabled: Boolean(config.dashboardPassword),
      lastError: snap.lastJob?.status === "failed" ? snap.lastJob.error : state.lastError,
    });
  });

  app.get("/api/jobs/current", async (c) => {
    const snap = await backend.getSnapshot();
    return c.json({
      runningJob: snap.currentJob?.kind ?? null,
      currentJob: publicJob(snap.currentJob),
      lastJob: publicJob(snap.lastJob),
    });
  });

  async function getOverview() {
    const catalog = getCollectorCatalog(config, await repo.getCollectorOverrides());
    const inUse = catalog.filter((x) => x.configured && x.enabled).map((x) => x.id);
    const [stats, snap, preflight, silentSources] = await Promise.all([
      repo.getOverviewStats(),
      backend.getSnapshot(),
      repo.getSetting<LlmPreflight>(PREFLIGHT_SETTING),
      repo.listSilentCollectors(inUse),
    ]);
    const clients = createStageLlmClients(config);
    return {
      ...stats,
      pillars: PILLAR_META,
      collectors: {
        total: catalog.length,
        configured: inUse.length,
        freeNoKey: catalog.filter((x) => x.costTier === "free_no_key").length,
      },
      llm: {
        provider: clients.synth.provider,
        model: config.llmModel,
        enabled: clients.synth.enabled,
        extractModel: clients.extract.model,
        extractEnabled: clients.extract.enabled,
        synthModel: clients.synth.model,
        criticModel: clients.critic.model,
        embedModel: clients.embed.enabled ? `${clients.embed.provider}/${clients.embed.model}` : "tfidf-lexical",
        maxCallsPerRun: config.maxLlmCallsPerRun,
        maxCostPerRunUsd: config.maxLlmCostPerRunUsd,
        /** Result of the model check at the start of the last run. */
        preflight,
      },
      /** Sources that returned nothing in each of their last 3 runs. */
      silentSources,
      runningJob: snap.currentJob?.kind ?? null,
      currentJob: publicJob(snap.currentJob),
      lastJob: publicJob(snap.lastJob),
      lastRunAt: state.lastReport?.finishedAt ?? snap.lastJob?.finishedAt ?? null,
    };
  }

  app.get("/api/overview", async (c) => c.json(await getOverview()));

  async function getSources() {
    const [overrides, latestRuns, yieldStats] = await Promise.all([
      repo.getCollectorOverrides(),
      repo.getLatestCollectorRuns(),
      repo.getCollectorYieldStats(),
    ]);
    const catalog = getCollectorCatalog(config, overrides);
    const runs = new Map(latestRuns.map((r) => [r.collectorId, r]));
    const yields = new Map(yieldStats.map((y) => [y.source, y]));
    return {
      pillars: PILLAR_META,
      sources: catalog.map((s) => ({
        ...s,
        lastRun: runs.get(s.id) ?? null,
        yieldStat: yields.get(s.id) ?? null,
      })),
    };
  }

  app.get("/api/sources", async (c) => c.json(await getSources()));

  app.patch("/api/sources/:id", async (c) => {
    const collectorId = c.req.param("id");
    const known = getCollectorCatalog(config).some((s) => s.id === collectorId);
    if (!known) return c.json({ error: "Unknown collector id" }, 404);
    const body = await c.req.json().catch(() => null);
    const parsed = CollectorToggleSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
    await repo.setCollectorEnabled(collectorId, parsed.data.enabled);
    return c.json({ ok: true, id: collectorId, enabled: parsed.data.enabled });
  });

  app.get("/api/signals", async (c) => {
    const pillar = c.req.query("pillar") || undefined;
    const vector = c.req.query("vector") || undefined;
    const industry = c.req.query("industry") || undefined;
    const q = c.req.query("q") || undefined;
    const limit = Math.min(500, Math.max(1, Number(c.req.query("limit") || 150) || 150));
    const atoms = await repo.listSignalAtoms({ pillar, vector, industry, q, limit });
    return c.json({ count: atoms.length, atoms });
  });

  app.get("/api/clusters", async (c) => {
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 30) || 30));
    const includeAtoms = c.req.query("includeAtoms") !== "false";
    const clusters = await repo.listClusters(limit, includeAtoms);
    return c.json({ count: clusters.length, clusters });
  });

  app.get("/api/opportunities", async (c) => {
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 50) || 50));
    const rawStatus = c.req.query("status") || "visible";
    const status = (
      ["visible", "active", "shortlisted", "dismissed", "quarantined", "all"].includes(rawStatus)
        ? rawStatus
        : "visible"
    ) as "visible" | "active" | "shortlisted" | "dismissed" | "quarantined" | "all";
    const opportunities = await repo.listOpportunities({ limit, status });
    return c.json({ count: opportunities.length, opportunities });
  });

  app.patch("/api/opportunities/:id/status", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isFinite(id)) return c.json({ error: "Invalid opportunity id" }, 400);
    const body = await c.req.json().catch(() => null);
    const parsed = OpportunityStatusSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
    const updated = await repo.updateOpportunityStatus(id, parsed.data.status, parsed.data.dismissReason ?? null);
    if (!updated) return c.json({ error: "Opportunity not found" }, 404);
    return c.json({ ok: true, opportunity: updated });
  });

  app.get("/api/idea-lens", async (c) => {
    return c.json({ lens: await repo.getIdeaLens() });
  });

  app.put("/api/idea-lens", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = IdeaLensSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
    const saved = await repo.saveIdeaLens({ ...(await repo.getIdeaLens()), ...parsed.data });
    return c.json({ ok: true, lens: saved });
  });

  app.get("/api/export/markdown", async (c) => {
    const [opportunities, clusters] = await Promise.all([
      repo.listOpportunities(25),
      repo.listClusters(25, false),
    ]);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const markdown = formatOpportunitiesMarkdown(opportunities, clusters, dateStamp);

    if (c.req.query("download") === "true") {
      return new Response(markdown, {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="opportunities-${dateStamp}.md"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const filePath = options.writeExportFile ? options.writeExportFile(opportunities, clusters) : undefined;
    return c.json({ filePath, count: opportunities.length, markdown });
  });

  app.get("/api/watch-targets", async (c) => {
    return c.json({ targets: await repo.listWatchTargets() });
  });

  app.post("/api/watch-targets", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = WatchTargetSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400);
    }
    const created = await createWatchTarget(repo, parsed.data);
    if (!created.ok) return c.json({ error: created.error }, 400);
    return c.json({ target: created.target }, 201);
  });

  app.delete("/api/watch-targets/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isFinite(id)) return c.json({ error: "Invalid id" }, 400);
    const deleted = await repo.deleteWatchTarget(id);
    return c.json({ deleted });
  });

  // ---------------------------------------------------------------------------
  // Jobs: async by default (202 Accepted + poll /api/jobs/current); `sync: true` or ?sync=true blocks
  // ---------------------------------------------------------------------------
  app.post("/api/run/collect", (c) => handleRun(c, "collect"));
  app.post("/api/run/analyze", (c) => handleRun(c, "analyze"));
  app.post("/api/run/pipeline", (c) => handleRun(c, "pipeline"));

  // ---------------------------------------------------------------------------
  // MCP (Streamable HTTP) for AI agents; behind the same auth as everything else
  // ---------------------------------------------------------------------------
  app.all("/mcp", (c) => handleMcpRequest(c, { config, repo, getOverview, getSources }));

  return { app, state, launchJob: launchJobInProcess };
}
