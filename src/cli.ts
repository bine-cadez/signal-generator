import { getCollectorCatalog, runCollectors } from "./collectors/index.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/client.js";
import { SignalRepository } from "./db/repository.js";
import { createLlmClient } from "./llm/provider.js";
import { extractSignals } from "./pipeline/extractor.js";
import { exportOpportunitiesMarkdown, runFullPipeline } from "./pipeline/runner.js";
import { synthesizeOpportunities } from "./pipeline/synthesizer.js";
import { triangulateSignals } from "./pipeline/triangulator.js";
import { PILLAR_META, type PillarId } from "./types.js";

async function main() {
  const [, , command = "help", ...args] = process.argv;
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  const repo = new SignalRepository(db);
  const llm = createLlmClient(config);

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
    const res = await extractSignals(repo, llm);
    console.log(`Extracted ${res.extracted} signal atoms from ${res.processed} raw items (mode: ${res.mode}).`);
    return;
  }

  if (command === "triangulate") {
    const clusters = triangulateSignals(repo);
    console.log(`Built ${clusters.length} triangulated multi-pillar clusters:\n`);
    for (const c of clusters.slice(0, 12)) {
      console.log(
        `• [Score ${c.triangulationScore}] ${c.title} (${c.pillarCount} pillars, ${c.vectorCount} vectors, ${c.atomCount} signals)`,
      );
    }
    return;
  }

  if (command === "synthesize") {
    const opps = await synthesizeOpportunities(config, repo, llm);
    console.log(`Synthesized ${opps.length} opportunity dossiers (LLM: ${llm.enabled ? llm.provider : "$0 dossier_pack"}):\n`);
    for (let i = 0; i < opps.length; i++) {
      console.log(`${i + 1}. [${opps[i].convictionScore}/100] ${opps[i].title} (${opps[i].businessType})`);
      console.log(`   ${opps[i].oneLiner}`);
    }
    return;
  }

  if (command === "pipeline") {
    console.log(`🚀 Running full Signal Radar pipeline (LLM: ${llm.provider}/${llm.model})...\n`);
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
      exportMarkdown: true,
    });

    console.log(
      `\n✨ Pipeline completed in ${(report.durationMs / 1000).toFixed(1)}s: +${report.totalInserted} raw → ${report.extractedCount} atoms (${report.extractionMode}) → ${report.clustersCount} clusters → ${report.opportunitiesCount} dossiers`,
    );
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
    const opps = repo.listOpportunities(30);
    const clusters = repo.listClusters(30, false);
    const file = exportOpportunitiesMarkdown(opps, clusters);
    console.log(`Exported ${opps.length} opportunities to ${file}`);
    return;
  }

  console.log(`
Signal Radar CLI
Usage:
  npm run sources                        List all 12-pillar collectors & active status
  npm run collect                        Collect live data from all configured sources
  npm run extract                        Extract atomic signals from unprocessed raw items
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
