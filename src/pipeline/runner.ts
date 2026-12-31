import { runCollectors, type RunCollectorsOptions } from "../collectors/index.js";
import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import { applyPreflight, PREFLIGHT_SETTING, runLlmPreflight, type LlmPreflight } from "../llm/preflight.js";
import { budgetRemaining, createStageLlmClients, type StageLlmClients } from "../llm/provider.js";
import type { CollectorRunResult, OpportunityDossier, TriangulatedCluster } from "../types.js";
import { fetchText, HttpError } from "../utils/http.js";
import { extractSignals, requeueUnreviewedItems } from "./extractor.js";
import { assessRunHealth, UNGRADED_REASON, type RunHealth } from "./health.js";
import { MAX_BRIEFS_PER_RUN, synthesizeOpportunitiesDetailed } from "./synthesizer.js";
import { GROUPING_CALLS, triangulateSignals } from "./triangulator.js";

export type PipelinePhase = "collecting" | "extracting" | "triangulating" | "synthesizing" | "done";

export interface FullPipelineReport {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  collectorResults: CollectorRunResult[];
  totalFetched: number;
  totalInserted: number;
  extractedCount: number;
  discardedCount: number;
  extractionMode: "llm" | "heuristic" | "mixed";
  extractionFallbackItems: number;
  clustersCount: number;
  opportunitiesCount: number;
  quarantinedCount: number;
  cachedSynthesisCount: number;
  synthesisMode: "llm" | "dossier_pack" | "mixed";
  /** Briefs written by the LLM in this run. */
  briefsWritten: number;
  synthesisFailedCount: number;
  /** Old briefs moved to quarantine because their evidence was never checked. */
  retiredBriefs: number;
  health: RunHealth;
  llm: {
    extractModel: string;
    synthModel: string;
    criticModel: string;
    embedModel: string;
    callsUsed: number;
    maxCalls: number;
    /** 0 when the provider does not report costs. */
    costUsd: number;
    maxCostUsd: number;
  };
  warnings: string[];
  topOpportunities: OpportunityDossier[];
  exportPath?: string;
}

export interface FullPipelineOptions {
  collectOptions?: RunCollectorsOptions;
  skipCollect?: boolean;
  notifyWebhooks?: boolean;
  /** Optional Node-only callback to persist Markdown export to disk (returns file path). */
  writeExportFile?: (opportunities: OpportunityDossier[], clusters: TriangulatedCluster[]) => string;
  /** Called whenever the pipeline advances to a new stage (drives live dashboard status). */
  onPhase?: (phase: PipelinePhase) => void | Promise<void>;
  /** Pre-built stage clients (tests, custom budgets). They skip the model check at the start of a run. */
  llmClients?: StageLlmClients;
  /** Briefs to write or rewrite in this run. */
  maxBriefs?: number;
}

/**
 * Check the models before spending anything, and remember the result for the dashboard.
 * Throws when the LLM cannot be used at all; collected items then wait for the next run.
 */
export async function checkModels(config: AppConfig, repo: SignalRepository): Promise<LlmPreflight> {
  const preflight = await runLlmPreflight(config);
  await repo.setSetting(PREFLIGHT_SETTING, preflight);
  if (!preflight.ready) throw new Error(`The LLM is not usable: ${preflight.warnings.join(" ")}`);
  return preflight;
}

export async function runFullPipeline(
  config: AppConfig,
  repo: SignalRepository,
  options: FullPipelineOptions = {},
): Promise<FullPipelineReport> {
  const startMs = Date.now();
  const startedAt = new Date().toISOString();
  const maxBriefs = options.maxBriefs ?? MAX_BRIEFS_PER_RUN;
  const warnings: string[] = [];

  let collectorResults: CollectorRunResult[] = [];
  if (!options.skipCollect) {
    await options.onPhase?.("collecting");
    collectorResults = await runCollectors(config, repo, options.collectOptions);
  }

  const totalFetched = collectorResults.reduce((s, r) => s + r.fetched, 0);
  const totalInserted = collectorResults.reduce((s, r) => s + r.inserted, 0);

  await options.onPhase?.("extracting");
  const preflight = options.llmClients ? null : await checkModels(config, repo);
  const clients = options.llmClients ?? createStageLlmClients(preflight ? applyPreflight(config, preflight) : config);

  // Keep enough calls for grouping and for a writer and a critic per brief
  const remaining = budgetRemaining(clients.budget);
  const downstreamReserve = clients.synth.enabled ? Math.min(maxBriefs * 2 + GROUPING_CALLS, Math.floor(remaining / 2)) : 0;
  await requeueUnreviewedItems(repo, clients.extract);
  const extraction = await extractSignals(repo, clients.extract, {
    llmCallLimit: Math.max(0, remaining - downstreamReserve),
  });
  warnings.push(...extraction.warnings);

  await options.onPhase?.("triangulating");
  const groupingWarnings: string[] = [];
  const clusters: TriangulatedCluster[] = await triangulateSignals(repo, {
    llm: clients.extract,
    screenLlm: clients.synth,
    embedder: clients.embed,
    onWarning: (message) => groupingWarnings.push(message),
  });
  warnings.push(...groupingWarnings);

  await options.onPhase?.("synthesizing");
  const synthesis = await synthesizeOpportunitiesDetailed(config, repo, clients.synth, {
    maxBriefs,
    criticLlm: clients.critic,
  });
  warnings.push(...synthesis.warnings);

  const health = assessRunHealth({
    collectors: collectorResults,
    silent: await repo.listSilentCollectors(collectorResults.filter((r) => r.status !== "skipped").map((r) => r.collectorId)),
    preflight,
    modelSwitches: clients.budget.modelSwitches,
    extraction,
    groupingWarnings,
    synthesis: { ...synthesis, firstError: synthesis.warnings[0] },
  });
  const retiredBriefs = health.status === "failed" ? 0 : await repo.quarantineUngradedBriefs(UNGRADED_REASON);
  const opportunities = retiredBriefs > 0 ? await repo.listOpportunities({ limit: 50, status: "visible" }) : synthesis.opportunities;

  let exportPath: string | undefined;
  if (options.writeExportFile && opportunities.length > 0) {
    try {
      exportPath = options.writeExportFile(opportunities, clusters);
    } catch (error) {
      const msg = `Markdown export failed: ${error instanceof Error ? error.message : String(error)}`;
      console.warn(`[pipeline] ${msg}`);
      warnings.push(msg);
    }
  }

  if (options.notifyWebhooks && opportunities.length > 0) {
    await sendDigestWebhooks(config, opportunities.slice(0, 5)).catch((error) => {
      const msg = `Digest webhook failed: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`;
      console.warn(`[pipeline] ${msg}`);
      warnings.push(msg);
    });
  }

  await options.onPhase?.("done");
  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    collectorResults,
    totalFetched,
    totalInserted,
    extractedCount: extraction.extracted,
    discardedCount: extraction.discarded,
    extractionMode: extraction.mode,
    extractionFallbackItems: extraction.fallbackItems,
    clustersCount: clusters.length,
    opportunitiesCount: opportunities.length,
    quarantinedCount: synthesis.quarantinedCount,
    cachedSynthesisCount: synthesis.cachedCount,
    synthesisMode: synthesis.mode,
    briefsWritten: synthesis.llmCount,
    synthesisFailedCount: synthesis.failedCount,
    retiredBriefs,
    health,
    llm: {
      extractModel: clients.extract.enabled ? clients.extract.model : "deterministic-heuristic",
      synthModel: clients.synth.enabled ? clients.synth.model : "dossier_pack",
      criticModel: clients.critic.enabled ? clients.critic.model : "offline-rubric",
      embedModel: clients.embed.enabled ? `${clients.embed.provider}/${clients.embed.model}` : "tfidf-lexical",
      callsUsed: clients.budget.used,
      maxCalls: clients.budget.max,
      costUsd: Math.round(clients.budget.costUsd * 10_000) / 10_000,
      maxCostUsd: clients.budget.maxCostUsd,
    },
    warnings,
    topOpportunities: opportunities.slice(0, 12),
    exportPath,
  };
}

/** Pure, runtime-agnostic Markdown formatter (works in Cloudflare Workers and Node). */
export function formatOpportunitiesMarkdown(
  opportunities: OpportunityDossier[],
  clusters: TriangulatedCluster[],
  dateStamp = new Date().toISOString().slice(0, 10),
): string {
  const lines: string[] = [
    `# Signal Radar — Opportunity Dossiers (${dateStamp})`,
    "",
    `**${opportunities.length}** briefs from **${clusters.length}** themes. The score is capped by how well demand is proven; it is not a chance of success.`,
    "",
  ];

  for (let i = 0; i < opportunities.length; i++) {
    const o = opportunities[i];
    const scoreBits = o.scorecard
      ? `Pain ${o.scorecard.painSeverity} · Money ${o.scorecard.wtpProof} · Timing ${o.scorecard.timingCatalyst} · Solo ${o.scorecard.soloFit} · Reach ${o.scorecard.distributionClarity} · Anti-Tarpit ${o.scorecard.antiTarpit}`
      : "";
    lines.push(
      `---`,
      `## ${i + 1}. ${o.title} — Conviction ${o.convictionScore}/100`,
      `- **Business Type:** ${o.businessType} | **Market:** \`${o.marketState || "unchecked"}\` | **Mode:** \`${o.synthesisMode}\`${(o.runsSeen ?? 1) > 1 ? ` | **Momentum:** Seen in ${o.runsSeen} runs` : ""}`,
      ...(scoreBits ? [`- **6-Axis Scorecard (/10):** ${scoreBits}`] : []),
      ...(o.evidence
        ? [`- **Evidence:** ${o.evidence.score}/100; ${o.evidence.gates.map((g) => `${g.passed || g.unchecked ? "" : "missing: "}${g.detail}`).join("; ")}`]
        : []),
      `- **One-Liner:** ${o.oneLiner}`,
      `- **Target Customer:** ${o.targetCustomer}`,
      `- **Problem Thesis:** ${o.problemThesis}`,
      `- **Why Now Trigger:** ${o.whyNowTrigger}`,
      `- **Willingness-to-Pay Proof:** ${o.willingnessToPayProof}`,
      `- **Proposed Wedge MVP:** ${o.proposedWedgeMvp}`,
      `- **Monetization:** ${o.monetizationModel}`,
      `- **Distribution Channel:** ${o.distributionChannel}`,
      `- **Market & Competition:** ${o.saturationCheck}${o.namedCompetitors?.length ? ` (Named: ${o.namedCompetitors.join(", ")})` : ""}`,
      ...(o.tarpitCheck ? [`- **Critic's strongest argument:** ${o.tarpitCheck}`] : []),
      ...(o.devilsAdvocateRisks.length ? [`- **Risks:**`, ...o.devilsAdvocateRisks.map((r) => `  - ${r}`)] : []),
      ...(o.validationPlan?.length
        ? [
            `- **Tests for the first week:**`,
            ...o.validationPlan.map((v) => `  - ${v.step} (${v.channel}) → _${v.goal}_`),
          ]
        : []),
      `- **Verbatim Evidence Links:**`,
      ...o.evidenceLinks.map((e) => `  - [${e.pillar} / ${e.vector}] [${e.title}](${e.url})`),
      "",
    );
  }

  return lines.join("\n");
}

export async function sendDigestWebhooks(
  config: AppConfig,
  topOpportunities: OpportunityDossier[],
): Promise<void> {
  if (topOpportunities.length === 0) return;

  const summaryText = [
    `📡 **Signal Radar**: top ${topOpportunities.length} briefs`,
    ...topOpportunities.map(
      (o, idx) =>
        `${idx + 1}. **${o.title}** (${o.convictionScore}/100 | ${o.businessType})\n   _${o.oneLiner}_`,
    ),
  ].join("\n\n");

  const messages: Array<{ service: string; url: string; body: unknown }> = [];
  if (config.discordWebhookUrl) messages.push({ service: "Discord", url: config.discordWebhookUrl, body: { content: summaryText.slice(0, 1900) } });
  if (config.slackWebhookUrl) messages.push({ service: "Slack", url: config.slackWebhookUrl, body: { text: summaryText } });
  if (config.telegramBotToken && config.telegramChatId) {
    messages.push({
      service: "Telegram",
      url: `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`,
      body: { chat_id: config.telegramChatId, text: summaryText.replace(/\*\*/g, "*").slice(0, 4000), parse_mode: "Markdown" },
    });
  }
  // Each one is sent once: a message whose answer got lost may well have arrived. One that fails does not stop the others.
  const results = await Promise.allSettled(
    messages.map(({ url, body }) =>
      fetchText(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), retries: 0 }),
    ),
  );
  // The addresses are secrets, so only the service and the status are named
  const failed = results.flatMap((r, i) =>
    r.status === "rejected" ? [`${messages[i].service} (${r.reason instanceof HttpError ? `HTTP ${r.reason.status}` : "no answer"})`] : [],
  );
  if (failed.length > 0) throw new Error(failed.join(", "));
}
