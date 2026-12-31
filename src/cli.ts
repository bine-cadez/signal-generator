import "dotenv/config";
import path from "node:path";
import { getCollectorCatalog, runCollectors } from "./collectors/index.js";
import { loadConfig } from "./config.js";
import { createSqliteDriver, openDatabase } from "./db/client.js";
import { SignalRepository } from "./db/repository.js";
import { applyPreflight, runLlmPreflight } from "./llm/preflight.js";
import { createStageLlmClients } from "./llm/provider.js";
import { extractSignals } from "./pipeline/extractor.js";
import { summarizeRun } from "./pipeline/health.js";
import { listProvenProblems } from "./pipeline/problems.js";
import { checkModels, runFullPipeline } from "./pipeline/runner.js";
import { buildStagePrompt } from "./pipeline/stages.js";
import { synthesizeOpportunitiesDetailed } from "./pipeline/synthesizer.js";
import { triangulateSignals } from "./pipeline/triangulator.js";
import { PILLAR_META, PIPELINE_STAGES, type PillarId, type PipelineStage } from "./types.js";
import { writeOpportunitiesMarkdownFile } from "./utils/export-file.js";

async function main() {
  const [, , command = "help", ...args] = process.argv;
  const config = loadConfig();
  const db = openDatabase(path.resolve(config.dbPath));
  const repo = new SignalRepository(createSqliteDriver(db));

  const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const pillarArg = flag("pillar") as PillarId | undefined;
  const collectorArg = flag("collector");
  const notify = args.includes("--notify");

  /** Checks the models first, so that a retired one is replaced and reported here as well. All stages share one budget. */
  const openLlm = async () => {
    const preflight = await checkModels(config, repo);
    for (const w of preflight.warnings) console.warn(`⚠️  ${w}`);
    return createStageLlmClients(applyPreflight(config, preflight));
  };

  if (command === "doctor") {
    const preflight = await runLlmPreflight(config);
    console.log(`\nLLM: ${preflight.provider}${typeof preflight.keyCreditUsd === "number" ? `, $${preflight.keyCreditUsd.toFixed(2)} left on the key` : ""}`);
    for (const s of preflight.stages) {
      console.log(`  ${s.status === "ok" ? "✅" : s.effective ? "⚠️ " : "❌"} ${s.stage.padEnd(8)} ${s.configured}${s.effective === s.configured ? "" : ` → ${s.effective ?? "no model available"}`} (${s.status})`);
    }
    for (const w of preflight.warnings) console.log(`  → ${w}`);
    if (preflight.provider === "none") console.log("  → Without an LLM the radar collects and groups by similar wording, but writes no ideas. Set one key, for example OPENROUTER_API_KEY.");

    const catalog = getCollectorCatalog(config, await repo.getCollectorOverrides()).filter((c) => c.enabled);
    const waiting = catalog.filter((c) => !c.configured);
    const inUse = catalog.filter((c) => c.configured).map((c) => c.id);
    console.log(`\nSources: ${inUse.length} ready`);
    for (const c of waiting) console.log(`  ⏸  ${c.id}: needs ${(c.requiredEnv ?? []).join(", ")}`);
    const failed = (await repo.getLatestCollectorRuns()).filter((r) => r.status === "error" && inUse.includes(r.collectorId));
    for (const r of failed) console.log(`  ❌ ${r.collectorId}: ${r.message ?? "failed"}`);
    for (const s of await repo.listSilentCollectors(inUse)) console.log(`  ⚠️  ${s.collectorId}: nothing in its last 3 runs${s.message ? ` (${s.message})` : ""}`);

    const [proven, visible] = await Promise.all([listProvenProblems(repo), repo.listOpportunities({ status: "visible", limit: 100 })]);
    console.log(`\nData: ${proven.length} problems with proven demand, ${visible.length} ideas that survived the critic\n`);
    if (!preflight.ready) process.exitCode = 1;
    return;
  }

  if (command === "prompt") {
    const stage = args.find((a) => !a.startsWith("--")) as PipelineStage | undefined;
    if (!stage || !PIPELINE_STAGES.includes(stage)) {
      console.error(`Name a stage: ${PIPELINE_STAGES.join(", ")}`);
      process.exitCode = 1;
      return;
    }
    const problemIds = flag("problems")?.split(",").map(Number).filter(Number.isInteger);
    console.log(await buildStagePrompt(repo, stage, { problemIds, limit: Number(flag("limit")) || undefined }));
    return;
  }

  if (command === "sources") {
    const catalog = getCollectorCatalog(config);
    console.log(`\n📡 Signal Radar Sources (${catalog.filter((c) => c.configured).length}/${catalog.length} active)\n`);
    for (const c of catalog) {
      const status = c.configured ? "✅ ACTIVE" : "⏸  SKIP  ";
      const tier = c.costTier === "free_no_key" ? "$0-NO-KEY " : c.costTier === "free_key" ? "$0-FREEKEY" : "MICRO-PAYG";
      console.log(`${status} | ${tier} | ${c.pillar.padEnd(21)} | ${c.id.padEnd(24)} | ${c.name}`);
    }
    return;
  }

  if (command === "collect") {
    console.log("📡 Collecting live dynamic context across configured pillars...\n");
    const results = await runCollectors(config, repo, {
      pillars: pillarArg ? [pillarArg] : undefined,
      collectorIds: collectorArg ? collectorArg.split(",") : undefined,
      onResult: (r) => {
        const icon = r.status === "ok" ? "✅" : r.status === "skipped" ? "⏸ " : "❌";
        console.log(
          `${icon} ${r.collectorId.padEnd(24)} | ${r.pillar.padEnd(21)} | fetched=${String(r.fetched).padStart(3)} new=+${String(r.inserted).padStart(3)} | ${r.durationMs}ms${r.message ? ` (${r.message})` : ""}`,
        );
      },
    });
    const ok = results.filter((r) => r.status === "ok").length;
    const fetched = results.reduce((s, r) => s + r.fetched, 0);
    const inserted = results.reduce((s, r) => s + r.inserted, 0);
    console.log(`\nDone: ${ok} collectors succeeded, ${fetched} fetched, +${inserted} newly stored.`);
    return;
  }

  if (command === "extract") {
    const llmClients = await openLlm();
    const extractLlm = llmClients.extract;
    if (args.includes("--reextract-heuristic")) {
      if (!extractLlm.enabled) {
        console.error(
          "❌ --reextract-heuristic needs an LLM for extraction (configure a provider key and leave LLM_EXTRACT_MODE=auto).",
        );
        process.exitCode = 1;
        return;
      }
      const limitArg = Number(flag("limit"));
      const requeued = await repo.requeueHeuristicAtomsForReextract(
        Number.isFinite(limitArg) && limitArg > 0 ? limitArg : undefined,
      );
      console.log(`♻️  Re-queued ${requeued} heuristic atom(s) for LLM re-extraction with ${extractLlm.provider}/${extractLlm.model}.`);
    }
    const res = await extractSignals(repo, extractLlm, { batchLimit: 1000 });
    console.log(
      `Kept ${res.extracted} of ${res.processed} items, dropped ${res.discarded} (mode: ${res.mode}; not read by the LLM: ${res.fallbackItems}; ${llmClients.budget.used} calls, $${llmClients.budget.costUsd.toFixed(3)}).`,
    );
    for (const w of res.warnings) console.warn(`  ⚠️  ${w}`);
    return;
  }

  if (command === "triangulate") {
    const llmClients = await openLlm();
    const clusters = await triangulateSignals(repo, {
      embedder: llmClients.embed,
      llm: llmClients.extract,
      screenLlm: llmClients.synth,
      onWarning: (message) => console.warn(`⚠️  ${message}`),
    });
    console.log(`Found ${clusters.length} themes:\n`);
    for (const c of clusters.slice(0, 12)) {
      console.log(`• [${c.triangulationScore}] ${c.title}\n  ${c.themeSummary}`);
    }
    return;
  }

  if (command === "synthesize") {
    const llmClients = await openLlm();
    const synth = await synthesizeOpportunitiesDetailed(config, repo, llmClients.synth, {
      criticLlm: llmClients.critic,
      forceRegenerate: args.includes("--force"),
    });
    const opps = synth.opportunities;
    console.log(
      `Wrote ${synth.llmCount} briefs (${synth.failedCount} failed, ${synth.cachedCount} unchanged, $${llmClients.budget.costUsd.toFixed(3)}). ${opps.length} visible ideas:\n`,
    );
    for (const w of synth.warnings) console.warn(`  ⚠️  ${w}`);
    for (let i = 0; i < opps.length; i++) {
      console.log(`${i + 1}. [${opps[i].convictionScore}/100] ${opps[i].title} (${opps[i].businessType})`);
      console.log(`   ${opps[i].oneLiner}`);
    }
    return;
  }

  if (command === "pipeline") {
    console.log(`🚀 Collect, read, group, write (at most ${config.maxLlmCallsPerRun} LLM calls${config.maxLlmCostPerRunUsd > 0 ? ` and $${config.maxLlmCostPerRunUsd}` : ""})\n`);
    const report = await runFullPipeline(config, repo, {
      collectOptions: {
        pillars: pillarArg ? [pillarArg] : undefined,
        collectorIds: collectorArg ? collectorArg.split(",") : undefined,
        onResult: (r) => {
          const icon = r.status === "ok" ? "✅" : r.status === "skipped" ? "⏸ " : "❌";
          console.log(
            `${icon} ${r.collectorId.padEnd(24)} | ${PILLAR_META[r.pillar].shortLabel.padEnd(12)} | fetched=${String(r.fetched).padStart(3)} new=+${String(r.inserted).padStart(3)} | ${r.durationMs}ms${r.message ? ` (${r.message})` : ""}`,
          );
        },
      },
      notifyWebhooks: notify,
      writeExportFile: writeOpportunitiesMarkdownFile,
      onPhase: (phase) => {
        if (phase !== "collecting" && phase !== "done") console.log(`\n⏳ ${phase}...`);
      },
    });

    const summary = summarizeRun({
      inserted: report.totalInserted,
      extracted: report.extractedCount,
      discarded: report.discardedCount,
      themes: report.clustersCount,
      written: report.briefsWritten,
      visible: report.opportunitiesCount,
      costUsd: report.llm.costUsd,
      health: report.health,
    });
    console.log(`\n${report.health.status === "failed" ? "❌" : "✨"} ${(report.durationMs / 1000).toFixed(0)} s: ${summary}`);
    console.log(`🤖 ${report.llm.callsUsed} LLM calls (read: ${report.llm.extractModel}, write: ${report.llm.synthModel}, attack: ${report.llm.criticModel})`);
    for (const p of report.health.problems) console.warn(`⚠️  ${p}`);
    if (report.exportPath) console.log(`📄 Exported report: ${report.exportPath}`);
    if (report.health.status === "failed") process.exitCode = 1;
    console.log(
      report.topOpportunities.length > 0
        ? "\nIdeas that survived the critic:"
        : "\nNo idea survived the critic. The problems behind them are still there: npm run prompt -- discovery",
    );
    for (let i = 0; i < Math.min(5, report.topOpportunities.length); i++) {
      const o = report.topOpportunities[i];
      console.log(`  ${i + 1}. [${o.convictionScore}/100] ${o.title} (${o.businessType})`);
      console.log(`     ${o.oneLiner}`);
    }
    return;
  }

  if (command === "export") {
    const [opps, clusters] = await Promise.all([repo.listOpportunities(30), repo.listClusters(30, false)]);
    const file = writeOpportunitiesMarkdownFile(opps, clusters);
    console.log(`Exported ${opps.length} opportunities to ${file}`);
    return;
  }

  console.log(`
Signal Radar CLI
Usage:
  npm run sources                        List all 12-pillar collectors & active status
  npm run collect                        Collect live data from all configured sources
  npm run extract                        Let the LLM read new items and keep checked statements
  npm run extract -- --reextract-heuristic [--limit=N]
                                         Upgrade existing heuristic atoms to LLM atoms
  npm run triangulate                    Group statements into problems and check the evidence
  npm run synthesize                     Write and attack ideas for the best problems (--force rewrites all)
  npm run pipeline                       All of the above, starting with collect
  npm run prompt -- <stage>              Print the prompt for a pipeline stage, with the evidence in it
                                         (${PIPELINE_STAGES.join(", ")}; --problems=1,2 --limit=5)
  npm run doctor                         Check models, keys and sources without spending anything
  npm run export                         Export latest opportunities to exports/opportunities-YYYY-MM-DD.md
  npm run dev                            Start Hono API + Interactive Dashboard on http://localhost:${config.port}

Flags:
  --pillar=<pillar_id>                   Filter collection to one pillar (e.g. --pillar=1_direct_pain)
  --collector=<id1,id2>                  Run specific collectors only
  --notify                               Send top digest to configured Discord/Slack/Telegram webhooks
`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
