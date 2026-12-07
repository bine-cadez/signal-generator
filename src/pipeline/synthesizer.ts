import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import type { LlmClient } from "../llm/provider.js";
import {
  PILLAR_META,
  type OpportunityDossier,
  type SignalAtomRecord,
  type TriangulatedCluster,
} from "../types.js";
import { fetchJson } from "../utils/http.js";
import { truncate } from "../utils/text.js";

export interface SynthesizeOptions {
  topClusters?: number;
  forceDossierPack?: boolean;
}

export async function synthesizeOpportunities(
  config: AppConfig,
  repo: SignalRepository,
  llm: LlmClient,
  options: SynthesizeOptions = {},
): Promise<OpportunityDossier[]> {
  const clusters = repo.listClusters(options.topClusters ?? 10, true);
  if (clusters.length === 0) return [];

  const saturationAtoms = repo.listSignalAtoms({ vector: "market_saturation", limit: 120 });
  const useLlm = llm.enabled && !options.forceDossierPack;
  const dossiers: Array<Omit<OpportunityDossier, "id" | "createdAt">> = [];

  for (const cluster of clusters) {
    const atoms = cluster.atoms ?? [];
    if (atoms.length === 0) continue;

    const saturationSummary = await runSaturationCheck(config, cluster, saturationAtoms);
    const promptPack = buildPromptPack(cluster, atoms, saturationSummary);

    if (useLlm) {
      try {
        const synthesized = await synthesizeWithLlm(cluster, atoms, saturationSummary, promptPack, llm);
        dossiers.push(synthesized);
        continue;
      } catch {
        // Cleanly fall back to rich evidence dossier pack on LLM timeout/error
      }
    }

    dossiers.push(buildOfflineDossierPack(cluster, atoms, saturationSummary, promptPack));
  }

  return repo.saveOpportunities(dossiers, true);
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
    } catch {
      // Optional check; ignore errors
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
    convictionScore: Number.isFinite(result.convictionScore)
      ? Math.max(0, Math.min(100, Number(result.convictionScore)))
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

  const conviction = Math.min(
    94,
    Math.round(
      28 +
        cluster.pillarCount * 12 +
        cluster.vectorCount * 10 +
        Math.min(18, cluster.atomCount * 2) +
        (painAtoms.length > 0 && wtpAtoms.length > 0 ? 10 : 0),
    ),
  );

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
