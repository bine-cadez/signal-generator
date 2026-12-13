import type { CloudflareEnv } from "./cf-env.js";
import { loadConfig } from "./config.js";
import { createD1Driver } from "./db/d1.js";
import { SignalRepository } from "./db/repository.js";
import { createCloudflareJobBackend } from "./pipeline/workflow-runner.js";
import { createApp } from "./server/app.js";

export { SignalPipelineWorkflow } from "./workflow.js";

export default {
  async fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext): Promise<Response> {
    const config = loadConfig(env);
    const repo = new SignalRepository(createD1Driver(env.DB));
    const jobBackend = createCloudflareJobBackend(env, repo);
    const { app } = createApp(config, repo, {
      jobBackend,
      runtime: "cloudflare-workers",
    });
    return app.fetch(request, env, ctx);
  },

  async scheduled(controller: ScheduledController, env: CloudflareEnv, _ctx: ExecutionContext): Promise<void> {
    const repo = new SignalRepository(createD1Driver(env.DB));
    const jobBackend = createCloudflareJobBackend(env, repo);
    const launched = await jobBackend.launch("cron_pipeline", { notifyWebhooks: true });
    if (!launched.accepted) {
      console.log(
        `[cron] Skipped scheduled trigger (${controller.cron}): job already running (${launched.conflict.kind}, phase ${launched.conflict.phase})`,
      );
      return;
    }
    console.log(`[cron] Started Cloudflare Workflow ${launched.job.id} (${controller.cron})`);
  },
};
