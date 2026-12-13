import type { D1DatabaseLike } from "./db/d1.js";
import type { JobKind, JobParams } from "./server/app.js";

export interface SignalWorkflowPayload {
  jobId: string;
  kind: JobKind;
  params: JobParams;
}

export interface WorkflowInstanceStatusLike {
  status:
    | "queued"
    | "running"
    | "paused"
    | "errored"
    | "terminated"
    | "complete"
    | "waiting"
    | "waitingForPause"
    | "unknown";
  error?: { name?: string; message?: string } | string;
  output?: unknown;
}

export interface WorkflowInstanceLike {
  id: string;
  status(): Promise<WorkflowInstanceStatusLike>;
}

export interface WorkflowBindingLike<TParams = SignalWorkflowPayload> {
  create(options?: { id?: string; params?: TParams }): Promise<WorkflowInstanceLike>;
  get(id: string): Promise<WorkflowInstanceLike>;
}

/**
 * Cloudflare Worker environment bindings (configured in `wrangler.jsonc` + `wrangler secret put`).
 */
export interface CloudflareEnv {
  DB: D1DatabaseLike;
  SIGNAL_PIPELINE: WorkflowBindingLike<SignalWorkflowPayload>;
  [key: string]: unknown;
}
