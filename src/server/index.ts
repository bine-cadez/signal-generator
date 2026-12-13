import { serve } from "@hono/node-server";
import { Cron } from "croner";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/client.js";
import { SignalRepository } from "../db/repository.js";
import { createApp } from "./app.js";

const SHUTDOWN_GRACE_MS = Number(process.env.SHUTDOWN_GRACE_MS || 10_000);

const config = loadConfig();
const db = openDatabase(config.dbPath);
const repo = new SignalRepository(db);
const { app, state, launchJob } = createApp(config, repo);

let cronJob: Cron | null = null;
if (config.enableCron) {
  cronJob = new Cron(config.cronSchedule, { protect: true }, async () => {
    console.log(`[cron] Running scheduled Signal Radar pipeline (${config.cronSchedule})...`);
    const launched = launchJob("cron_pipeline", { notifyWebhooks: true });
    if (!launched.accepted) {
      console.log(`[cron] Skipped: job already running (${launched.conflict.kind}, phase ${launched.conflict.phase})`);
      return;
    }
    const { job } = await launched.done;
    if (job.status === "completed") console.log(`[cron] Done: ${job.summary}`);
    else console.error(`[cron] Pipeline failed: ${job.error}`);
  });
  console.log(`[cron] Scheduled automated runs with expression: "${config.cronSchedule}"`);
}

// Unset HOST → Node's default (all interfaces; dual-stack "::" which also accepts IPv4 on Linux).
// That works in Docker and on IPv6-only private networks (Fly.io / Railway). Set HOST=0.0.0.0 to force IPv4.
const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`📡 Signal Radar running at http://localhost:${info.port}`);
  console.log(`   DB: ${config.dbPath}`);
  console.log(
    `   LLM: ${config.llmProvider} (extract: ${config.llmExtractMode === "heuristic" ? "heuristic" : config.llmExtractModel}, synth: ${config.llmSynthModel}, max ${config.maxLlmCallsPerRun} calls/run)`,
  );
  console.log(`   Auth: ${config.dashboardPassword ? `enabled (user "${config.dashboardUser}")` : "DISABLED — set DASHBOARD_PASSWORD before exposing publicly"}`);
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} received — stopping cron, HTTP server and SQLite...`);

  const forceTimer = setTimeout(() => {
    console.error("[shutdown] Grace period exceeded; forcing exit.");
    process.exit(1);
  }, SHUTDOWN_GRACE_MS + 5_000);
  forceTimer.unref();

  cronJob?.stop();
  await new Promise<void>((resolve) => server.close(() => resolve()));

  // Give an in-flight job a short grace period so it doesn't write to a closed DB
  const deadline = Date.now() + SHUTDOWN_GRACE_MS;
  while (state.currentJob && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
  }
  if (state.currentJob) {
    console.warn(`[shutdown] Job ${state.currentJob.kind} still running (phase ${state.currentJob.phase}); closing anyway.`);
  }

  try {
    db.close();
  } catch (error) {
    console.error("[shutdown] Failed to close SQLite cleanly:", error);
  }
  console.log("[shutdown] Clean exit.");
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
