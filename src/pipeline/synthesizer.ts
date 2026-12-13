import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import { LlmBudgetExceededError, type LlmClient } from "../llm/provider.js";
import {
  PILLAR_META,
  type OpportunityDossier,
  type SignalAtomRecord,
  type TriangulatedCluster,
} from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { truncate } from "../utils/text.js";

const LLM_SYNTH_CONCURRENCY = 3;

export interface SynthesizeOptions {
  topClusters?: number;
  forceDossierPack?: boolean;
  /** Synthesize only this slice of top clusters (used by durable Cloudflare Workflow steps). */
  clusterOffset?: number;
  clusterCount?: number;
  /** Whether to wipe existing opportunities before saving (default true for full runs). */
  replaceExisting?: boolean;
}

export interface SynthesizeResult {
  opportunities: OpportunityDossier[];
  mode: "llm" | "dossier_pack" | "mixed";
  llmCount: number;
  /** Clusters that fell back to the offline dossier pack although LLM synthesis was requested. */
  fallbackCount: number;
  warnings: string[];
}

/** Backwards-compatible wrapper returning only the saved dossiers. */
export async function synthesizeOpportunities(
  config: AppConfig,
  repo: SignalRepository,
  llm: LlmClient,
  options: SynthesizeOptions = {},
): Promise<OpportunityDossier[]> {
  return (await synthesizeOpportunitiesDetailed(config, repo, llm, options)).opportunities;
}

export async function synthesizeOpportunitiesDetailed(
  config: AppConfig,
  repo: SignalRepository,
  llm: LlmClient,
  options: SynthesizeOptions = {},
): Promise<SynthesizeResult> {
  const useLlm = llm.enabled && !options.forceDossierPack;
  const result: SynthesizeResult = {
    opportunities: [],
    mode: useLlm ? "llm" : "dossier_pack",
    llmCount: 0,
    fallbackCount: 0,
    warnings: [],
  };
  const allClusters = await repo.listClusters(options.topClusters ?? 10, true);
  const start = options.clusterOffset ?? 0;
  const end = options.clusterCount !== undefined ? start + options.clusterCount : allClusters.length;
  const clusters = allClusters.slice(start, end);
  if (clusters.length === 0) return result;

  const saturationAtoms = await repo.listSignalAtoms({ vector: "market_saturation", limit: 120 });
  const eligible = clusters.filter((c) => (c.atoms?.length ?? 0) > 0);
  let budgetExhausted = false;
  let budgetWarned = false;

  const dossiers = await mapWithConcurrency(
    eligible,
    useLlm ? LLM_SYNTH_CONCURRENCY : 4,
    async (cluster): Promise<Omit<OpportunityDossier, "id" | "createdAt">> => {
      const atoms = cluster.atoms ?? [];
      const saturationSummary = await runSaturationCheck(config, cluster, saturationAtoms);
      const promptPack = buildPromptPack(cluster, atoms, saturationSummary);

      if (useLlm && !budgetExhausted) {
        try {
          const synthesized = await synthesizeWithLlm(cluster, atoms, saturationSummary, promptPack, llm);
          result.llmCount++;
          return synthesized;
        } catch (error) {
          // Cleanly fall back to the evidence dossier pack on LLM timeout/error/budget exhaustion
          if (error instanceof LlmBudgetExceededError) {
            budgetExhausted = true;
            if (!budgetWarned) {
              budgetWarned = true;
              const msg = `${error.message}; remaining clusters use the $0 dossier pack.`;
              console.warn(`[synthesize] ${msg}`);
              result.warnings.push(msg);
            }
          } else {
            const reason = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 240);
            console.warn(
              `[synthesize] LLM synthesis failed for cluster #${cluster.id} "${truncate(cluster.title, 60)}" (${llm.provider}/${llm.model}); using dossier pack: ${reason}`,
            );
            if (result.warnings.length < 10) result.warnings.push(`Cluster #${cluster.id}: ${reason}`);
          }
        }
      }

      if (useLlm) result.fallbackCount++;
      return buildOfflineDossierPack(cluster, atoms, saturationSummary, promptPack);
    },
  );

  if (useLlm && result.fallbackCount > 0) {
    result.mode = result.llmCount > 0 ? "mixed" : "dossier_pack";
  }
  result.opportunities = await repo.saveOpportunities(dossiers, options.replaceExisting ?? true);
  return result;
}

async function runSaturationCheck(
  config: AppConfig,
  cluster: TriangulatedCluster,
  saturationAtoms: SignalAtomRecord[],
): Promise<string> {
  const kwSet = new Set(cluster.topKeywords.map((k) => k.toLowerCase()));
  const localMatches = saturationAtoms
    .filter((a) => {
      const hay = `${a.summary} ${a.keywords.join(" ")}`.toLowerCase();
      let hits = 0;
      for (const kw of kwSet) {
        if (hay.includes(kw)) hits++;
      }
      return hits >= 2;
    })
    .slice(0, 4);

  const notes: string[] = [];
  if (localMatches.length > 0) {
    notes.push(
      `Local launch radar (Product Hunt / YC) found ${localMatches.length} overlapping launch(es): ${localMatches
        .map((m) => truncate(m.summary, 65))
        .join("; ")}.`,
    );
  } else {
    notes.push("Local launch radar (Product Hunt / YC recent batches) shows LOW direct overlap — good anti-cliché signal.");
  }

  // Optional ~$0.001/query Serper live competition check if configured
  if (config.serperApiKey) {
    try {
      const q = `${cluster.industries[0] || ""} ${cluster.topKeywords.slice(0, 3).join(" ")} software OR service`;
      const res = await fetchJson<{ organic?: Array<{ title: string; link: string }> }>(
        "https://google.serper.dev/search",
        {
          method: "POST",
          headers: { "X-API-KEY": config.serperApiKey, "Content-Type": "application/json" },
          body: JSON.stringify({ q, num: 5 }),
        },
      );
      const topResults = (res.organic ?? []).slice(0, 3).map((o) => o.title);
      if (topResults.length) {
        notes.push(`Live SERP incumbents: ${topResults.join(" | ")}.`);
      }
    } catch (error) {
      // Optional check; never blocks synthesis
      console.warn(`[synthesize] Serper saturation check failed: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
    }
  }

  return notes.join(" ");
}

async function synthesizeWithLlm(
  cluster: TriangulatedCluster,
  atoms: SignalAtomRecord[],
  saturationSummary: string,
  promptPack: string,
  llm: LlmClient,
): Promise<Omit<OpportunityDossier, "id" | "createdAt">> {
  const systemPrompt = `You are a ruthless, evidence-grounded product strategist & venture builder.
You are given LIVE triangulated real-world signals spanning multiple independent data pillars (complaints, reviews, hiring, regulations, government contracts, macro shifts, scientific papers, prediction markets).
CRITICAL RULES:
1. NEVER output generic AI slop ("AI-powered all-in-one platform", "habit tracker", "generic CRM", "AI wrapper for X").
2. Do NOT restrict yourself to SaaS — pick the BEST business model for the evidence (Vertical SaaS, Compliance/RegTech, Productized Service, Local Trades/SMB Business, Marketplace, Physical Product/Hardware, DevTool, Data/API Business, GovCon Wedge, etc.).
3. Anchor every claim in the supplied evidence URLs and quotes.
4. Be brutally honest in devilsAdvocateRisks.

Return strict JSON matching:
{
  "title": "Crisp specific product/business name + angle",
  "businessType": "e.g. Vertical SaaS | Compliance Tool | Physical Product | Local Service | DevTool | Marketplace | Productized Service",
  "oneLiner": "1 sharp sentence explaining who it serves and what measurable outcome it delivers",
  "problemThesis": "2-3 sentences synthesizing the exact pain/friction backed by evidence",
  "whyNowTrigger": "Specific timing catalyst from the signals (rule change, price hike, recall wave, new model, hiring shift, macro surge)",
  "willingnessToPayProof": "Concrete evidence that buyers already spend money here",
  "targetCustomer": "Exact reachable buyer persona (role, company size or consumer segment)",
  "proposedWedgeMvp": "Narrowest shippable Version 1 you can launch in 2-4 weeks to get first 10 paying customers",
  "monetizationModel": "Exact pricing structure & expected price point",
  "distributionChannel": "Exact place to reach the first 50 customers based on where the signals came from",
  "devilsAdvocateRisks": ["3 concrete reasons this could fail or be killed by incumbents"],
  "convictionScore": 0-100
}`;

  const result = await llm.completeJson<{
    title?: string;
    businessType?: string;
    oneLiner?: string;
    problemThesis?: string;
    whyNowTrigger?: string;
    willingnessToPayProof?: string;
    targetCustomer?: string;
    proposedWedgeMvp?: string;
    monetizationModel?: string;
    distributionChannel?: string;
    devilsAdvocateRisks?: string[];
    convictionScore?: number;
  }>(systemPrompt, promptPack, 2400);

  const fallback = buildOfflineDossierPack(cluster, atoms, saturationSummary, promptPack);
  return {
    clusterId: cluster.id,
    title: result.title || fallback.title,
    businessType: result.businessType || fallback.businessType,
    oneLiner: result.oneLiner || fallback.oneLiner,
    problemThesis: result.problemThesis || fallback.problemThesis,
    whyNowTrigger: result.whyNowTrigger || fallback.whyNowTrigger,
    willingnessToPayProof: result.willingnessToPayProof || fallback.willingnessToPayProof,
    targetCustomer: result.targetCustomer || fallback.targetCustomer,
    proposedWedgeMvp: result.proposedWedgeMvp || fallback.proposedWedgeMvp,
    monetizationModel: result.monetizationModel || fallback.monetizationModel,
    distributionChannel: result.distributionChannel || fallback.distributionChannel,
    saturationCheck: saturationSummary,
    devilsAdvocateRisks: result.devilsAdvocateRisks?.length ? result.devilsAdvocateRisks : fallback.devilsAdvocateRisks,
    evidenceLinks: fallback.evidenceLinks,
    // The LLM may not exceed the evidence-based ceiling (e.g. no pain AND no WTP atoms → < 75)
    convictionScore: Number.isFinite(result.convictionScore)
      ? Math.round(Math.max(0, Math.min(evidenceConvictionCeiling(cluster, atoms), Number(result.convictionScore))))
      : fallback.convictionScore,
    synthesisMode: "llm",
    promptPack,
  };
}

function buildOfflineDossierPack(
  cluster: TriangulatedCluster,
  atoms: SignalAtomRecord[],
  saturationSummary: string,
  promptPack: string,
): Omit<OpportunityDossier, "id" | "createdAt"> {
  const painAtoms = atoms.filter((a) => a.signalVector === "pain_friction");
  const wtpAtoms = atoms.filter((a) => a.signalVector === "willingness_to_pay");
  const triggerAtoms = atoms.filter((a) => a.signalVector === "timing_trigger");
  const enablerAtoms = atoms.filter((a) => a.signalVector === "capability_enabler");

  const primaryIndustry = cluster.industries[0] || "Cross-Industry";
  const topModelFit = atoms[0]?.businessModelFit || "Vertical SaaS / Productized Service";
  const personas = [...new Set(atoms.map((a) => a.personaIcp))].slice(0, 2).join(" & ");
  const sources = [...new Set(atoms.map((a) => a.source))];

  const problemThesis =
    painAtoms.length > 0
      ? painAtoms
          .slice(0, 3)
          .map((a) => `• ${truncate(a.summary, 140)}`)
          .join(" ")
      : `Converging operational pressure in ${primaryIndustry} around ${cluster.topKeywords.slice(0, 4).join(", ")}, surfaced across ${cluster.pillarCount} independent data pillars.`;

  const whyNowTrigger =
    triggerAtoms.length > 0
      ? triggerAtoms
          .slice(0, 2)
          .map((a) => truncate(a.summary, 135))
          .join(" | ")
      : enablerAtoms.length > 0
        ? `Capability unlock: ${truncate(enablerAtoms[0].summary, 145)}`
        : `Simultaneous uptick across ${sources.join(", ")}.`;

  const wtpProof =
    wtpAtoms.length > 0
      ? wtpAtoms
          .slice(0, 2)
          .map((a) => truncate(a.summary, 135))
          .join(" | ")
      : `Indirect spend inferred via ${cluster.atomCount} active threads in ${primaryIndustry}; validate willingness-to-pay directly with 10 target buyers before building.`;

  const conviction = computeOfflineConviction(cluster, atoms);

  return {
    clusterId: cluster.id,
    title: cluster.title,
    businessType: topModelFit,
    oneLiner: `Multi-pillar convergence (${cluster.pillarCount} pillars, ${cluster.vectorCount} vectors) in ${primaryIndustry} around ${cluster.topKeywords.slice(0, 3).join(", ")}.`,
    problemThesis,
    whyNowTrigger,
    willingnessToPayProof: wtpProof,
    targetCustomer: personas || `Operators & buyers in ${primaryIndustry}`,
    proposedWedgeMvp: `Run the attached Prompt Pack in any LLM (or configure GEMINI_API_KEY / OPENROUTER_API_KEY / Ollama for auto-synthesis) to generate 3 specific 2-week wedge MVPs grounded in these ${atoms.length} live receipts.`,
    monetizationModel: `${topModelFit} — validate pricing anchor from WTP evidence above`,
    distributionChannel: `Direct outreach & community launch across signal origins: ${sources.join(", ")}`,
    saturationCheck: saturationSummary,
    devilsAdvocateRisks: [
      wtpAtoms.length === 0 ? "No direct spend/hiring/contract atom in this cluster yet — verify budget holder before building." : "Incumbents already capture budget here; winning requires a 10x narrower wedge or switching catalyst.",
      painAtoms.length === 0 ? "Needs verbatim customer pain interviews to confirm urgency beyond macro/funding noise." : "Pain may be vocal online but low-ACV unless tied to compliance, revenue, or labor savings.",
      "Distribution risk: verify you can reach the first 50 buyers cheaply via the exact communities surfaced above.",
    ],
    evidenceLinks: atoms.slice(0, 10).map((a) => ({
      title: truncate(a.summary, 110),
      url: a.sourceUrl,
      pillar: a.pillar,
      vector: a.signalVector,
    })),
    convictionScore: conviction,
    synthesisMode: "dossier_pack",
    promptPack,
  };
}

/**
 * Evidence ceiling for conviction. 80+ requires genuine convergence:
 * - no pain_friction AND no willingness_to_pay atoms → max 72
 * - missing one of the two → max 82
 * - only 2 atoms → max 66; single source → max 70
 */
export function evidenceConvictionCeiling(cluster: TriangulatedCluster, atoms: SignalAtomRecord[]): number {
  const hasPain = atoms.some((a) => a.signalVector === "pain_friction");
  const hasWtp = atoms.some((a) => a.signalVector === "willingness_to_pay");
  const atomCount = Math.max(atoms.length, 0);
  const sources = new Set(atoms.map((a) => a.source)).size;
  let ceiling = 92;
  if (!hasPain && !hasWtp) ceiling = Math.min(ceiling, 72);
  else if (!hasPain || !hasWtp) ceiling = Math.min(ceiling, 82);
  if (atomCount <= 2) ceiling = Math.min(ceiling, 66);
  if (sources <= 1) ceiling = Math.min(ceiling, 70);
  if (cluster.pillarCount <= 1) ceiling = Math.min(ceiling, 68);
  return ceiling;
}

/**
 * Calibrated offline conviction (0-100). Rewards orthogonal pillars/vectors and Pain × WTP overlap,
 * penalizes thin clusters and single-vector saturation (e.g. 8 hiring ads and nothing else).
 */
export function computeOfflineConviction(cluster: TriangulatedCluster, atoms: SignalAtomRecord[]): number {
  const n = Math.max(1, atoms.length);
  const vectorCounts = new Map<string, number>();
  for (const a of atoms) vectorCounts.set(a.signalVector, (vectorCounts.get(a.signalVector) ?? 0) + 1);
  const hasPain = (vectorCounts.get("pain_friction") ?? 0) > 0;
  const hasWtp = (vectorCounts.get("willingness_to_pay") ?? 0) > 0;
  const hasTrigger = (vectorCounts.get("timing_trigger") ?? 0) > 0;
  const dominantShare = Math.max(...vectorCounts.values()) / n;
  const distinctSources = new Set(atoms.map((a) => a.source)).size;
  const avgUrgency = atoms.reduce((s, a) => s + a.urgencyScore, 0) / n;

  let score =
    18 +
    Math.min(4, cluster.pillarCount) * 9 +
    Math.min(4, vectorCounts.size) * 7 +
    Math.min(10, atoms.length * 1.25) +
    Math.min(3, distinctSources) * 2 +
    (avgUrgency - 3) * 2;
  if (hasPain && hasWtp) score += 12;
  if (hasTrigger && (hasPain || hasWtp)) score += 4;

  if (atoms.length <= 2) score -= 10;
  if (atoms.length >= 4 && dominantShare >= 0.8) score -= 8; // single-vector saturation
  else if (dominantShare >= 0.65) score -= 4;

  return Math.round(Math.max(5, Math.min(evidenceConvictionCeiling(cluster, atoms), score)));
}

export function buildPromptPack(
  cluster: TriangulatedCluster,
  atoms: SignalAtomRecord[],
  saturationSummary: string,
): string {
  const evidenceLines = atoms.slice(0, 12).map((a, idx) => {
    const pLabel = PILLAR_META[a.pillar]?.shortLabel || a.pillar;
    return `${idx + 1}. [${pLabel} | ${a.signalVector} | urgency ${a.urgencyScore}/5 | ${a.source}]
   - Summary: ${a.summary}
   - Evidence: "${a.quoteEvidence}"
   - Persona: ${a.personaIcp} | Incumbent/Entity: ${a.incumbentOrTool}
   - URL: ${a.sourceUrl}`;
  });

  return `# Dynamic Context Evidence Pack: ${cluster.title}

## Triangulation Snapshot
- **Triangulation Score:** ${cluster.triangulationScore}
- **Industries:** ${cluster.industries.join(", ")}
- **Converging Pillars (${cluster.pillarCount}):** ${cluster.pillars.map((p) => PILLAR_META[p]?.label || p).join(", ")}
- **Converging Vectors (${cluster.vectorCount}):** ${cluster.vectors.join(", ")}
- **Core Keywords:** ${cluster.topKeywords.join(", ")}
- **Saturation Check:** ${saturationSummary}

## Live Verbatim Evidence (${atoms.length} signals)
${evidenceLines.join("\n\n")}

## Task for AI Strategist
Based strictly on the live multi-pillar context above (NOT generic startup tropes), propose the sharpest, highest-leverage business or product wedge — software, physical product, local service, compliance tool, marketplace, devtool, or productized service. Specify:
1. Exact ICP & painful workflow with citations to the evidence above
2. Why NOW (specific catalyst or capability shift)
3. Exact 2-week wedge MVP & pricing model
4. Where to get the first 50 paying customers
5. Brutal Devil's Advocate reasons this could fail`;
}
