import { Hono } from "hono";
import { z } from "zod";
import { getCollectorCatalog, runCollectors } from "../collectors/index.js";
import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import { createLlmClient } from "../llm/provider.js";
import { extractSignals } from "../pipeline/extractor.js";
import { exportOpportunitiesMarkdown, runFullPipeline, type FullPipelineReport } from "../pipeline/runner.js";
import { synthesizeOpportunities } from "../pipeline/synthesizer.js";
import { triangulateSignals } from "../pipeline/triangulator.js";
import { PILLAR_META, type PillarId } from "../types.js";
import { renderDashboardHtml } from "../web/dashboard.js";

export interface ServerState {
  runningJob: string | null;
  lastReport: FullPipelineReport | null;
  lastError: string | null;
}

const WatchTargetSchema = z.object({
  kind: z.enum(["pricing_page", "rss_feed", "discourse_forum", "subreddit", "ats_company"]),
  label: z.string().min(1).max(120),
  target: z.string().min(1).max(500),
});

export function createApp(config: AppConfig, repo: SignalRepository) {
  const app = new Hono();
  const state: ServerState = {
    runningJob: null,
    lastReport: null,
    lastError: null,
  };

  app.get("/", (c) => c.html(renderDashboardHtml()));

  app.get("/api/health", (c) => {
    const llm = createLlmClient(config);
    return c.json({
      ok: true,
      runningJob: state.runningJob,
      llm: { provider: llm.provider, model: llm.model, enabled: llm.enabled },
      cron: { enabled: config.enableCron, schedule: config.cronSchedule },
      lastError: state.lastError,
    });
  });

  app.get("/api/overview", (c) => {
    const stats = repo.getOverviewStats();
    const llm = createLlmClient(config);
    const catalog = getCollectorCatalog(config);
    const configuredCount = catalog.filter((x) => x.configured).length;
    return c.json({
      ...stats,
      pillars: PILLAR_META,
      collectors: {
        total: catalog.length,
        configured: configuredCount,
        freeNoKey: catalog.filter((x) => x.costTier === "free_no_key").length,
      },
      llm: { provider: llm.provider, model: llm.model, enabled: llm.enabled },
      runningJob: state.runningJob,
      lastRunAt: state.lastReport?.finishedAt ?? null,
    });
  });

  app.get("/api/sources", (c) => {
    const catalog = getCollectorCatalog(config);
    const runs = new Map(repo.getLatestCollectorRuns().map((r) => [r.collectorId, r]));
    return c.json({
      pillars: PILLAR_META,
      sources: catalog.map((s) => ({
        ...s,
        lastRun: runs.get(s.id) ?? null,
      })),
    });
  });

  app.get("/api/signals", (c) => {
    const pillar = c.req.query("pillar") || undefined;
    const vector = c.req.query("vector") || undefined;
    const industry = c.req.query("industry") || undefined;
    const q = c.req.query("q") || undefined;
    const limit = Math.min(500, Math.max(1, Number(c.req.query("limit") || 150)));
    const atoms = repo.listSignalAtoms({ pillar, vector, industry, q, limit });
    return c.json({ count: atoms.length, atoms });
  });

  app.get("/api/clusters", (c) => {
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 30)));
    const includeAtoms = c.req.query("includeAtoms") !== "false";
    const clusters = repo.listClusters(limit, includeAtoms);
    return c.json({ count: clusters.length, clusters });
  });

  app.get("/api/opportunities", (c) => {
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 30)));
    const opportunities = repo.listOpportunities(limit);
    return c.json({ count: opportunities.length, opportunities });
  });

  app.get("/api/export/markdown", (c) => {
    const opportunities = repo.listOpportunities(25);
    const clusters = repo.listClusters(25, false);
    const filePath = exportOpportunitiesMarkdown(opportunities, clusters);
    const markdown = opportunities
      .map(
        (o, idx) =>
          `## ${idx + 1}. ${o.title} (${o.convictionScore}/100)\n**Type:** ${o.businessType}\n**One-Liner:** ${o.oneLiner}\n**Problem:** ${o.problemThesis}\n**Why Now:** ${o.whyNowTrigger}\n**WTP Proof:** ${o.willingnessToPayProof}\n**Wedge MVP:** ${o.proposedWedgeMvp}\n**Risks:** ${o.devilsAdvocateRisks.join("; ")}\n`,
      )
      .join("\n---\n\n");
    return c.json({ filePath, count: opportunities.length, markdown });
  });

  app.get("/api/watch-targets", (c) => {
    return c.json({ targets: repo.listWatchTargets() });
  });

  app.post("/api/watch-targets", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = WatchTargetSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400);
    }
    const created = repo.addWatchTarget(parsed.data.kind, parsed.data.label, parsed.data.target);
    return c.json({ target: created }, 201);
  });

  app.delete("/api/watch-targets/:id", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isFinite(id)) return c.json({ error: "Invalid id" }, 400);
    const deleted = repo.deleteWatchTarget(id);
    return c.json({ deleted });
  });

  app.post("/api/run/collect", async (c) => {
    if (state.runningJob) {
      return c.json({ error: `Job already running: ${state.runningJob}` }, 409);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      collectorIds?: string[];
      pillars?: PillarId[];
      maxItemsPerCollector?: number;
    };
    state.runningJob = "collect";
    state.lastError = null;
    try {
      const results = await runCollectors(config, repo, {
        collectorIds: body.collectorIds,
        pillars: body.pillars,
        maxItemsPerCollector: body.maxItemsPerCollector,
      });
      return c.json({
        ok: true,
        fetched: results.reduce((s, r) => s + r.fetched, 0),
        inserted: results.reduce((s, r) => s + r.inserted, 0),
        results,
      });
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      return c.json({ error: state.lastError }, 500);
    } finally {
      state.runningJob = null;
    }
  });

  app.post("/api/run/analyze", async (c) => {
    if (state.runningJob) {
      return c.json({ error: `Job already running: ${state.runningJob}` }, 409);
    }
    state.runningJob = "analyze";
    state.lastError = null;
    try {
      const llm = createLlmClient(config);
      const extracted = await extractSignals(repo, llm);
      const clusters = triangulateSignals(repo);
      const opportunities = await synthesizeOpportunities(config, repo, llm);
      return c.json({
        ok: true,
        extracted,
        clustersCount: clusters.length,
        opportunitiesCount: opportunities.length,
      });
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      return c.json({ error: state.lastError }, 500);
    } finally {
      state.runningJob = null;
    }
  });

  app.post("/api/run/pipeline", async (c) => {
    if (state.runningJob) {
      return c.json({ error: `Job already running: ${state.runningJob}` }, 409);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      pillars?: PillarId[];
      collectorIds?: string[];
      notifyWebhooks?: boolean;
    };
    state.runningJob = "pipeline";
    state.lastError = null;
    try {
      const report = await runFullPipeline(config, repo, {
        collectOptions: { pillars: body.pillars, collectorIds: body.collectorIds },
        notifyWebhooks: body.notifyWebhooks,
      });
      state.lastReport = report;
      return c.json({ ok: true, report });
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      return c.json({ error: state.lastError }, 500);
    } finally {
      state.runningJob = null;
    }
  });

  return { app, state };
}
