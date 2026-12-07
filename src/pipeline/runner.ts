import fs from "node:fs";
import path from "node:path";
import { runCollectors, type RunCollectorsOptions } from "../collectors/index.js";
import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import { createLlmClient } from "../llm/provider.js";
import type { CollectorRunResult, OpportunityDossier, TriangulatedCluster } from "../types.js";
import { fetchText } from "../utils/http.js";
import { extractSignals } from "./extractor.js";
import { synthesizeOpportunities } from "./synthesizer.js";
import { triangulateSignals } from "./triangulator.js";

export interface FullPipelineReport {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  collectorResults: CollectorRunResult[];
  totalFetched: number;
  totalInserted: number;
  extractedCount: number;
  extractionMode: "llm" | "heuristic";
  clustersCount: number;
  opportunitiesCount: number;
  topOpportunities: OpportunityDossier[];
  exportPath?: string;
}

export async function runFullPipeline(
  config: AppConfig,
  repo: SignalRepository,
  options: {
    collectOptions?: RunCollectorsOptions;
    skipCollect?: boolean;
    notifyWebhooks?: boolean;
    exportMarkdown?: boolean;
  } = {},
): Promise<FullPipelineReport> {
  const startMs = Date.now();
  const startedAt = new Date().toISOString();
  const llm = createLlmClient(config);

  const collectorResults = options.skipCollect
    ? []
    : await runCollectors(config, repo, options.collectOptions);

  const totalFetched = collectorResults.reduce((s, r) => s + r.fetched, 0);
  const totalInserted = collectorResults.reduce((s, r) => s + r.inserted, 0);

  const extraction = await extractSignals(repo, llm);
  const clusters: TriangulatedCluster[] = triangulateSignals(repo);
  const opportunities = await synthesizeOpportunities(config, repo, llm);

  let exportPath: string | undefined;
  if (options.exportMarkdown !== false && opportunities.length > 0) {
    exportPath = exportOpportunitiesMarkdown(opportunities, clusters);
  }

  if (options.notifyWebhooks && opportunities.length > 0) {
    await sendDigestWebhooks(config, opportunities.slice(0, 5)).catch(() => {});
  }

  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    collectorResults,
    totalFetched,
    totalInserted,
    extractedCount: extraction.extracted,
    extractionMode: extraction.mode,
    clustersCount: clusters.length,
    opportunitiesCount: opportunities.length,
    topOpportunities: opportunities.slice(0, 10),
    exportPath,
  };
}

export function exportOpportunitiesMarkdown(
  opportunities: OpportunityDossier[],
  clusters: TriangulatedCluster[],
  outDir = path.resolve(process.cwd(), "exports"),
): string {
  fs.mkdirSync(outDir, { recursive: true });
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filePath = path.join(outDir, `opportunities-${dateStamp}.md`);

  const lines: string[] = [
    `# Signal Radar — Opportunity Dossiers (${dateStamp})`,
    "",
    `Generated from **${clusters.length}** triangulated multi-pillar clusters and **${opportunities.length}** ranked opportunities.`,
    "",
  ];

  for (let i = 0; i < opportunities.length; i++) {
    const o = opportunities[i];
    lines.push(
      `---`,
      `## ${i + 1}. ${o.title} — Conviction ${o.convictionScore}/100`,
      `- **Business Type:** ${o.businessType} | **Mode:** \`${o.synthesisMode}\``,
      `- **One-Liner:** ${o.oneLiner}`,
      `- **Target Customer:** ${o.targetCustomer}`,
      `- **Problem Thesis:** ${o.problemThesis}`,
      `- **Why Now Trigger:** ${o.whyNowTrigger}`,
      `- **Willingness-to-Pay Proof:** ${o.willingnessToPayProof}`,
      `- **Proposed Wedge MVP:** ${o.proposedWedgeMvp}`,
      `- **Monetization:** ${o.monetizationModel}`,
      `- **Distribution Channel:** ${o.distributionChannel}`,
      `- **Saturation Check:** ${o.saturationCheck}`,
      `- **Devil's Advocate Risks:**`,
      ...o.devilsAdvocateRisks.map((r) => `  - ${r}`),
      `- **Verbatim Evidence Links:**`,
      ...o.evidenceLinks.map((e) => `  - [${e.pillar} / ${e.vector}] [${e.title}](${e.url})`),
      "",
    );
  }

  fs.writeFileSync(filePath, lines.join("\n"), "utf8");
  return filePath;
}

export async function sendDigestWebhooks(
  config: AppConfig,
  topOpportunities: OpportunityDossier[],
): Promise<void> {
  if (topOpportunities.length === 0) return;

  const summaryText = [
    `📡 **Signal Radar Digest** — Top ${topOpportunities.length} Triangulated Opportunities:`,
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
