import type { CloudflareEnv, SignalWorkflowPayload } from "../cf-env.js";
import { ALL_COLLECTORS, isCollectorEnabled, runCollectors } from "../collectors/index.js";
import type { AppConfig } from "../config.js";
import type { SignalRepository, StoredJobRecord } from "../db/repository.js";
import { createEmbeddingClient } from "../llm/embeddings.js";
import { applyPreflight } from "../llm/preflight.js";
import { createLlmBudget, createStageLlmClient, type LlmCallBudget } from "../llm/provider.js";
import type { JobBackend, JobKind, JobParams, JobState, LaunchResult } from "../server/app.js";
import { extractSignals, requeueUnreviewedItems } from "./extractor.js";
import { assessRunHealth, jobOutcome, summarizeRun, UNGRADED_REASON, type RunFacts, type RunHealth } from "./health.js";
import { checkModels, sendDigestWebhooks } from "./runner.js";
import { MAX_BRIEFS_PER_RUN, synthesizeOpportunitiesDetailed } from "./synthesizer.js";
import { GROUPING_CALLS, triangulateSignals } from "./triangulator.js";

/**
 * Minimal durable step runner matching Cloudflare's `WorkflowStep.do(name, callback)`.
 * Keeping this interface decoupled from `cloudflare:workers` lets us unit-test the full multi-step
 * Workflow orchestration directly in Vitest.
 */
export interface WorkflowStepRunner {
  do<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

const COLLECTORS_PER_STEP = 8;
const EXTRACT_ITEMS_PER_STEP = 40; // 4 LLM batches of 10
const MAX_EXTRACT_STEPS = 30; // Up to 1,200 items per run
const SYNTH_THEMES_PER_STEP = 4;
const STALE_JOB_MS = 60 * 60_000;

/**
 * The run's budget for one step. It goes on from what the run has spent already, and every request is stored:
 * a step can stop halfway and start again in another process, where nothing in memory is left.
 */
async function openBudget(config: AppConfig, repo: SignalRepository, jobId: string): Promise<LlmCallBudget> {
  const spent = await repo.getRunSpend(jobId);
  const budget = createLlmBudget(config.maxLlmCallsPerRun, config.maxLlmCostPerRunUsd);
  budget.used = spent.calls;
  budget.costUsd = spent.costUsd;
  budget.onSpend = () =>
    repo.saveRunSpend(jobId, { calls: budget.used, costUsd: budget.costUsd }).catch((error) => {
      // The reply is paid for, so it must not get lost over this
      console.warn(`[workflow] Could not store what the run has spent: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
    });
  return budget;
}

export interface WorkflowRunOutput {
  jobId: string;
  kind: JobKind;
  summary: string;
  totalFetched: number;
  totalInserted: number;
  extractedCount: number;
  discardedCount: number;
  clustersCount: number;
  opportunitiesCount: number;
  quarantinedCount: number;
  llmCallsUsed: number;
  llmCostUsd: number;
  health: RunHealth;
  warnings: string[];
}

/**
 * Durable multi-step Signal Radar pipeline designed for Cloudflare Workflows + D1 + Workers AI.
 *
 * Every stage runs in small, retriable `step.do(...)` chunks so:
 * - Each step stays well below Workers Paid CPU & subrequest ceilings
 * - Noise filtering, embeddings, extraction & synthesis checkpoint directly to D1
 * - `MAX_LLM_CALLS_PER_RUN` and `MAX_LLM_COST_PER_RUN_USD` hold across all steps
 * - Themes whose evidence has not changed keep their brief
 */
export async function executeSignalWorkflowSteps(
  config: AppConfig,
  repo: SignalRepository,
  payload: SignalWorkflowPayload,
  step: WorkflowStepRunner,
  workflowInstanceId?: string,
): Promise<WorkflowRunOutput> {
  const { jobId, kind, params } = payload;
  const startedMs = Date.now();
  const warnings: string[] = [];

  try {
    // 0. Ensure job row exists (HTTP launches create it up-front; Cron launches create it here)
    await step.do("init-job", async () => {
      const existing = await repo.getJob(jobId);
      if (!existing) {
        await repo.createJob({
          id: jobId,
          kind,
          status: "running",
          phase: "queued",
          startedAt: new Date().toISOString(),
          finishedAt: null,
          summary: null,
          error: null,
          report: null,
          workflowId: workflowInstanceId ?? jobId,
        });
      } else if (workflowInstanceId && !existing.workflowId) {
        await repo.updateJob(jobId, { workflowId: workflowInstanceId });
      }
      return true;
    });

    // -------------------------------------------------------------------------
    // Stage 1: Collect live signals in durable batches of 8 collectors per step
    // -------------------------------------------------------------------------
    let totalFetched = 0;
    let totalInserted = 0;
    const collectorRuns: NonNullable<RunFacts["collectors"]> = [];

    if (kind !== "analyze") {
      const collectorIds = await step.do("phase-collecting", async () => {
        await repo.updateJob(jobId, { phase: "collecting" });
        const overrides = await repo.getCollectorOverrides();
        let selected = ALL_COLLECTORS;
        if (params.collectorIds?.length) {
          const idSet = new Set(params.collectorIds);
          selected = selected.filter((c) => idSet.has(c.descriptor.id));
        } else {
          if (params.pillars?.length) {
            const pSet = new Set(params.pillars);
            selected = selected.filter((c) => pSet.has(c.descriptor.pillar));
          }
          selected = selected.filter((c) => isCollectorEnabled(c, overrides));
        }
        return selected.map((c) => c.descriptor.id);
      });

      for (let i = 0; i < collectorIds.length; i += COLLECTORS_PER_STEP) {
        const batchIdx = Math.floor(i / COLLECTORS_PER_STEP) + 1;
        const batchIds = collectorIds.slice(i, i + COLLECTORS_PER_STEP);
        const batchStats = await step.do(`collect-batch-${batchIdx}`, async () => {
          const results = await runCollectors(config, repo, {
            collectorIds: batchIds,
            maxItemsPerCollector: params.maxItemsPerCollector,
            concurrency: 4,
            includeDisabled: Boolean(params.collectorIds?.length),
          });
          return {
            fetched: results.reduce((s, r) => s + r.fetched, 0),
            inserted: results.reduce((s, r) => s + r.inserted, 0),
            runs: results.map(({ collectorId, status, message }) => ({ collectorId, status, message })),
          };
        });
        totalFetched += batchStats.fetched;
        totalInserted += batchStats.inserted;
        collectorRuns.push(...batchStats.runs);
      }

      if (kind === "collect") {
        const { ok, failed } = countRuns(collectorRuns);
        const summary = `Collected ${totalFetched} items (+${totalInserted} new) from ${ok} source(s)${failed ? `, ${failed} failed` : ""}`;
        const health = await step.do("finish-collect", async () => {
          const health = assessRunHealth({ collectors: collectorRuns, silent: await listSilent(repo, collectorRuns) });
          await repo.updateJob(jobId, {
            ...jobOutcome(health),
            finishedAt: new Date().toISOString(),
            summary,
            report: { fetched: totalFetched, inserted: totalInserted, ok, failed, collectors: collectorIds.length, health },
          });
          return health;
        });
        return {
          jobId,
          kind,
          summary,
          totalFetched,
          totalInserted,
          extractedCount: 0,
          discardedCount: 0,
          clustersCount: 0,
          opportunitiesCount: 0,
          quarantinedCount: 0,
          llmCallsUsed: 0,
          llmCostUsd: 0,
          health,
          warnings,
        };
      }
    }

    // -------------------------------------------------------------------------
    // Stage 2: Check the models, then read new items in steps of 40
    // -------------------------------------------------------------------------
    await step.do("phase-extracting", async () => {
      await repo.updateJob(jobId, { phase: "extracting" });
      return true;
    });
    const preflight = await step.do("llm-preflight", () => checkModels(config, repo));
    const runConfig = applyPreflight(config, preflight);
    const llmEnabled = createStageLlmClient(runConfig, "synth").enabled;

    await step.do("requeue-unreviewed", () => requeueUnreviewedItems(repo, createStageLlmClient(runConfig, "extract")));

    const maxCalls = config.maxLlmCallsPerRun;
    const synthReserve = llmEnabled ? Math.min(MAX_BRIEFS_PER_RUN * 2 + GROUPING_CALLS, Math.floor(maxCalls / 2)) : 0;
    const modelSwitches = new Set<string>();
    const extraction = { extracted: 0, discarded: 0, llmBatches: 0, fallbackBatches: 0, fallbackItems: 0 };

    for (let chunkIdx = 1; chunkIdx <= MAX_EXTRACT_STEPS; chunkIdx++) {
      const chunk = await step.do(`extract-chunk-${chunkIdx}`, async () => {
        const budget = await openBudget(runConfig, repo, jobId);
        const res = await extractSignals(repo, createStageLlmClient(runConfig, "extract", budget), {
          batchLimit: EXTRACT_ITEMS_PER_STEP,
          llmCallLimit: Math.max(0, maxCalls - synthReserve - budget.used),
        });
        return { ...res, modelSwitches: budget.modelSwitches };
      });
      chunk.modelSwitches.forEach((s) => modelSwitches.add(s));
      extraction.extracted += chunk.extracted;
      extraction.discarded += chunk.discarded;
      extraction.llmBatches += chunk.llmBatches;
      extraction.fallbackBatches += chunk.fallbackBatches;
      extraction.fallbackItems += chunk.fallbackItems;
      addWarnings(warnings, chunk.warnings);
      if (chunk.processed < EXTRACT_ITEMS_PER_STEP) break;
    }

    // -------------------------------------------------------------------------
    // Stage 3: Group statements into themes and rank them by evidence
    // -------------------------------------------------------------------------
    const themes = await step.do("triangulate", async () => {
      await repo.updateJob(jobId, { phase: "triangulating" });
      const budget = await openBudget(runConfig, repo, jobId);
      const groupingWarnings: string[] = [];
      const clusters = await triangulateSignals(repo, {
        llm: createStageLlmClient(runConfig, "extract", budget),
        screenLlm: createStageLlmClient(runConfig, "synth", budget),
        embedder: createEmbeddingClient(runConfig, { budget }),
        onWarning: (message) => groupingWarnings.push(message),
      });
      return { count: clusters.length, modelSwitches: budget.modelSwitches, groupingWarnings };
    });
    themes.modelSwitches.forEach((s) => modelSwitches.add(s));
    addWarnings(warnings, themes.groupingWarnings);

    // -------------------------------------------------------------------------
    // Stage 4: Gate each theme, then write and attack a brief for those that pass
    // -------------------------------------------------------------------------
    await step.do("phase-synthesizing", async () => {
      await repo.updateJob(jobId, { phase: "synthesizing" });
      return true;
    });

    const synthesis = { llmCount: 0, failedCount: 0, overBudgetCount: 0, quarantinedCount: 0, cachedCount: 0, firstError: undefined as string | undefined };
    let briefsByMarket: Record<string, number> = {};
    for (let offset = 0; offset < themes.count; offset += SYNTH_THEMES_PER_STEP) {
      const maxBriefs = Math.max(0, MAX_BRIEFS_PER_RUN - synthesis.llmCount - synthesis.failedCount);
      const chunk = await step.do(`synthesize-chunk-${offset / SYNTH_THEMES_PER_STEP + 1}`, async () => {
        const budget = await openBudget(runConfig, repo, jobId);
        const { opportunities: _saved, ...res } = await synthesizeOpportunitiesDetailed(
          runConfig,
          repo,
          createStageLlmClient(runConfig, "synth", budget),
          {
            criticLlm: createStageLlmClient(runConfig, "critic", budget),
            clusterOffset: offset,
            clusterCount: SYNTH_THEMES_PER_STEP,
            maxBriefs,
            briefsByMarket,
          },
        );
        return { ...res, modelSwitches: budget.modelSwitches };
      });
      chunk.modelSwitches.forEach((s) => modelSwitches.add(s));
      synthesis.llmCount += chunk.llmCount;
      synthesis.failedCount += chunk.failedCount;
      synthesis.overBudgetCount += chunk.overBudgetCount;
      synthesis.quarantinedCount += chunk.quarantinedCount;
      synthesis.cachedCount += chunk.cachedCount;
      briefsByMarket = chunk.briefsByMarket;
      if (chunk.failedCount > 0) synthesis.firstError ??= chunk.warnings[0];
      addWarnings(warnings, chunk.warnings);
    }

    // -------------------------------------------------------------------------
    // Stage 5: Judge the run, store the result and send the digest
    // -------------------------------------------------------------------------
    const final = await step.do("finalize", async () => {
      const health = assessRunHealth({
        collectors: collectorRuns,
        silent: await listSilent(repo, collectorRuns),
        preflight,
        modelSwitches: [...modelSwitches],
        extraction,
        groupingWarnings: themes.groupingWarnings,
        synthesis,
      });
      const retiredBriefs = health.status === "failed" ? 0 : await repo.quarantineUngradedBriefs(UNGRADED_REASON);
      const top = await repo.listOpportunities({ limit: 50, status: "visible" });
      const spent = await repo.getRunSpend(jobId);

      const summary = summarizeRun({
        inserted: kind === "analyze" ? null : totalInserted,
        extracted: extraction.extracted,
        discarded: extraction.discarded,
        themes: themes.count,
        written: synthesis.llmCount,
        visible: top.length,
        costUsd: spent.costUsd,
        health,
      });
      await repo.updateJob(jobId, {
        ...jobOutcome(health),
        finishedAt: new Date().toISOString(),
        summary,
        report: {
          durationMs: Date.now() - startedMs,
          totalFetched,
          totalInserted,
          collectorsOk: countRuns(collectorRuns).ok,
          collectorsFailed: countRuns(collectorRuns).failed,
          extractedCount: extraction.extracted,
          discardedCount: extraction.discarded,
          extractionMode: extraction.llmBatches === 0 ? "heuristic" : extraction.fallbackItems > 0 ? "mixed" : "llm",
          clustersCount: themes.count,
          opportunitiesCount: top.length,
          quarantinedCount: synthesis.quarantinedCount,
          cachedSynthesisCount: synthesis.cachedCount,
          briefsWritten: synthesis.llmCount,
          synthesisFailedCount: synthesis.failedCount,
          retiredBriefs,
          health,
          llm: {
            extractModel: createStageLlmClient(runConfig, "extract").model,
            synthModel: llmEnabled ? runConfig.llmSynthModel : "dossier_pack",
            criticModel: llmEnabled ? runConfig.llmCriticModel : "offline-rubric",
            embedModel: config.workersAi ? "cloudflare_ai/@cf/baai/bge-base-en-v1.5" : config.llmEmbedModel || "tfidf-lexical",
            callsUsed: spent.calls,
            maxCalls,
            costUsd: Math.round(spent.costUsd * 10_000) / 10_000,
            maxCostUsd: config.maxLlmCostPerRunUsd,
          },
          warnings,
          topOpportunities: top.slice(0, 10).map((o) => ({
            id: o.id,
            title: o.title,
            convictionScore: o.convictionScore,
            businessType: o.businessType,
            synthesisMode: o.synthesisMode,
          })),
        },
      });
      return { summary, health, spent, visible: top.length };
    });

    // A step of its own, after the result is stored: when storing fails and is repeated, nobody gets the digest twice
    if (kind === "cron_pipeline" ? params.notifyWebhooks ?? true : params.notifyWebhooks) {
      const warning = await step.do("notify", () => sendDigest(config, repo, jobId));
      if (warning) addWarnings(warnings, [warning]);
    }

    return {
      jobId,
      kind,
      summary: final.summary,
      totalFetched,
      totalInserted,
      extractedCount: extraction.extracted,
      discardedCount: extraction.discarded,
      clustersCount: themes.count,
      opportunitiesCount: final.visible,
      quarantinedCount: synthesis.quarantinedCount,
      llmCallsUsed: final.spent.calls,
      llmCostUsd: final.spent.costUsd,
      health: final.health,
      warnings,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await repo
      .updateJob(jobId, {
        status: "failed",
        finishedAt: new Date().toISOString(),
        error: message.slice(0, 500),
        summary: `Failed: ${message.slice(0, 200)}`,
      })
      .catch(() => {});
    throw error;
  }
}

/** Never throws, because a repeated step would send the digest again. Returns what went wrong, which is added to the job's report as well. */
async function sendDigest(config: AppConfig, repo: SignalRepository, jobId: string): Promise<string | null> {
  try {
    await sendDigestWebhooks(config, await repo.listOpportunities({ limit: 5, status: "visible" }));
    return null;
  } catch (error) {
    const warning = `Digest webhook failed: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`;
    console.warn(`[workflow] ${warning}`);
    const report = (await repo.getJob(jobId).catch(() => undefined))?.report as { warnings?: string[] } | null | undefined;
    if (report) await repo.updateJob(jobId, { report: { ...report, warnings: [...(report.warnings ?? []), warning] } }).catch(() => {});
    return warning;
  }
}

function addWarnings(warnings: string[], more: string[]): void {
  warnings.push(...more.slice(0, Math.max(0, 15 - warnings.length)));
}

function countRuns(runs: NonNullable<RunFacts["collectors"]>): { ok: number; failed: number } {
  return { ok: runs.filter((r) => r.status === "ok").length, failed: runs.filter((r) => r.status === "error").length };
}

const listSilent = (repo: SignalRepository, runs: NonNullable<RunFacts["collectors"]>) =>
  repo.listSilentCollectors(runs.filter((r) => r.status !== "skipped").map((r) => r.collectorId));

/**
 * Cloudflare Workers `JobBackend` backed by D1 (`pipeline_jobs`) + Cloudflare Workflows (`env.SIGNAL_PIPELINE`).
 */
export function createCloudflareJobBackend(env: CloudflareEnv, repo: SignalRepository): JobBackend {
  async function reconcileSnapshot(): Promise<{ currentJob: JobState | null; lastJob: JobState | null }> {
    const snap = await repo.getJobSnapshot();
    const cur = snap.currentJob;
    if (!cur) return snap;

    const wfId = cur.workflowId || cur.id;
    let terminalStatus: { status: "completed" | "failed"; error?: string; summary?: string } | null = null;

    try {
      const instance = await env.SIGNAL_PIPELINE.get(wfId);
      const st = await instance.status();
      if (st.status === "errored" || st.status === "terminated") {
        const errMsg =
          typeof st.error === "string"
            ? st.error
            : st.error?.message || `Workflow ${st.status}`;
        terminalStatus = {
          status: "failed",
          error: errMsg,
          summary: `Failed during ${cur.phase}: ${errMsg.slice(0, 200)}`,
        };
      } else if (st.status === "complete") {
        terminalStatus = {
          status: "completed",
          summary: cur.summary || "Pipeline workflow completed",
        };
      }
    } catch {
      const ageMs = Date.now() - Date.parse(cur.startedAt);
      if (Number.isFinite(ageMs) && ageMs > STALE_JOB_MS) {
        terminalStatus = {
          status: "failed",
          error: "Workflow instance expired or could not be reached",
          summary: "Failed: workflow instance expired",
        };
      }
    }

    if (terminalStatus) {
      await repo.updateJob(cur.id, {
        status: terminalStatus.status,
        phase: terminalStatus.status === "completed" ? "done" : cur.phase,
        finishedAt: new Date().toISOString(),
        error: terminalStatus.error ?? null,
        summary: terminalStatus.summary ?? cur.summary,
      });
      return repo.getJobSnapshot();
    }

    return snap;
  }

  return {
    async getSnapshot() {
      return reconcileSnapshot();
    },

    async launch(kind: JobKind, params: JobParams): Promise<LaunchResult> {
      const snap = await reconcileSnapshot();
      if (snap.currentJob) {
        return { accepted: false, conflict: { ...snap.currentJob } };
      }

      const jobId = crypto.randomUUID();
      const job: StoredJobRecord = {
        id: jobId,
        kind,
        status: "running",
        phase: "queued",
        startedAt: new Date().toISOString(),
        finishedAt: null,
        summary: null,
        error: null,
        report: null,
        workflowId: jobId,
      };
      await repo.createJob(job);

      try {
        const instance = await env.SIGNAL_PIPELINE.create({
          id: jobId,
          params: { jobId, kind, params },
        });
        if (instance.id !== jobId) {
          job.workflowId = instance.id;
          await repo.updateJob(jobId, { workflowId: instance.id });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await repo.updateJob(jobId, {
          status: "failed",
          finishedAt: new Date().toISOString(),
          error: message,
          summary: `Failed to start workflow: ${message.slice(0, 180)}`,
        });
        throw error;
      }

      return {
        accepted: true,
        job: { ...job },
        done: Promise.resolve({
          job: { ...job },
          full: {
            accepted: true,
            note: "Cloudflare Workflows execute asynchronously; poll GET /api/jobs/current for live status.",
          },
        }),
      };
    },
  };
}
