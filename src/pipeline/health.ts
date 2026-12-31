import type { LlmPreflight } from "../llm/preflight.js";
import type { CollectorRunResult } from "../types.js";

/**
 * Whether a run did its job. For two weeks every brief failed with HTTP 404 while the job said
 * "completed", so a run now has to say what went wrong.
 */
export interface RunHealth {
  status: "ok" | "degraded" | "failed";
  /** Most important first. */
  problems: string[];
}

export interface RunFacts {
  collectors?: Pick<CollectorRunResult, "collectorId" | "status" | "message">[];
  /** Collectors that returned nothing in each of their last runs. */
  silent?: Array<{ collectorId: string; message: string | null }>;
  preflight?: LlmPreflight | null;
  modelSwitches?: string[];
  extraction?: { llmBatches: number; fallbackBatches: number; fallbackItems: number };
  groupingWarnings?: string[];
  synthesis?: { llmCount: number; failedCount: number; overBudgetCount?: number; firstError?: string };
}

export function assessRunHealth(facts: RunFacts): RunHealth {
  const fatal: string[] = [];
  const problems: string[] = [];
  const { collectors = [], silent = [], preflight, modelSwitches = [], extraction, groupingWarnings = [], synthesis } = facts;

  if (synthesis && synthesis.failedCount > 0) {
    const cause = synthesis.firstError ? ` ${synthesis.firstError}` : "";
    if (synthesis.llmCount === 0) fatal.push(`No brief could be written; all ${synthesis.failedCount} attempts failed.${cause}`);
    else problems.push(`${synthesis.failedCount} brief(s) could not be written; the next run tries again.${cause}`);
  }
  if (synthesis?.overBudgetCount) {
    problems.push(`The run was out of calls or money before ${synthesis.overBudgetCount} problem(s) with enough evidence got a brief. The next run goes on there; the limits are MAX_LLM_CALLS_PER_RUN and MAX_LLM_COST_PER_RUN_USD.`);
  }
  if (extraction && extraction.fallbackItems > 0) {
    const text = `The LLM did not read ${extraction.fallbackItems} item(s). They do not count as evidence until the next run reads them.`;
    (extraction.llmBatches === 0 && extraction.fallbackBatches > 0 ? fatal : problems).push(text);
  }
  problems.push(...groupingWarnings);

  const active = collectors.filter((c) => c.status !== "skipped");
  const failed = active.filter((c) => c.status === "error");
  if (failed.length > 0) {
    const names = failed.slice(0, 6).map((c) => `${c.collectorId}${c.message ? ` (${c.message.slice(0, 90)})` : ""}`);
    const text = `${failed.length} of ${active.length} sources failed: ${names.join("; ")}${failed.length > 6 ? "; …" : ""}`;
    (failed.length === active.length ? fatal : problems).push(text);
  }
  problems.push(...(preflight?.warnings ?? []));
  // The preflight already reports the models it replaced; these were replaced during the run
  problems.push(...modelSwitches.map((s) => `${s}.`));
  if (silent.length > 0) {
    problems.push(`Returned nothing in their last 3 runs: ${silent.map((s) => `${s.collectorId}${s.message ? ` (${s.message.slice(0, 90)})` : ""}`).join("; ")}`);
  }

  return {
    status: fatal.length > 0 ? "failed" : problems.length > 0 ? "degraded" : "ok",
    problems: [...fatal, ...problems],
  };
}

export const UNGRADED_REASON = "Written before evidence was checked. Restore it if you still want it.";

/** A run that failed is stored as failed, with the main problem as its error. */
export function jobOutcome(health: RunHealth): { status: "completed" | "failed"; phase: "done"; error: string | null } {
  const failed = health.status === "failed";
  return { status: failed ? "failed" : "completed", phase: "done", error: failed ? health.problems[0].slice(0, 500) : null };
}

/** One line for the job list. */
export function summarizeRun(run: {
  /** Null when nothing was collected in this run. */
  inserted: number | null;
  extracted: number;
  discarded: number;
  themes: number;
  written: number;
  visible: number;
  costUsd: number;
  health: RunHealth;
}): string {
  const parts = [
    ...(run.inserted === null ? [] : [`${run.inserted} new items`]),
    `${run.extracted} signals kept (${run.discarded} dropped)`,
    `${run.themes} themes`,
    `${run.written} new briefs`,
    `${run.visible} visible`,
    ...(run.costUsd > 0 ? [`$${run.costUsd.toFixed(2)}`] : []),
  ];
  const { status, problems } = run.health;
  if (status === "failed") return `Failed: ${problems[0].slice(0, 200)}`;
  return `${parts.join(", ")}${status === "degraded" ? `. ${problems.length} problem(s): ${problems[0].slice(0, 160)}` : ""}`;
}
