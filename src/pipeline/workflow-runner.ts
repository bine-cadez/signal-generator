import type { CloudflareEnv, SignalWorkflowPayload } from "../cf-env.js";
import { ALL_COLLECTORS, isCollectorEnabled, runCollectors } from "../collectors/index.js";
import type { AppConfig } from "../config.js";
import type { SignalRepository, StoredJobRecord } from "../db/repository.js";
import { createEmbeddingClient } from "../llm/embeddings.js";
import { createLlmBudget, createLlmClient } from "../llm/provider.js";
import type { JobBackend, JobKind, JobParams, JobState, LaunchResult } from "../server/app.js";
import { extractSignals } from "./extractor.js";
import { sendDigestWebhooks } from "./runner.js";
import { synthesizeOpportunitiesDetailed } from "./synthesizer.js";
import { triangulateSignals } from "./triangulator.js";

/**
 * Minimal durable step runner matching Cloudflare's `WorkflowStep.do(name, callback)`.
 * Keeping this interface decoupled from `cloudflare:workers` lets us unit-test the full multi-step
 * Workflow orchestration directly in Vitest.
 */
export interface WorkflowStepRunner {
  do<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

const COLLECTORS_PER_STEP = 8;
const EXTRACT_ITEMS_PER_STEP = 36; // 3 LLM batches of 12 per durable step
const MAX_EXTRACT_STEPS = 30; // Up to 1,080 items per run
const SYNTH_CLUSTERS_PER_STEP = 2; // Up to 4 LLM calls (Generator + Critic x2) per durable step
const STALE_JOB_MS = 30 * 60_000;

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
  warnings: string[];
}

/**
 * Durable multi-step Signal Radar pipeline designed for Cloudflare Workflows + D1 + Workers AI.
 *
 * Every stage runs in small, retriable `step.do(...)` chunks so:
 * - Each step stays well below Workers Paid CPU & subrequest ceilings
 * - Noise filtering, embeddings, extraction & synthesis checkpoint directly to D1
 * - `MAX_LLM_CALLS_PER_RUN` is strictly enforced across durable steps
 * - Unchanged clusters skip LLM regeneration via cluster_hash delta caching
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
  const topClusters = 12;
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
    let collectorsOk = 0;
    let collectorsFailed = 0;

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
            ok: results.filter((r) => r.status === "ok").length,
            failed: results.filter((r) => r.status === "error").length,
          };
        });
        totalFetched += batchStats.fetched;
        totalInserted += batchStats.inserted;
        collectorsOk += batchStats.ok;
        collectorsFailed += batchStats.failed;
      }

      if (kind === "collect") {
        const summary = `Collected ${totalFetched} items (+${totalInserted} new) from ${collectorsOk} collector(s)${collectorsFailed ? `, ${collectorsFailed} failed` : ""}`;
        const report = {
          fetched: totalFetched,
          inserted: totalInserted,
          ok: collectorsOk,
          failed: collectorsFailed,
          collectors: collectorIds.length,
        };
        await step.do("finish-collect", async () => {
          await repo.updateJob(jobId, {
            status: "completed",
            phase: "done",
            finishedAt: new Date().toISOString(),
            summary,
            report,
          });
          return true;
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
          warnings,
        };
      }
    }

    // -------------------------------------------------------------------------
    // Stage 2: Extract JTBD signal atoms & filter noise in durable chunks of 36
    // -------------------------------------------------------------------------
    await step.do("phase-extracting", async () => {
      await repo.updateJob(jobId, { phase: "extracting" });
      return true;
    });

    const maxCalls = config.maxLlmCallsPerRun;
    const synthProbe = createLlmClient(config, { modelOverride: config.llmSynthModel });
    const synthReserve = synthProbe.enabled ? Math.min(topClusters * 2 + 2, Math.floor(maxCalls / 2)) : 0;
    const extractMaxCalls = Math.max(0, maxCalls - synthReserve);

    let llmCallsUsed = 0;
    let totalExtracted = 0;
    let totalDiscarded = 0;
    let totalFallbackItems = 0;
    let totalLlmBatches = 0;

    for (let chunkIdx = 1; chunkIdx <= MAX_EXTRACT_STEPS; chunkIdx++) {
      const remainingForExtract = Math.max(0, extractMaxCalls - llmCallsUsed);
      const chunk = await step.do(`extract-chunk-${chunkIdx}`, async () => {
        const stepBudget = createLlmBudget(remainingForExtract);
        const extractClient = createLlmClient(config, {
          modelOverride: config.llmExtractModel,
          budget: stepBudget,
          disabled: config.llmExtractMode === "heuristic",
        });
        const res = await extractSignals(repo, extractClient, {
          batchLimit: EXTRACT_ITEMS_PER_STEP,
          llmCallLimit: remainingForExtract,
        });
        return {
          processed: res.processed,
          extracted: res.extracted,
          discarded: res.discarded,
          llmBatches: res.llmBatches,
          fallbackItems: res.fallbackItems,
          callsUsed: stepBudget.used,
          warnings: res.warnings,
        };
      });

      llmCallsUsed += chunk.callsUsed;
      totalExtracted += chunk.extracted;
      totalDiscarded += chunk.discarded;
      totalLlmBatches += chunk.llmBatches;
      totalFallbackItems += chunk.fallbackItems;
      for (const w of chunk.warnings) {
        if (warnings.length < 15) warnings.push(w);
      }
      if (chunk.processed < EXTRACT_ITEMS_PER_STEP) break;
    }

    const extractionMode: "llm" | "heuristic" | "mixed" =
      totalLlmBatches === 0 ? "heuristic" : totalFallbackItems > 0 ? "mixed" : "llm";

    // -------------------------------------------------------------------------
    // Stage 3 + 3.5: Semantic Embeddings + Cross-Pillar Triangulation + Cluster Audit
    // -------------------------------------------------------------------------
    const triStats = await step.do("triangulate", async () => {
      await repo.updateJob(jobId, { phase: "triangulating" });
      const remaining = Math.max(0, maxCalls - llmCallsUsed);
      const stepBudget = createLlmBudget(Math.min(remaining, 8));
      const embedder = createEmbeddingClient(config, { budget: stepBudget });
      const auditorLlm = createLlmClient(config, {
        modelOverride: config.llmExtractModel,
        budget: stepBudget,
        disabled: config.llmExtractMode === "heuristic",
      });
      const clusters = await triangulateSignals(repo, {
        embedder: embedder.provider === "cloudflare_ai" || remaining >= 4 ? embedder : undefined,
        auditorLlm: remaining >= 4 ? auditorLlm : undefined,
      });
      return { clustersCount: clusters.length, callsUsed: stepBudget.used };
    });
    llmCallsUsed += triStats.callsUsed;

    // -------------------------------------------------------------------------
    // Stage 4: Diverge + Critic Synthesis in durable chunks of 2 per step (longitudinal upsert)
    // -------------------------------------------------------------------------
    await step.do("phase-synthesizing", async () => {
      await repo.updateJob(jobId, { phase: "synthesizing" });
      return true;
    });

    const targetClusters = Math.min(topClusters, triStats.clustersCount);
    let synthLlmCount = 0;
    let synthFallbackCount = 0;
    let quarantinedCount = 0;
    let cachedCount = 0;
    let opportunitiesCount = 0;

    for (let offset = 0; offset < targetClusters; offset += SYNTH_CLUSTERS_PER_STEP) {
      const chunkIdx = Math.floor(offset / SYNTH_CLUSTERS_PER_STEP) + 1;
      const remainingCalls = Math.max(0, maxCalls - llmCallsUsed);
      const synthChunk = await step.do(`synthesize-chunk-${chunkIdx}`, async () => {
        const stepBudget = createLlmBudget(remainingCalls);
        const synthClient = createLlmClient(config, {
          modelOverride: config.llmSynthModel,
          budget: stepBudget,
        });
        const criticClient = createLlmClient(config, {
          modelOverride: config.llmCriticModel,
          budget: stepBudget,
        });
        const res = await synthesizeOpportunitiesDetailed(config, repo, synthClient, {
          topClusters,
          criticLlm: criticClient,
          clusterOffset: offset,
          clusterCount: SYNTH_CLUSTERS_PER_STEP,
          replaceExisting: false,
        });
        return {
          savedCount: res.opportunities.length,
          llmCount: res.llmCount,
          cachedCount: res.cachedCount,
          quarantinedCount: res.quarantinedCount,
          fallbackCount: res.fallbackCount,
          callsUsed: stepBudget.used,
          warnings: res.warnings,
        };
      });

      llmCallsUsed += synthChunk.callsUsed;
      synthLlmCount += synthChunk.llmCount;
      synthFallbackCount += synthChunk.fallbackCount;
      quarantinedCount += synthChunk.quarantinedCount;
      cachedCount += synthChunk.cachedCount;
      opportunitiesCount = synthChunk.savedCount;
      for (const w of synthChunk.warnings) {
        if (warnings.length < 15) warnings.push(w);
      }
    }

    const synthesisMode: "llm" | "dossier_pack" | "mixed" =
      synthLlmCount === 0 ? "dossier_pack" : synthFallbackCount > 0 ? "mixed" : "llm";

    // -------------------------------------------------------------------------
    // Stage 5: Optional digest webhook + finalize job status in D1
    // -------------------------------------------------------------------------
    const finalSummary = await step.do("finalize", async () => {
      const topOpps = await repo.listOpportunities({ limit: 10, status: "visible" });
      opportunitiesCount = topOpps.length;

      const shouldNotify = kind === "cron_pipeline" ? params.notifyWebhooks ?? true : Boolean(params.notifyWebhooks);
      if (shouldNotify && topOpps.length > 0) {
        await sendDigestWebhooks(config, topOpps.slice(0, 5)).catch((error) => {
          const msg = `Digest webhook failed: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`;
          console.warn(`[workflow] ${msg}`);
          if (warnings.length < 15) warnings.push(msg);
        });
      }

      const durationMs = Date.now() - startedMs;
      const warnSuffix = warnings.length ? ` (${warnings.length} warning(s))` : "";
      const noiseNote = totalDiscarded > 0 ? ` (${totalDiscarded} noise filtered)` : "";
      const summary =
        kind === "analyze"
          ? `Extracted ${totalExtracted} atoms${noiseNote} → ${triStats.clustersCount} clusters → ${opportunitiesCount} vetted briefs${warnSuffix}`
          : `+${totalInserted} new signals → ${totalExtracted} atoms${noiseNote} → ${triStats.clustersCount} clusters → ${opportunitiesCount} vetted briefs in ${(durationMs / 1000).toFixed(1)}s${warnSuffix}`;

      const compactReport = {
        durationMs,
        totalFetched,
        totalInserted,
        collectorsOk,
        collectorsFailed,
        extractedCount: totalExtracted,
        discardedCount: totalDiscarded,
        extractionMode,
        clustersCount: triStats.clustersCount,
        opportunitiesCount,
        quarantinedCount,
        cachedSynthesisCount: cachedCount,
        synthesisMode,
        llm: {
          extractModel: config.llmExtractMode === "heuristic" ? "deterministic-heuristic" : config.llmExtractModel,
          synthModel: synthProbe.enabled ? config.llmSynthModel : "dossier_pack",
          criticModel: synthProbe.enabled ? config.llmCriticModel : "offline-rubric",
          embedModel: config.workersAi ? "cloudflare_ai/@cf/baai/bge-base-en-v1.5" : config.llmEmbedModel || "tfidf-lexical",
          callsUsed: llmCallsUsed,
          maxCalls,
        },
        warnings,
        topOpportunities: topOpps.map((o) => ({
          id: o.id,
          title: o.title,
          convictionScore: o.convictionScore,
          businessType: o.businessType,
          synthesisMode: o.synthesisMode,
        })),
      };

      await repo.updateJob(jobId, {
        status: "completed",
        phase: "done",
        finishedAt: new Date().toISOString(),
        summary,
        report: compactReport,
      });

      return summary;
    });

    return {
      jobId,
      kind,
      summary: finalSummary,
      totalFetched,
      totalInserted,
      extractedCount: totalExtracted,
      discardedCount: totalDiscarded,
      clustersCount: triStats.clustersCount,
      opportunitiesCount,
      quarantinedCount,
      llmCallsUsed,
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
