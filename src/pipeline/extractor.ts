import type { SignalRepository } from "../db/repository.js";
import type { LlmClient } from "../llm/provider.js";
import type { RawItemRecord, SignalAtomInput, SignalVector } from "../types.js";
import { classifyIndustry, extractKeywords, truncate } from "../utils/text.js";

const PAIN_CUES =
  /\b(wish there was|is there a tool|alternative to|switched away|hate|broken|nightmare|manual|spreadsheet|excel|terrible|worst|scam|bug|crash|refund|slow|unresolved|complaint|recall|defect|overpriced|price hike|backlash|frustrat)\b/gi;
const WTP_CUES =
  /\b(\$\d|pricing|budget|award|contract|salary|compensation|hiring|installs|revenue|enterprise|subscription|paid|willing to pay|invoice|procurement|rfp|grant|permit|cost)\b/gi;
const TRIGGER_CUES =
  /\b(new rule|regulation|mandate|deadline|tariff|shortage|price hike|shutting down|sunsetting|deprecated|recall|raises|form d|breakout|trending|spike|effective date|class i|lawsuit|change detected)\b/gi;
const ENABLER_CUES =
  /\b(open-weights|model|arxiv|paper|citations|grant|sbir|sdk|mcp|library|framework|api|breakthrough|released|agent|multimodal|robotics|llm)\b/gi;

const KNOWN_INCUMBENTS = [
  "QuickBooks", "Salesforce", "Shopify", "Stripe", "Excel", "Jira", "Notion", "Slack", "HubSpot",
  "WordPress", "WooCommerce", "Figma", "Adobe", "AWS", "Vercel", "SAP", "Oracle", "Workday",
  "NetSuite", "Zendesk", "ServiceNow", "DocuSign", "Airtable", "Zapier", "n8n", "Obsidian",
  "Home Assistant", "Blender", "Ford", "Tesla", "Toyota", "Tinder", "Steam", "Amazon", "Meta",
  "Google", "Microsoft", "Apple", "Equifax", "Experian", "TransUnion", "Wells Fargo", "Chase",
];

export interface ExtractOptions {
  batchLimit?: number;
  forceHeuristic?: boolean;
}

export async function extractSignals(
  repo: SignalRepository,
  llm: LlmClient,
  options: ExtractOptions = {},
): Promise<{ processed: number; extracted: number; mode: "llm" | "heuristic" }> {
  const rawItems = repo.getUnprocessedRawItems(options.batchLimit ?? 1000);
  if (rawItems.length === 0) {
    return { processed: 0, extracted: 0, mode: llm.enabled && !options.forceHeuristic ? "llm" : "heuristic" };
  }

  const useLlm = llm.enabled && !options.forceHeuristic;
  const atoms: SignalAtomInput[] = [];

  if (useLlm) {
    // Batch 12 items per LLM call to keep token cost minimal
    const batchSize = 12;
    for (let i = 0; i < rawItems.length; i += batchSize) {
      const slice = rawItems.slice(i, i + batchSize);
      try {
        const llmAtoms = await extractBatchWithLlm(slice, llm);
        atoms.push(...llmAtoms);
      } catch {
        // Never lose items if an LLM rate limit hits; fall back cleanly to heuristic
        atoms.push(...slice.map(extractHeuristicAtom));
      }
    }
  } else {
    for (const item of rawItems) {
      atoms.push(extractHeuristicAtom(item));
    }
  }

  const saved = repo.upsertSignalAtoms(atoms);
  repo.markRawItemsProcessed(rawItems.map((r) => r.id));

  return {
    processed: rawItems.length,
    extracted: saved,
    mode: useLlm ? "llm" : "heuristic",
  };
}

async function extractBatchWithLlm(items: RawItemRecord[], llm: LlmClient): Promise<SignalAtomInput[]> {
  const systemPrompt = `You extract atomic business-opportunity signals from noisy real-world data across ALL business types (B2B SaaS, local services, physical goods, healthcare, fintech, trades, e-commerce, hardware, govcon, creator tools, etc.).
For each input item, return JSON: { "atoms": [ { "rawItemId": number, "signalVector": "pain_friction"|"willingness_to_pay"|"timing_trigger"|"capability_enabler"|"market_saturation", "summary": "1 crisp sentence stating the underlying problem, shift, or spend signal", "quoteEvidence": "short verbatim excerpt from the item", "personaIcp": "specific buyer/user role", "industry": "concise industry name", "businessModelFit": "e.g. Vertical SaaS, Local Service, Physical Product, RegTech, DevTool, Marketplace", "incumbentOrTool": "named company/tool/agency or 'None'", "keywords": ["3 to 6 concrete lowercase domain keywords"], "urgencyScore": 1-5 } ] }.`;

  const payload = items.map((item) => ({
    rawItemId: item.id,
    source: item.source,
    pillar: item.pillar,
    defaultVectors: item.defaultVectors,
    title: truncate(item.title, 180),
    body: truncate(item.body, 550),
    industryHint: item.industryHint,
  }));

  const res = await llm.completeJson<{
    atoms?: Array<{
      rawItemId: number;
      signalVector?: SignalVector;
      summary?: string;
      quoteEvidence?: string;
      personaIcp?: string;
      industry?: string;
      businessModelFit?: string;
      incumbentOrTool?: string;
      keywords?: string[];
      urgencyScore?: number;
    }>;
  }>(systemPrompt, JSON.stringify({ items: payload }), 3000);

  const byId = new Map(items.map((x) => [x.id, x]));
  const result: SignalAtomInput[] = [];
  const handled = new Set<number>();

  for (const a of res.atoms ?? []) {
    const raw = byId.get(a.rawItemId);
    if (!raw) continue;
    handled.add(raw.id);
    const fallback = extractHeuristicAtom(raw);
    result.push({
      rawItemId: raw.id,
      source: raw.source,
      pillar: raw.pillar,
      signalVector: validVector(a.signalVector) ? a.signalVector : fallback.signalVector,
      summary: truncate((a.summary || fallback.summary).trim(), 320),
      quoteEvidence: truncate((a.quoteEvidence || fallback.quoteEvidence).trim(), 280),
      personaIcp: truncate((a.personaIcp || fallback.personaIcp).trim(), 100),
      industry: truncate((a.industry || fallback.industry).trim(), 80),
      businessModelFit: truncate((a.businessModelFit || fallback.businessModelFit).trim(), 90),
      incumbentOrTool: truncate((a.incumbentOrTool || fallback.incumbentOrTool).trim(), 80),
      keywords: (a.keywords?.length ? a.keywords : fallback.keywords).slice(0, 7).map((k) => k.toLowerCase()),
      urgencyScore: Number.isFinite(a.urgencyScore) ? Math.max(1, Math.min(5, Number(a.urgencyScore))) : fallback.urgencyScore,
      confidence: 0.85,
      sourceUrl: raw.url,
      publishedAt: raw.publishedAt || raw.collectedAt,
      extractionMode: "llm",
    });
  }

  for (const raw of items) {
    if (!handled.has(raw.id)) {
      result.push(extractHeuristicAtom(raw));
    }
  }
  return result;
}

export function extractHeuristicAtom(raw: RawItemRecord): SignalAtomInput {
  const combined = `${raw.title}. ${raw.body}`;
  const painHits = (combined.match(PAIN_CUES) ?? []).length;
  const wtpHits = (combined.match(WTP_CUES) ?? []).length;
  const triggerHits = (combined.match(TRIGGER_CUES) ?? []).length;
  const enablerHits = (combined.match(ENABLER_CUES) ?? []).length;

  let signalVector: SignalVector = raw.defaultVectors[0] ?? "pain_friction";
  if (raw.defaultVectors.includes("market_saturation") && painHits === 0) {
    signalVector = "market_saturation";
  } else {
    const scores: Array<[SignalVector, number]> = [
      ["pain_friction", painHits * 1.4 + (raw.defaultVectors.includes("pain_friction") ? 1.5 : 0)],
      ["willingness_to_pay", wtpHits * 1.2 + (raw.defaultVectors.includes("willingness_to_pay") ? 1.6 : 0)],
      ["timing_trigger", triggerHits * 1.5 + (raw.defaultVectors.includes("timing_trigger") ? 1.6 : 0)],
      ["capability_enabler", enablerHits * 1.3 + (raw.defaultVectors.includes("capability_enabler") ? 1.8 : 0)],
    ];
    scores.sort((a, b) => b[1] - a[1]);
    if (scores[0][1] > 0) signalVector = scores[0][0];
  }

  const cleanTitle = raw.title.replace(/^\[[^\]]+\]\s*/, "").trim();
  const cleanBody = raw.body.replace(/^Breakout search trend\s+/i, "");
  const classified = classifyIndustry(`${cleanTitle}. ${cleanBody}`, raw.industryHint || "Cross-Industry / General");
  const incumbent = detectIncumbent(`${cleanTitle}. ${cleanBody}`, raw);
  const persona = inferPersona(raw, classified.industry);
  const keywords = extractKeywords(`${cleanTitle} ${cleanTitle} ${truncate(cleanBody, 700)}`, 7);

  const urgencyBase =
    2 +
    (painHits >= 2 ? 1 : 0) +
    (triggerHits >= 1 ? 1 : 0) +
    ((raw.engagementScore ?? 0) >= 28 ? 1 : 0);
  const urgencyScore = Math.max(1, Math.min(5, urgencyBase));

  const quote = pickBestSentence(raw.body) || cleanTitle;

  return {
    rawItemId: raw.id,
    source: raw.source,
    pillar: raw.pillar,
    signalVector,
    summary: truncate(`${cleanTitle}${raw.industryHint ? ` (${classified.industry})` : ""}`, 260),
    quoteEvidence: truncate(quote, 260),
    personaIcp: persona,
    industry: classified.industry,
    businessModelFit: classified.businessModelFit,
    incumbentOrTool: incumbent,
    keywords,
    urgencyScore,
    confidence: 0.65,
    sourceUrl: raw.url,
    publishedAt: raw.publishedAt || raw.collectedAt,
    extractionMode: "heuristic",
  };
}

function detectIncumbent(text: string, raw: RawItemRecord): string {
  for (const name of KNOWN_INCUMBENTS) {
    if (new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) {
      return name;
    }
  }
  const metaCompany = raw.metadata?.company || raw.metadata?.appName || raw.metadata?.firm || raw.metadata?.agency;
  if (typeof metaCompany === "string" && metaCompany.trim()) {
    return truncate(metaCompany.trim(), 60);
  }
  return "None";
}

function inferPersona(raw: RawItemRecord, industry: string): string {
  switch (raw.pillar) {
    case "2_review_mining":
      return `Dissatisfied ${industry} software/app buyers`;
    case "3_dev_friction":
      return "Software engineers, indie builders & technical founders";
    case "5_hiring_freelance":
      return `Hiring managers & operations leads in ${industry}`;
    case "6_regulatory_legal":
      return `Compliance officers, legal teams & SMB owners in ${industry}`;
    case "7_procurement_rfps":
      return "Public-sector agencies & GovCon contractors";
    case "8_corporate_capital":
      return `Founders, operators & investors in ${industry}`;
    case "9_complaints_civic":
      return `Affected consumers, property owners & operators in ${industry}`;
    case "11_science_patents":
      return `R&D leads & product builders commercializing ${industry} tech`;
    default:
      return `Operators, SMB owners & end-users in ${industry}`;
  }
}

function pickBestSentence(body: string): string {
  const sentences = body
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.length <= 280);
  if (sentences.length === 0) return truncate(body, 220);
  const scored = sentences.map((s) => ({
    s,
    score: (s.match(PAIN_CUES)?.length ?? 0) * 3 + (s.match(WTP_CUES)?.length ?? 0) * 2 + (s.match(TRIGGER_CUES)?.length ?? 0) * 2,
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored[0].s;
}

function validVector(v: unknown): v is SignalVector {
  return (
    v === "pain_friction" ||
    v === "willingness_to_pay" ||
    v === "timing_trigger" ||
    v === "capability_enabler" ||
    v === "market_saturation"
  );
}
