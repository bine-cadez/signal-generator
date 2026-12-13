import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { CloudflareEnv, SignalWorkflowPayload } from "./cf-env.js";
import { loadConfig } from "./config.js";
import { createD1Driver } from "./db/d1.js";
import { SignalRepository } from "./db/repository.js";
import { executeSignalWorkflowSteps, type WorkflowRunOutput, type WorkflowStepRunner } from "./pipeline/workflow-runner.js";

/**
 * Durable Cloudflare Workflow executing Signal Radar's 12-pillar collection, LLM extraction,
 * cross-pillar triangulation, dossier synthesis, and digest webhook notifications.
 */
export class SignalPipelineWorkflow extends WorkflowEntrypoint<CloudflareEnv, SignalWorkflowPayload> {
  async run(event: WorkflowEvent<SignalWorkflowPayload>, step: WorkflowStep): Promise<WorkflowRunOutput> {
    const config = loadConfig(this.env);
    const repo = new SignalRepository(createD1Driver(this.env.DB));

    const runner: WorkflowStepRunner = {
      async do<T>(name: string, callback: () => Promise<T>): Promise<T> {
        // Cloudflare WorkflowStep.do accepts serializable JSON returns; wrap retries sensibly
        return (await step.do(
          name,
          { retries: { limit: 2, delay: "5 seconds", backoff: "exponential" }, timeout: "5 minutes" },
          callback as () => Promise<never>,
        )) as T;
      },
    };

    return executeSignalWorkflowSteps(config, repo, event.payload, runner, event.instanceId);
  }
}
