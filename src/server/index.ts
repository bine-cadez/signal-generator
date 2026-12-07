import { serve } from "@hono/node-server";
import { Cron } from "croner";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/client.js";
import { SignalRepository } from "../db/repository.js";
import { runFullPipeline } from "../pipeline/runner.js";
import { createApp } from "./app.js";

const config = loadConfig();
const db = openDatabase(config.dbPath);
const repo = new SignalRepository(db);
const { app, state } = createApp(config, repo);

if (config.enableCron) {
  new Cron(config.cronSchedule, async () => {
    if (state.runningJob) return;
    state.runningJob = "cron_pipeline";
    console.log(`[cron] Running scheduled Signal Radar pipeline (${config.cronSchedule})...`);
    try {
      const report = await runFullPipeline(config, repo, { notifyWebhooks: true });
      state.lastReport = report;
      console.log(
        `[cron] Done in ${(report.durationMs / 1000).toFixed(1)}s: +${report.totalInserted} raw, ${report.clustersCount} clusters, ${report.opportunitiesCount} dossiers`,
      );
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      console.error("[cron] Pipeline failed:", state.lastError);
    } finally {
      state.runningJob = null;
    }
  });
  console.log(`[cron] Scheduled automated runs with expression: "${config.cronSchedule}"`);
}

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`📡 Signal Radar running at http://localhost:${info.port}`);
  console.log(`   DB: ${config.dbPath}`);
  console.log(`   LLM: ${config.llmProvider} (${config.llmModel})`);
});
