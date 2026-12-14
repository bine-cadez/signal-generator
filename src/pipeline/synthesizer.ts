import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import { budgetRemaining, LlmBudgetExceededError, type LlmClient } from "../llm/provider.js";
import {
  PILLAR_META,
  type AlternativeWedge,
  type IdeaLens,
  type MarketState,
  type OpportunityDossier,
  type OpportunityScorecard,
  type OpportunityStatus,
  type SignalAtomRecord,
  type TriangulatedCluster,
  type ValidationStep,
} from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { concreteTokens, slugify, truncate } from "../utils/text.js";

const LLM_SYNTH_CONCURRENCY = 2;
const QUARANTINE_SCORE_FLOOR = 56;

export interface SynthesizeOptions {
  topClusters?: number;
  forceDossierPack?: boolean;
  /** Optional separate adversarial critic LLM client (defaults to the main synthesis client). */
  criticLlm?: LlmClient;
  /** Synthesize only this slice of top clusters (used by durable Cloudflare Workflow steps). */
  clusterOffset?: number;
  clusterCount?: number;
  /** Whether to wipe existing non-pinned opportunities before saving (default false: longitudinal upsert). */
  replaceExisting?: boolean;
  /** Skip cached-hash shortcut and force fresh LLM synthesis. */
  forceRegenerate?: boolean;
}

export interface SynthesizeResult {
  opportunities: OpportunityDossier[];
  mode: "llm" | "dossier_pack" | "mixed";
  llmCount: number;
  cachedCount: number;
  quarantinedCount: number;
  /** Clusters that fell back to the offline dossier pack although LLM synthesis was requested. */
  fallbackCount: number;
  warnings: string[];
}

interface MarketLandscapeResult {
  summary: string;
  marketState: MarketState;
  namedCompetitors: string[];
}

/** Compute a stable longitudinal identity key for a cluster so opportunities persist & track momentum across runs. */
export function buildOpportunityKey(cluster: TriangulatedCluster, atoms: SignalAtomRecord[]): string {
  const incCounts = new Map<string, number>();
  for (const a of atoms) {
    const inc = (a.incumbentOrTool || "").trim().toLowerCase();
    if (inc && inc !== "none" && inc !== "n/a" && inc !== "unknown") {
      incCounts.set(inc, (incCounts.get(inc) ?? 0) + 1);
    }
  }
  const topInc = [...incCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const coreKws = cluster.topKeywords
    .flatMap((k) => [...concreteTokens(k)])
    .filter((t, idx, arr) => arr.indexOf(t) === idx)
    .slice(0, 3);
  const rawKey = [topInc, ...coreKws].filter(Boolean).join("-") || cluster.slug;
  return slugify(rawKey).slice(0, 60);
}

/** Backwards-compatible wrapper returning only the saved visible dossiers. */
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
  const criticLlm = options.criticLlm ?? llm;
  const result: SynthesizeResult = {
    opportunities: [],
    mode: useLlm ? "llm" : "dossier_pack",
    llmCount: 0,
    cachedCount: 0,
    quarantinedCount: 0,
    fallbackCount: 0,
    warnings: [],
  };
  const allClusters = await repo.listClusters(options.topClusters ?? 12, true);
  const start = options.clusterOffset ?? 0;
  const end = options.clusterCount !== undefined ? start + options.clusterCount : allClusters.length;
  const clusters = allClusters.slice(start, end);
  if (clusters.length === 0) return result;

  const [saturationAtoms, ideaLens, dismissedFeedback] = await Promise.all([
    repo.listSignalAtoms({ vector: "market_saturation", limit: 150 }),
    repo.getIdeaLens(),
    repo.listDismissedFeedback(12),
  ]);

  const eligible = clusters.filter((c) => (c.atoms?.length ?? 0) > 0);
  const keys = eligible.map((c) => buildOpportunityKey(c, c.atoms ?? []));
  const existingMap = await repo.listOpportunitiesByKeys(keys);

  let budgetExhausted = false;
  let budgetWarned = false;
  const toSave: Array<Omit<OpportunityDossier, "id" | "createdAt">> = [];

  const processed = await mapWithConcurrency(
    eligible,
    useLlm ? LLM_SYNTH_CONCURRENCY : 4,
    async (cluster, idx): Promise<Omit<OpportunityDossier, "id" | "createdAt"> | null> => {
      const atoms = cluster.atoms ?? [];
      const opportunityKey = keys[idx];
      const existing = existingMap.get(opportunityKey);

      // Smart delta caching: reuse existing LLM synthesis when the cluster evidence hash hasn't changed
      const wantsLlm = useLlm && !budgetExhausted;
      if (
        !options.forceRegenerate &&
        !options.replaceExisting &&
        existing &&
        existing.clusterHash &&
        cluster.clusterHash &&
        existing.clusterHash === cluster.clusterHash &&
        (!wantsLlm || existing.synthesisMode === "llm")
      ) {
        const refreshedLinks = buildEvidenceLinks(atoms);
        await repo.touchOpportunity(opportunityKey, cluster.id, refreshedLinks);
        result.cachedCount++;
        if (existing.synthesisMode === "llm") result.llmCount++;
        return null;
      }

      // Don't burn LLM calls regenerating an opportunity the user explicitly dismissed unless evidence doubled
      if (
        !options.forceRegenerate &&
        existing &&
        existing.status === "dismissed" &&
        atoms.length < Math.max(4, existing.evidenceLinks.length * 2)
      ) {
        await repo.touchOpportunity(opportunityKey, cluster.id);
        result.cachedCount++;
        return null;
      }

      const landscape = await runMarketLandscapeCheck(config, cluster, atoms, saturationAtoms);
      const promptPack = buildPromptPack(cluster, atoms, landscape, ideaLens, dismissedFeedback);

      if (useLlm && !budgetExhausted) {
        try {
          const synthesized = await synthesizeAndCritiqueWithLlm(
            cluster,
            atoms,
            opportunityKey,
            landscape,
            promptPack,
            ideaLens,
            llm,
            criticLlm,
          );
          result.llmCount++;
          if (synthesized.status === "quarantined") result.quarantinedCount++;
          return synthesized;
        } catch (error) {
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
      const offline = buildOfflineDossierPack(cluster, atoms, opportunityKey, landscape, promptPack);
      if (offline.status === "quarantined") result.quarantinedCount++;
      return offline;
    },
  );

  for (const item of processed) {
    if (item) toSave.push(item);
  }

  if (useLlm && result.fallbackCount > 0) {
    result.mode = result.llmCount > 0 ? "mixed" : "dossier_pack";
  }

  if (toSave.length > 0) {
    result.opportunities = await repo.saveOpportunities(toSave, options.replaceExisting ?? false);
  } else {
    result.opportunities = await repo.listOpportunities({ limit: 50, status: "visible" });
  }
  return result;
}

async function runMarketLandscapeCheck(
  config: AppConfig,
  cluster: TriangulatedCluster,
  atoms: SignalAtomRecord[],
  saturationAtoms: SignalAtomRecord[],
): Promise<MarketLandscapeResult> {
  const clusterTokens = new Set(
    cluster.topKeywords.flatMap((k) => [...concreteTokens(k)]),
  );
  const localMatches = saturationAtoms
    .filter((a) => {
      const atomToks = concreteTokens(`${a.summary} ${a.keywords.join(" ")} ${a.incumbentOrTool}`);
      let hits = 0;
      for (const t of clusterTokens) {
        if (atomToks.has(t)) hits++;
      }
      return hits >= 2;
    })
    .slice(0, 4);

  // Extract named established incumbents directly from the cluster's pain/review/pricing atoms
  const namedCompetitors = new Set<string>();
  for (const a of atoms) {
    const inc = (a.incumbentOrTool || "").trim();
    if (inc && !/^(none|n\/a|unknown)$/i.test(inc)) {
      namedCompetitors.add(inc);
    }
  }
  for (const m of localMatches) {
    const clean = m.summary.split(":")[0]?.trim();
    if (clean && clean.length <= 40) namedCompetitors.add(clean);
  }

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

  let liveSerpCount = 0;
  // Optional ~$0.001/query Serper live competition & graveyard verification (2,500 free queries on signup!)
  if (config.serperApiKey) {
    try {
      const q = `${cluster.industries[0] || ""} ${cluster.topKeywords.slice(0, 3).join(" ")} software OR tool OR pricing`;
      const res = await fetchJson<{ organic?: Array<{ title: string; link: string; snippet?: string }> }>(
        "https://google.serper.dev/search",
        {
          method: "POST",
          headers: { "X-API-KEY": config.serperApiKey, "Content-Type": "application/json" },
          body: JSON.stringify({ q, num: 5 }),
        },
      );
      const topResults = (res.organic ?? []).slice(0, 4);
      liveSerpCount = topResults.length;
      if (topResults.length) {
        notes.push(`Live SERP incumbents: ${topResults.map((o) => truncate(o.title, 48)).join(" | ")}.`);
        for (const r of topResults.slice(0, 3)) {
          const brand = r.title.split(/\s[-|–—:]\s/)[0]?.trim();
          if (brand && brand.length >= 2 && brand.length <= 36) namedCompetitors.add(brand);
        }
      }
    } catch (error) {
      console.warn(`[synthesize] Serper saturation check failed: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
    }
  }

  // Classify honestly: active broken incumbents = strong WTP validation (incumbent_gap), NOT bad saturation!
  const hasReviewOrPainIncumbent = atoms.some(
    (a) =>
      (a.pillar === "2_review_mining" || a.signalVector === "pain_friction") &&
      a.incumbentOrTool &&
      !/^(none|n\/a|unknown)$/i.test(a.incumbentOrTool),
  );

  let marketState: MarketState = "open_wedge";
  if (localMatches.length >= 3) {
    marketState = "crowded_clones";
  } else if (hasReviewOrPainIncumbent || namedCompetitors.size >= 2 || liveSerpCount >= 3) {
    marketState = "incumbent_gap";
  }

  return {
    summary: notes.join(" "),
    marketState,
    namedCompetitors: [...namedCompetitors].slice(0, 6),
  };
}

async function synthesizeAndCritiqueWithLlm(
  cluster: TriangulatedCluster,
  atoms: SignalAtomRecord[],
  opportunityKey: string,
  landscape: MarketLandscapeResult,
  promptPack: string,
  ideaLens: IdeaLens,
  synthLlm: LlmClient,
  criticLlm: LlmClient,
): Promise<Omit<OpportunityDossier, "id" | "createdAt">> {
  // Stage 4A: Divergent 3-Wedge Generation (breaks LLM homogenization!)
  const generatorSystemPrompt = `You are a ruthless, evidence-grounded product strategist for solo builders and indie founders.
You are given LIVE triangulated signals across independent data pillars, plus the founder's Idea Lens.

CRITICAL RULES:
1. NEVER output generic AI slop ("AI-powered all-in-one platform", "generic CRM", "habit tracker", "AI wrapper").
2. FIRST brainstorm 3 STRUCTURALLY DIFFERENT wedges in "alternativeWedges" (e.g., (a) narrow ecosystem plugin/micro-SaaS, (b) automated monitoring/audit/alerting tool, (c) concierge/productized service), then promote the SHARPEST, highest-WTP, fastest-to-ship wedge into the main dossier fields.
3. Anchor every claim in the supplied evidence URLs and verbatim quotes. NEVER fabricate pain if signals are mismatched.
4. Respect the founder's Idea Lens (solo feasibility, MVP timeline <= ${ideaLens.maxMvpWeeks} weeks, price band ${ideaLens.targetPriceBand}, avoid excluded domains).
5. In "validationPlan", give 3 concrete 48-hour Mom Test steps citing the EXACT communities/threads from the evidence.

Return strict JSON:
{
  "title": "Crisp specific product/business name + concrete wedge",
  "businessType": "e.g. B2B Micro-SaaS | Ecosystem Plugin | DevTool | Data / Monitoring | Productized Service | Compliance Tool | Local SMB Tool",
  "oneLiner": "1 sharp sentence stating who it serves and what measurable outcome it delivers",
  "problemThesis": "2-3 sentences synthesizing the exact recurring friction backed by evidence URLs",
  "whyNowTrigger": "Specific recent catalyst from the signals (price hike, broken update, adoption surge, rule deadline, new enabler)",
  "willingnessToPayProof": "Concrete evidence buyers already spend money or labor here",
  "targetCustomer": "Exact reachable buyer persona (role, company size, budget authority)",
  "proposedWedgeMvp": "Narrowest shippable V1 buildable in 2-${ideaLens.maxMvpWeeks} weeks to land first 10 paying customers",
  "monetizationModel": "Exact pricing structure & realistic price point matching the buyer's ROI",
  "distributionChannel": "Exact watering holes/threads/marketplaces to reach the first 50 buyers directly",
  "namedCompetitors": ["up to 5 real existing competitors or broken incumbents"],
  "alternativeWedges": [
    { "title": "Runner-up wedge 1", "businessType": "...", "angle": "1 sentence why this differs", "mvp": "1 sentence V1" },
    { "title": "Runner-up wedge 2", "businessType": "...", "angle": "1 sentence why this differs", "mvp": "1 sentence V1" }
  ],
  "validationPlan": [
    { "step": "Concrete action in first 48h", "channel": "Exact community/thread/URL", "goal": "Pass/fail criterion" }
  ],
  "devilsAdvocateRisks": ["3 brutal, specific reasons this could fail or be killed by incumbents"],
  "convictionScore": 0-100
}`;

  const draft = await synthLlm.completeJson<{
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
    namedCompetitors?: string[];
    alternativeWedges?: AlternativeWedge[];
    validationPlan?: ValidationStep[];
    devilsAdvocateRisks?: string[];
    convictionScore?: number;
  }>(generatorSystemPrompt, promptPack, 2800);

  const fallback = buildOfflineDossierPack(cluster, atoms, opportunityKey, landscape, promptPack);

  const mergedCompetitors = [
    ...new Set([
      ...(draft.namedCompetitors ?? []).filter((c) => typeof c === "string" && c.trim().length > 1),
      ...landscape.namedCompetitors,
    ]),
  ].slice(0, 6);

  const candidateTitle = draft.title || fallback.title;
  const candidateBusinessType = draft.businessType || fallback.businessType;
  const candidateOneLiner = draft.oneLiner || fallback.oneLiner;
  const candidateThesis = draft.problemThesis || fallback.problemThesis;
  const candidateWhyNow = draft.whyNowTrigger || fallback.whyNowTrigger;
  const candidateWtp = draft.willingnessToPayProof || fallback.willingnessToPayProof;
  const candidateCustomer = draft.targetCustomer || fallback.targetCustomer;
  const candidateMvp = draft.proposedWedgeMvp || fallback.proposedWedgeMvp;
  const candidateMonetization = draft.monetizationModel || fallback.monetizationModel;
  const candidateDistribution = draft.distributionChannel || fallback.distributionChannel;
  let risks = draft.devilsAdvocateRisks?.length ? draft.devilsAdvocateRisks : fallback.devilsAdvocateRisks;

  // Stage 4C: Independent Adversarial Critic & YC Tarpit / MicroConf 6-Axis Scorecard
  let scorecard: OpportunityScorecard = fallback.scorecard!;
  let tarpitCheck = fallback.tarpitCheck || "Passed heuristic checks.";
  let status: OpportunityStatus = "active";
  let quarantineReason: string | null = null;
  let rawScore = Number.isFinite(draft.convictionScore) ? Number(draft.convictionScore) : fallback.convictionScore;

  if (criticLlm.enabled && budgetRemaining(criticLlm.budget) >= 1) {
    try {
      const criticSystemPrompt = `You are a ruthless Y Combinator partner & MicroConf bootstrapper auditing a proposed startup opportunity.
Your job is to PROTECT the founder from wasting months on weak ideas, tarpits, or hallucinated evidence mashups.
Be skeptical and brutally honest — DO NOT flatter or inflate scores.

Score 6 independent axes from 0 to 10:
- painSeverity (0-10): Daily/weekly hair-on-fire pain (8-10) vs mild vitamin or invented pain (0-4)
- wtpProof (0-10): Verifiable budget/spend/labor already moving (8-10) vs hobbyists expecting free tools (0-4)
- timingCatalyst (0-10): Concrete "What changed recently?" trigger (8-10) vs timeless static wish (0-4)
- soloFit (0-10): Fits founder's Idea Lens (solo-buildable in <= ${ideaLens.maxMvpWeeks}w, realistic sales cycle, avoids excluded domains)
- distributionClarity (0-10): Can reach first 50 buyers directly in the cited watering holes (8-10) vs vague ads/SEO (0-4)
- antiTarpit (0-10): Passes YC Tarpit test (single-player utility, survives native incumbent toggles, not a 2-sided cold start or dead-startup graveyard)

Set "isCoherentEvidence": false if the underlying signals are unrelated mashups (e.g., different countries' regulations or random showcase + random LLM).
Set "tarpitVerdict": "fail" if it's a classic tarpit, hobbyist non-buyer market, or unbuildable for the founder's lens.

Return strict JSON:
{
  "isCoherentEvidence": true | false,
  "tarpitVerdict": "pass" | "warning" | "fail",
  "tarpitCheck": "1 crisp sentence stating why it passes or fails the YC Tarpit / Graveyard test",
  "scorecard": {
    "painSeverity": 0-10,
    "wtpProof": 0-10,
    "timingCatalyst": 0-10,
    "soloFit": 0-10,
    "distributionClarity": 0-10,
    "antiTarpit": 0-10
  },
  "refinedRisks": ["up to 3 sharpest failure risks"],
  "quarantineReason": "concise reason if this idea should be quarantined/rejected, else null"
}`;

      const criticUserPrompt = JSON.stringify({
        ideaLens,
        clusterCoherence: cluster.coherenceScore ?? 4.0,
        marketState: landscape.marketState,
        namedCompetitors: mergedCompetitors,
        proposedIdea: {
          title: candidateTitle,
          businessType: candidateBusinessType,
          oneLiner: candidateOneLiner,
          problemThesis: candidateThesis,
          whyNowTrigger: candidateWhyNow,
          willingnessToPayProof: candidateWtp,
          targetCustomer: candidateCustomer,
          proposedWedgeMvp: candidateMvp,
          monetizationModel: candidateMonetization,
          distributionChannel: candidateDistribution,
        },
        evidenceSample: atoms.slice(0, 8).map((a) => ({
          source: a.source,
          vector: a.signalVector,
          buyerType: a.buyerType,
          frequency: a.painFrequency,
          jurisdiction: a.jurisdiction,
          summary: a.summary,
          quote: truncate(a.quoteEvidence, 160),
        })),
      });

      const critique = await criticLlm.completeJson<{
        isCoherentEvidence?: boolean;
        tarpitVerdict?: "pass" | "warning" | "fail";
        tarpitCheck?: string;
        scorecard?: Partial<OpportunityScorecard>;
        refinedRisks?: string[];
        quarantineReason?: string | null;
      }>(criticSystemPrompt, criticUserPrompt, 1200);

      if (critique.scorecard) {
        scorecard = normalizeScorecard(critique.scorecard, fallback.scorecard!);
        rawScore = scorecardToConviction(scorecard);
      }
      if (critique.tarpitCheck) {
        tarpitCheck = truncate(critique.tarpitCheck.trim(), 240);
      }
      if (critique.refinedRisks?.length) {
        risks = critique.refinedRisks.slice(0, 4).map((r) => truncate(String(r), 260));
      }

      const incoherent = critique.isCoherentEvidence === false;
      const failedTarpit = critique.tarpitVerdict === "fail";
      if (incoherent || failedTarpit) {
        rawScore = Math.min(rawScore, 48);
        status = "quarantined";
        quarantineReason =
          critique.quarantineReason ||
          (incoherent
            ? "Critic rejected: evidence signals do not form a coherent single problem."
            : `Failed YC Tarpit check: ${tarpitCheck}`);
      } else if (rawScore < QUARANTINE_SCORE_FLOOR || critique.quarantineReason) {
        status = "quarantined";
        quarantineReason =
          critique.quarantineReason ||
          `Below conviction floor (${Math.round(rawScore)} < ${QUARANTINE_SCORE_FLOOR}).`;
      }
    } catch (error) {
      // Critic failure never loses the synthesized dossier; fall back cleanly to calibrated score
      console.warn(
        `[synthesize] Critic pass skipped for cluster #${cluster.id}: ${
          error instanceof Error ? error.message.slice(0, 150) : String(error)
        }`,
      );
    }
  }

  const ceiling = evidenceConvictionCeiling(cluster, atoms);
  const convictionScore = Math.round(Math.max(0, Math.min(ceiling, rawScore)));
  if (status === "active" && (convictionScore < QUARANTINE_SCORE_FLOOR || (cluster.coherenceScore ?? 4) < 2.6)) {
    status = "quarantined";
    quarantineReason =
      (cluster.coherenceScore ?? 4) < 2.6
        ? `Low cluster coherence (${cluster.coherenceScore}/5).`
        : `Evidence-capped conviction (${convictionScore}/100) below quality bar (${QUARANTINE_SCORE_FLOOR}).`;
  }

  return {
    clusterId: cluster.id,
    opportunityKey,
    title: candidateTitle,
    businessType: candidateBusinessType,
    oneLiner: candidateOneLiner,
    problemThesis: candidateThesis,
    whyNowTrigger: candidateWhyNow,
    willingnessToPayProof: candidateWtp,
    targetCustomer: candidateCustomer,
    proposedWedgeMvp: candidateMvp,
    monetizationModel: candidateMonetization,
    distributionChannel: candidateDistribution,
    saturationCheck: landscape.summary,
    marketState: landscape.marketState,
    namedCompetitors: mergedCompetitors,
    devilsAdvocateRisks: risks,
    evidenceLinks: buildEvidenceLinks(atoms),
    convictionScore,
    scorecard,
    tarpitCheck,
    alternativeWedges: sanitizeAlternativeWedges(draft.alternativeWedges),
    validationPlan: sanitizeValidationPlan(draft.validationPlan, fallback.validationPlan!),
    status,
    quarantineReason,
    synthesisMode: "llm",
    promptPack,
    clusterHash: cluster.clusterHash ?? null,
  };
}

function buildOfflineDossierPack(
  cluster: TriangulatedCluster,
  atoms: SignalAtomRecord[],
  opportunityKey: string,
  landscape: MarketLandscapeResult,
  promptPack: string,
): Omit<OpportunityDossier, "id" | "createdAt"> {
  const painAtoms = atoms.filter((a) => a.signalVector === "pain_friction");
  const wtpAtoms = atoms.filter((a) => a.signalVector === "willingness_to_pay");
  const triggerAtoms = atoms.filter((a) => a.signalVector === "timing_trigger");
  const enablerAtoms = atoms.filter((a) => a.signalVector === "capability_enabler");

  const primaryIndustry = cluster.industries[0] || "Cross-Industry";
  const topModelFit = atoms[0]?.businessModelFit || "B2B Micro-SaaS / Productized Service";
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
  const scorecard = computeOfflineScorecard(cluster, atoms, landscape);
  const onlySaturation = atoms.every((a) => a.signalVector === "market_saturation");
  const status: OpportunityStatus = onlySaturation || (cluster.coherenceScore ?? 4) < 2.5 ? "quarantined" : "active";
  const quarantineReason = onlySaturation
    ? "Saturation-only launch cluster with no direct pain or WTP signals."
    : (cluster.coherenceScore ?? 4) < 2.5
      ? `Low cluster coherence (${cluster.coherenceScore}/5).`
      : null;

  const validationPlan: ValidationStep[] = atoms.slice(0, 3).map((a, idx) => ({
    step: idx === 0
      ? `Read the original thread & DM 3 posters asking what their current workaround costs in hours/month.`
      : idx === 1
        ? `Compare complaints against ${a.incumbentOrTool !== "None" ? a.incumbentOrTool : "existing tools"} to isolate the #1 missing workflow.`
        : `Pitch a manual concierge / clickable prototype to 5 buyers before writing production code.`,
    channel: a.sourceUrl,
    goal: idx === 0 ? "Confirm recurring weekly pain" : idx === 1 ? "Verify budget & switching catalyst" : "Get 2+ pre-orders or LOIs",
  }));

  return {
    clusterId: cluster.id,
    opportunityKey,
    title: cluster.title,
    businessType: topModelFit,
    oneLiner: `Multi-pillar convergence (${cluster.pillarCount} pillars, ${cluster.vectorCount} vectors) in ${primaryIndustry} around ${cluster.topKeywords.slice(0, 3).join(", ")}.`,
    problemThesis,
    whyNowTrigger,
    willingnessToPayProof: wtpProof,
    targetCustomer: personas || `Operators & buyers in ${primaryIndustry}`,
    proposedWedgeMvp: `Run the attached Prompt Pack in any LLM (or configure OPENROUTER_API_KEY / GEMINI_API_KEY for auto-synthesis + Critic) to generate 3 specific 2-week wedge MVPs grounded in these ${atoms.length} live receipts.`,
    monetizationModel: `${topModelFit} — validate pricing anchor from WTP evidence above`,
    distributionChannel: `Direct outreach & community launch across signal origins: ${sources.join(", ")}`,
    saturationCheck: landscape.summary,
    marketState: landscape.marketState,
    namedCompetitors: landscape.namedCompetitors,
    devilsAdvocateRisks: [
      wtpAtoms.length === 0
        ? "No direct spend/hiring/contract atom in this cluster yet — verify budget holder before building."
        : "Incumbents already capture budget here; winning requires a 10x narrower wedge or switching catalyst.",
      painAtoms.length === 0
        ? "Needs verbatim customer pain interviews to confirm urgency beyond macro/funding noise."
        : "Pain may be vocal online but low-ACV unless tied to compliance, revenue, or labor savings.",
      "Distribution risk: verify you can reach the first 50 buyers cheaply via the exact communities surfaced above.",
    ],
    evidenceLinks: buildEvidenceLinks(atoms),
    convictionScore: conviction,
    scorecard,
    tarpitCheck:
      landscape.marketState === "crowded_clones"
        ? "Warning: Multiple recent PH/YC launches overlap — ensure you own a sharper workflow wedge."
        : "Offline check passed; enable LLM Critic for full YC Tarpit & Graveyard verification.",
    alternativeWedges: [],
    validationPlan,
    status,
    quarantineReason,
    synthesisMode: "dossier_pack",
    promptPack,
    clusterHash: cluster.clusterHash ?? null,
  };
}

function buildEvidenceLinks(atoms: SignalAtomRecord[]): OpportunityDossier["evidenceLinks"] {
  return atoms.slice(0, 10).map((a) => ({
    title: truncate(a.summary, 110),
    url: a.sourceUrl,
    pillar: a.pillar,
    vector: a.signalVector,
  }));
}

function clampAxis(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(10, n)) * 10) / 10 : fallback;
}

function normalizeScorecard(raw: Partial<OpportunityScorecard>, fallback: OpportunityScorecard): OpportunityScorecard {
  return {
    painSeverity: clampAxis(raw.painSeverity, fallback.painSeverity),
    wtpProof: clampAxis(raw.wtpProof, fallback.wtpProof),
    timingCatalyst: clampAxis(raw.timingCatalyst, fallback.timingCatalyst),
    soloFit: clampAxis(raw.soloFit, fallback.soloFit),
    distributionClarity: clampAxis(raw.distributionClarity, fallback.distributionClarity),
    antiTarpit: clampAxis(raw.antiTarpit, fallback.antiTarpit),
  };
}

export function scorecardToConviction(s: OpportunityScorecard): number {
  const weighted =
    s.painSeverity * 2.2 +
    s.wtpProof * 2.2 +
    s.timingCatalyst * 1.4 +
    s.soloFit * 1.4 +
    s.distributionClarity * 1.4 +
    s.antiTarpit * 1.4;
  return Math.round(Math.max(0, Math.min(100, weighted)));
}

function computeOfflineScorecard(
  cluster: TriangulatedCluster,
  atoms: SignalAtomRecord[],
  landscape: MarketLandscapeResult,
): OpportunityScorecard {
  const n = Math.max(1, atoms.length);
  const painCount = atoms.filter((a) => a.signalVector === "pain_friction").length;
  const wtpCount = atoms.filter((a) => a.signalVector === "willingness_to_pay").length;
  const triggerCount = atoms.filter((a) => a.signalVector === "timing_trigger" || a.signalVector === "capability_enabler").length;
  const avgUrg = atoms.reduce((s, a) => s + a.urgencyScore, 0) / n;
  const b2bShare = atoms.filter((a) => a.buyerType !== "consumer").length / n;
  const directSources = new Set(atoms.map((a) => a.source)).size;

  return {
    painSeverity: Math.round(Math.min(10, (painCount > 0 ? 4.5 : 2) + avgUrg * 0.9 + Math.min(1.5, painCount * 0.4)) * 10) / 10,
    wtpProof: Math.round(Math.min(10, (wtpCount > 0 ? 5.5 : 2.5) + b2bShare * 2.5 + Math.min(2, wtpCount * 0.5)) * 10) / 10,
    timingCatalyst: Math.round(Math.min(10, (triggerCount > 0 ? 5.5 : 3) + Math.min(3.5, cluster.pillarCount * 0.9)) * 10) / 10,
    soloFit: Math.round(Math.min(10, 5.5 + b2bShare * 2.5 - (atoms.some((a) => a.buyerType === "b2b_enterprise") ? 1.5 : 0)) * 10) / 10,
    distributionClarity: Math.round(Math.min(10, 4 + Math.min(4.5, directSources * 1.4)) * 10) / 10,
    antiTarpit: Math.round(Math.min(10, landscape.marketState === "crowded_clones" ? 4.5 : landscape.marketState === "incumbent_gap" ? 8 : 7) * 10) / 10,
  };
}

function sanitizeAlternativeWedges(raw: unknown): AlternativeWedge[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .slice(0, 3)
    .map((w) => ({
      title: truncate(String(w.title || "Alternative angle").trim(), 120),
      businessType: truncate(String(w.businessType || "Micro-SaaS").trim(), 60),
      angle: truncate(String(w.angle || "").trim(), 240),
      mvp: truncate(String(w.mvp || "").trim(), 240),
    }))
    .filter((w) => w.angle.length > 0);
}

function sanitizeValidationPlan(raw: unknown, fallback: ValidationStep[]): ValidationStep[] {
  if (!Array.isArray(raw) || raw.length === 0) return fallback;
  const cleaned = raw
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .slice(0, 4)
    .map((v) => ({
      step: truncate(String(v.step || "").trim(), 220),
      channel: truncate(String(v.channel || "").trim(), 160),
      goal: truncate(String(v.goal || "").trim(), 140),
    }))
    .filter((v) => v.step.length > 0);
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Evidence ceiling for conviction. 80+ requires genuine convergence:
 * - no pain_friction AND no willingness_to_pay atoms → max 72
 * - missing one of the two → max 82
 * - only 2 atoms → max 66; single source → max 70; single pillar → max 68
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
  landscape: MarketLandscapeResult | string,
  ideaLens?: IdeaLens,
  dismissed?: Array<{ title: string; businessType: string; dismissReason: string | null }>,
): string {
  const saturationSummary = typeof landscape === "string" ? landscape : landscape.summary;
  const marketState = typeof landscape === "string" ? "open_wedge" : landscape.marketState;
  const competitors = typeof landscape === "string" ? [] : landscape.namedCompetitors;

  const evidenceLines = atoms.slice(0, 12).map((a, idx) => {
    const pLabel = PILLAR_META[a.pillar]?.shortLabel || a.pillar;
    const jtbdLine = a.jobToBeDone ? `\n   - JTBD: ${a.jobToBeDone}${a.brokenConstraint ? ` | Broken: ${a.brokenConstraint}` : ""}` : "";
    const workaroundLine = a.currentWorkaround && a.currentWorkaround !== "None stated" ? `\n   - Workaround/Spend: ${a.currentWorkaround}` : "";
    return `${idx + 1}. [${pLabel} | ${a.signalVector} | urgency ${a.urgencyScore}/5 | ${a.buyerType || "b2b_smb"} | ${a.painFrequency || "weekly"} | ${a.source}]
   - Summary: ${a.summary}
   - Evidence: "${a.quoteEvidence}"${jtbdLine}${workaroundLine}
   - Persona: ${a.personaIcp} | Incumbent/Entity: ${a.incumbentOrTool} | Jurisdiction: ${a.jurisdiction || "global"}
   - URL: ${a.sourceUrl}`;
  });

  const lensBlock = ideaLens
    ? `\n## Founder Idea Lens\n- **Builder Mode:** ${ideaLens.builderMode} (target MVP ≤ ${ideaLens.maxMvpWeeks} weeks)\n- **Preferred Models:** ${ideaLens.preferredModels.join(", ")}\n- **Target Pricing:** ${ideaLens.targetPriceBand}\n- **Avoid / Excluded:** ${ideaLens.excludedDomains.join(", ") || "None"}${ideaLens.customFocus ? `\n- **Custom Focus:** ${ideaLens.customFocus}` : ""}\n`
    : "";

  const dismissedBlock =
    dismissed && dismissed.length > 0
      ? `\n## Negative Taste Memory (User Previously Dismissed — Avoid Similar Patterns)\n${dismissed
          .slice(0, 8)
          .map((d) => `- ${d.title} (${d.businessType})${d.dismissReason ? ` — Reason: ${d.dismissReason}` : ""}`)
          .join("\n")}\n`
      : "";

  return `# Dynamic Context Evidence Pack: ${cluster.title}

## Triangulation Snapshot
- **Triangulation Score:** ${cluster.triangulationScore} | **Cluster Coherence:** ${cluster.coherenceScore ?? 4}/5
- **Industries:** ${cluster.industries.join(", ")}
- **Converging Pillars (${cluster.pillarCount}):** ${cluster.pillars.map((p) => PILLAR_META[p]?.label || p).join(", ")}
- **Converging Vectors (${cluster.vectorCount}):** ${cluster.vectors.join(", ")}
- **Core Keywords:** ${cluster.topKeywords.join(", ")}
- **Market Landscape (${marketState}):** ${saturationSummary}${competitors.length ? `\n- **Named Incumbents / Competitors:** ${competitors.join(", ")}` : ""}
${lensBlock}${dismissedBlock}
## Live Verbatim Evidence (${atoms.length} signals)
${evidenceLines.join("\n\n")}

## Task for AI Strategist
Based strictly on the live multi-pillar context above (NOT generic startup tropes), propose 3 structurally distinct wedges and select the sharpest, highest-leverage business or product wedge matching the Founder Idea Lens. Specify:
1. Exact ICP & painful workflow with citations to the evidence above
2. Why NOW (specific catalyst or capability shift)
3. Exact ${ideaLens?.maxMvpWeeks ?? 4}-week wedge MVP & pricing model
4. Exact first 48-hour Mom Test validation steps & where to get the first 50 paying customers
5. Brutal Devil's Advocate & YC Tarpit check`;
}
