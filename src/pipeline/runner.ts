import { runCollectors, type RunCollectorsOptions } from "../collectors/index.js";
import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import { budgetRemaining, createStageLlmClients, type StageLlmClients } from "../llm/provider.js";
import type { CollectorRunResult, OpportunityDossier, TriangulatedCluster } from "../types.js";
import { fetchText } from "../utils/http.js";
import { extractSignals } from "./extractor.js";
import { synthesizeOpportunitiesDetailed } from "./synthesizer.js";
import { triangulateSignals } from "./triangulator.js";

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
  synthesisFallbackCount: number;
  llm: {
    extractModel: string;
    synthModel: string;
    criticModel: string;
    embedModel: string;
    callsUsed: number;
    maxCalls: number;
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
  /** Pre-built stage clients (tests / custom budgets). Defaults to createStageLlmClients(config). */
  llmClients?: StageLlmClients;
  /** Number of top clusters to synthesize (default 12). */
  topClusters?: number;
}

export async function runFullPipeline(
  config: AppConfig,
  repo: SignalRepository,
  options: FullPipelineOptions = {},
): Promise<FullPipelineReport> {
  const startMs = Date.now();
  const startedAt = new Date().toISOString();
  const clients = options.llmClients ?? createStageLlmClients(config);
  const topClusters = options.topClusters ?? 12;
  const warnings: string[] = [];

  let collectorResults: CollectorRunResult[] = [];
  if (!options.skipCollect) {
    await options.onPhase?.("collecting");
    collectorResults = await runCollectors(config, repo, options.collectOptions);
  }

  const totalFetched = collectorResults.reduce((s, r) => s + r.fetched, 0);
  const totalInserted = collectorResults.reduce((s, r) => s + r.inserted, 0);

  // Reserve budget for downstream Stage 3.5 cluster audit + Stage 4 synthesis/critic passes
  await options.onPhase?.("extracting");
  const remaining = budgetRemaining(clients.budget);
  const downstreamReserve = clients.synth.enabled ? Math.min(topClusters * 2 + 2, Math.floor(remaining / 2)) : 0;
  const extraction = await extractSignals(repo, clients.extract, {
    llmCallLimit: Math.max(0, remaining - downstreamReserve),
  });
  warnings.push(...extraction.warnings);

  await options.onPhase?.("triangulating");
  // Only spend HTTP embedding/auditor calls if enough budget remains (CF Workers AI binding is $0 and never touches budget)
  const allowHttpTriangulate = clients.embed.provider === "cloudflare_ai" || budgetRemaining(clients.budget) >= 4;
  const clusters: TriangulatedCluster[] = await triangulateSignals(repo, {
    embedder: allowHttpTriangulate ? clients.embed : undefined,
    auditorLlm: budgetRemaining(clients.budget) >= 4 ? clients.extract : undefined,
  });

  await options.onPhase?.("synthesizing");
  const synthesis = await synthesizeOpportunitiesDetailed(config, repo, clients.synth, {
    topClusters,
    criticLlm: clients.critic,
  });
  const opportunities = synthesis.opportunities;
  warnings.push(...synthesis.warnings);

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
    synthesisFallbackCount: synthesis.fallbackCount,
    llm: {
      extractModel: clients.extract.enabled ? clients.extract.model : "deterministic-heuristic",
      synthModel: clients.synth.enabled ? clients.synth.model : "dossier_pack",
      criticModel: clients.critic.enabled ? clients.critic.model : "offline-rubric",
      embedModel: clients.embed.enabled ? `${clients.embed.provider}/${clients.embed.model}` : "tfidf-lexical",
      callsUsed: clients.budget.used,
      maxCalls: clients.budget.max,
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
    `Generated from **${clusters.length}** audited multi-pillar clusters and **${opportunities.length}** ranked opportunities.`,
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
      `- **Business Type:** ${o.businessType} | **Market:** \`${o.marketState || "open_wedge"}\` | **Mode:** \`${o.synthesisMode}\`${(o.runsSeen ?? 1) > 1 ? ` | **Momentum:** Seen in ${o.runsSeen} runs` : ""}`,
      ...(scoreBits ? [`- **6-Axis Scorecard (/10):** ${scoreBits}`] : []),
      `- **One-Liner:** ${o.oneLiner}`,
      `- **Target Customer:** ${o.targetCustomer}`,
      `- **Problem Thesis:** ${o.problemThesis}`,
      `- **Why Now Trigger:** ${o.whyNowTrigger}`,
      `- **Willingness-to-Pay Proof:** ${o.willingnessToPayProof}`,
      `- **Proposed Wedge MVP:** ${o.proposedWedgeMvp}`,
      `- **Monetization:** ${o.monetizationModel}`,
      `- **Distribution Channel:** ${o.distributionChannel}`,
      `- **Market & Competition:** ${o.saturationCheck}${o.namedCompetitors?.length ? ` (Named: ${o.namedCompetitors.join(", ")})` : ""}`,
      ...(o.tarpitCheck ? [`- **YC Tarpit Check:** ${o.tarpitCheck}`] : []),
      `- **Devil's Advocate Risks:**`,
      ...o.devilsAdvocateRisks.map((r) => `  - ${r}`),
      ...(o.validationPlan?.length
        ? [
            `- **First 48-Hour Validation Plan:**`,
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
    `📡 **Signal Radar Digest** — Top ${topOpportunities.length} Vetted Opportunities:`,
    ...topOpportunities.map(
      (o, idx) =>
        `${idx + 1}. **${o.title}** (${o.convictionScore}/100 | ${o.businessType})\n   _${o.oneLiner}_`,
    ),
  ].join("\n\n");

  if (config.discordWebhookUrl) {
    await fetchText(config.discordWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: summaryText.slice(0, 1900) }),
    });
  }

  if (config.slackWebhookUrl) {
    await fetchText(config.slackWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: summaryText }),
    });
  }

  if (config.telegramBotToken && config.telegramChatId) {
    await fetchText(`https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: config.telegramChatId,
        text: summaryText.replace(/\*\*/g, "*").slice(0, 4000),
        parse_mode: "Markdown",
      }),
    });
  }
}
