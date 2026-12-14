import "dotenv/config";
import path from "node:path";
import { getCollectorCatalog, runCollectors } from "./collectors/index.js";
import { loadConfig } from "./config.js";
import { createSqliteDriver, openDatabase } from "./db/client.js";
import { SignalRepository } from "./db/repository.js";
import { createStageLlmClients } from "./llm/provider.js";
import { extractSignals } from "./pipeline/extractor.js";
import { runFullPipeline } from "./pipeline/runner.js";
import { synthesizeOpportunitiesDetailed } from "./pipeline/synthesizer.js";
import { triangulateSignals } from "./pipeline/triangulator.js";
import { PILLAR_META, type PillarId } from "./types.js";
import { writeOpportunitiesMarkdownFile } from "./utils/export-file.js";

async function main() {
  const [, , command = "help", ...args] = process.argv;
  const config = loadConfig();
  const db = openDatabase(path.resolve(config.dbPath));
  const repo = new SignalRepository(createSqliteDriver(db));
  // One shared per-run LLM call budget (MAX_LLM_CALLS_PER_RUN) across extraction + synthesis
  const llmClients = createStageLlmClients(config);
  const { extract: extractLlm, synth: synthLlm } = llmClients;

  const pillarArg = args.find((a) => a.startsWith("--pillar="))?.split("=")[1] as PillarId | undefined;
  const collectorArg = args.find((a) => a.startsWith("--collector="))?.split("=")[1];
  const notify = args.includes("--notify");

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
    if (args.includes("--reextract-heuristic")) {
      if (!extractLlm.enabled) {
        console.error(
          "❌ --reextract-heuristic needs an LLM for extraction (configure a provider key and leave LLM_EXTRACT_MODE=auto).",
        );
        process.exitCode = 1;
        return;
      }
      const limitArg = Number(args.find((a) => a.startsWith("--limit="))?.split("=")[1]);
      const requeued = await repo.requeueHeuristicAtomsForReextract(
        Number.isFinite(limitArg) && limitArg > 0 ? limitArg : undefined,
      );
      console.log(`♻️  Re-queued ${requeued} heuristic atom(s) for LLM re-extraction with ${extractLlm.provider}/${extractLlm.model}.`);
    }
    const res = await extractSignals(repo, extractLlm, { batchLimit: 1000 });
    console.log(
      `Extracted ${res.extracted} signal atoms from ${res.processed} raw items (mode: ${res.mode}; LLM batches: ${res.llmBatches}, fallback items: ${res.fallbackItems}; LLM calls used: ${llmClients.budget.used}/${llmClients.budget.max}).`,
    );
    for (const w of res.warnings) console.warn(`  ⚠️  ${w}`);
    return;
  }

  if (command === "triangulate") {
    const clusters = await triangulateSignals(repo, {
      embedder: llmClients.embed,
      auditorLlm: extractLlm,
    });
    console.log(`Built ${clusters.length} audited multi-pillar clusters:\n`);
    for (const c of clusters.slice(0, 12)) {
      console.log(
        `• [Score ${c.triangulationScore} | Coherence ${c.coherenceScore ?? 4}/5] ${c.title} (${c.pillarCount} pillars, ${c.vectorCount} vectors, ${c.atomCount} signals)`,
      );
    }
    return;
  }

  if (command === "synthesize") {
    const synth = await synthesizeOpportunitiesDetailed(config, repo, synthLlm, {
      criticLlm: llmClients.critic,
      forceRegenerate: args.includes("--force"),
    });
    const opps = synth.opportunities;
    console.log(
      `Synthesized ${opps.length} vetted opportunity dossiers (${synth.quarantinedCount} quarantined, ${synth.cachedCount} cached; mode: ${synth.mode}; LLM: ${synthLlm.enabled ? `${synthLlm.provider}/${synthLlm.model}` : "$0 dossier_pack"}):\n`,
    );
    for (const w of synth.warnings) console.warn(`  ⚠️  ${w}`);
    for (let i = 0; i < opps.length; i++) {
      console.log(`${i + 1}. [${opps[i].convictionScore}/100] ${opps[i].title} (${opps[i].businessType})`);
      console.log(`   ${opps[i].oneLiner}`);
    }
    return;
  }

  if (command === "pipeline") {
    console.log(
      `🚀 Running full Signal Radar pipeline (extract: ${extractLlm.enabled ? `${extractLlm.provider}/${extractLlm.model}` : "heuristic"}, synth: ${synthLlm.enabled ? `${synthLlm.provider}/${synthLlm.model}` : "dossier_pack"}, max ${llmClients.budget.max} LLM calls)...\n`,
    );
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
      llmClients,
      onPhase: (phase) => {
        if (phase !== "collecting" && phase !== "done") console.log(`\n⏳ ${phase}...`);
      },
    });

    console.log(
      `\n✨ Pipeline completed in ${(report.durationMs / 1000).toFixed(1)}s: +${report.totalInserted} raw → ${report.extractedCount} atoms (${report.extractionMode}) → ${report.clustersCount} clusters → ${report.opportunitiesCount} dossiers`,
    );
    console.log(`🤖 LLM calls used: ${report.llm.callsUsed}/${report.llm.maxCalls} (extract: ${report.llm.extractModel}, synth: ${report.llm.synthModel})`);
    for (const w of report.warnings) console.warn(`⚠️  ${w}`);
    if (report.exportPath) console.log(`📄 Exported report: ${report.exportPath}`);
    console.log("\nTop Opportunities:");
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
  npm run extract                        Extract atomic signals from unprocessed raw items
  npm run extract -- --reextract-heuristic [--limit=N]
                                         Upgrade existing heuristic atoms to LLM atoms
  npm run triangulate                    Cluster & score multi-pillar signal convergence
  npm run synthesize                     Generate ranked opportunity dossiers + prompt packs
  npm run pipeline                       Run full Collect -> Extract -> Triangulate -> Synthesize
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
