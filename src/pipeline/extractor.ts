import type { SignalRepository } from "../db/repository.js";
import { budgetRemaining, LlmBudgetExceededError, type LlmClient } from "../llm/provider.js";
import type { BuyerType, PainFrequency, RawItemRecord, SignalAtomInput, SignalVector } from "../types.js";
import { mapWithConcurrency } from "../utils/http.js";
import { classifyIndustry, extractKeywords, truncate } from "../utils/text.js";

const PAIN_CUES =
  /\b(wish there was|is there a tool|alternative to|switched away|hate|broken|nightmare|manual|spreadsheet|excel|terrible|worst|scam|bug|crash|refund|slow|unresolved|complaint|recall|defect|overpriced|price hike|backlash|frustrat\w*|workaround|silent failure)\b/gi;
const WTP_CUES =
  /\b(\$\d|pricing|budget|award|contract|salary|compensation|hiring|installs|revenue|enterprise|subscription|paid|willing to pay|invoice|procurement|rfp|grant|permit|cost|paying)\b/gi;
const TRIGGER_CUES =
  /\b(new rule|regulation|mandate|deadline|tariff|shortage|price hike|shutting down|sunsetting|deprecated|recall|raises|form d|breakout|trending|spike|effective date|class i|lawsuit|change detected|acquired by)\b/gi;
const ENABLER_CUES =
  /\b(open-weights|model|arxiv|paper|citations|grant|sbir|sdk|mcp|library|framework|api|breakthrough|released|agent|multimodal|robotics|llm)\b/gi;

const NOISE_SPORTS_RE =
  /\b(nfl|nba|mlb|nhl|ufc|fifa|premier league|champions league|la liga|serie a|bundesliga|spread:\s*[a-z]+|o\/u\s+\d|over\/under|colts vs\.|bears vs\.|eagles vs\.|usa vs\.? jamaica|porto vs\.? estrela|super bowl|world series|dota 2|cs2)\b/i;
const NOISE_ENTERTAINMENT_RE =
  /\b(kelsey grammer|the game awards|grand theft auto vi|box office|grammy awards|academy awards|oscars?|celebrity gossip|kardashian|taylor swift|horoscope|millennium prize problems|before 204\d|before 205\d)\b/i;
const NOISE_COMMUNITY_META_RE =
  /\b(25th birthday|happy birthday|welcome to the forum|introduce yourself|looking for \d+ people to test.*free unit|joins works with|cozy bytes|borrow your cat)\b/i;

const KNOWN_INCUMBENTS = [
  "QuickBooks", "Salesforce", "Shopify", "Stripe", "Excel", "Jira", "Notion", "Slack", "HubSpot",
  "WordPress", "WooCommerce", "Figma", "Adobe", "AWS", "Vercel", "SAP", "Oracle", "Workday",
  "NetSuite", "Zendesk", "ServiceNow", "DocuSign", "Airtable", "Zapier", "n8n", "Obsidian",
  "Home Assistant", "Blender", "Ford", "Tesla", "Toyota", "Square", "Jobber", "Housecall Pro",
  "Gusto", "Toast", "Xero", "Linear", "Retool", "Bubble", "Supabase", "Equifax", "Experian",
  "TransUnion", "Wells Fargo", "Chase", "Google", "Microsoft", "Apple", "Amazon", "Meta",
];

const COUNTRY_JURISDICTION_PATTERNS: Array<[RegExp, string]> = [
  [/\b(bosnia|herzegovina)\b/i, "BA"],
  [/\b(united states|u\.s\.|federal register|sec |cfpb|fda |nhtsa|treasury|irs|epa |ftc |osha|cms|hhs|california|texas|new york|san francisco)\b/i, "US"],
  [/\b(european union|eu ai act|gdpr|csrd|eur-lex|germany|france|spain|netherlands|berlin|munich)\b/i, "EU"],
  [/\b(united kingdom|uk gov|hmrc|fca |london)\b/i, "UK"],
  [/\b(canada|canadian|cra |ontario)\b/i, "CA"],
  [/\b(australia|australian|asic|ato )\b/i, "AU"],
  [/\b(india|rbi |sebi|gst india)\b/i, "IN"],
  [/\b(brazil|brazilian|pix |lgpd)\b/i, "BR"],
];

export interface ExtractOptions {
  batchLimit?: number;
  forceHeuristic?: boolean;
  /** Max LLM calls this extraction may spend (e.g. to reserve budget for audit & synthesis). */
  llmCallLimit?: number;
}

export interface ExtractResult {
  processed: number;
  extracted: number;
  discarded: number;
  /** "mixed" = LLM was used but some batches fell back to the heuristic extractor. */
  mode: "llm" | "heuristic" | "mixed";
  llmBatches: number;
  fallbackBatches: number;
  /** Items that were extracted heuristically although LLM extraction was requested. */
  fallbackItems: number;
  /** Items skipped from LLM extraction because the per-run call budget ran out. */
  budgetSkippedItems: number;
  warnings: string[];
}

const LLM_BATCH_SIZE = 12;
const LLM_EXTRACT_CONCURRENCY = 3;

/**
 * Deterministic Stage 1.5 noise pre-filter ($0): drops unmistakable sports/celebrity/community-meta
 * clutter before spending LLM extraction budget. Never drops saturation radars (PH / YC).
 */
export function detectDeterministicNoise(raw: RawItemRecord): string | null {
  if (raw.source === "producthunt_launches" || raw.source === "yc_directory") return null;
  if (raw.defaultVectors.length === 1 && raw.defaultVectors[0] === "market_saturation") return null;

  const combined = `${raw.title} ${truncate(raw.body, 600)}`;
  if (NOISE_SPORTS_RE.test(combined)) return "Sports / betting noise";
  if (NOISE_ENTERTAINMENT_RE.test(combined)) return "Pop culture / novelty trivia";
  if (NOISE_COMMUNITY_META_RE.test(combined)) return "Community announcement / showcase";
  if (raw.source === "steam_featured" && !/\b(tool|utility|engine|editor|mod|server|studio)\b/i.test(combined)) {
    return "Entertainment game listing";
  }
  return null;
}

export async function extractSignals(
  repo: SignalRepository,
  llm: LlmClient,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  const rawItems = await repo.getUnprocessedRawItems(options.batchLimit ?? 1000);
  const useLlm = llm.enabled && !options.forceHeuristic;
  const result: ExtractResult = {
    processed: rawItems.length,
    extracted: 0,
    discarded: 0,
    mode: useLlm ? "llm" : "heuristic",
    llmBatches: 0,
    fallbackBatches: 0,
    fallbackItems: 0,
    budgetSkippedItems: 0,
    warnings: [],
  };
  if (rawItems.length === 0) return result;

  // Stage 1.5: Deterministic $0 noise gate before LLM extraction
  const deterministicDiscards: Array<{ id: number; reason: string }> = [];
  const candidates: RawItemRecord[] = [];
  for (const item of rawItems) {
    const noiseReason = detectDeterministicNoise(item);
    if (noiseReason) {
      deterministicDiscards.push({ id: item.id, reason: noiseReason });
    } else {
      candidates.push(item);
    }
  }
  if (deterministicDiscards.length > 0) {
    await repo.markRawItemsDiscarded(deterministicDiscards);
    result.discarded += deterministicDiscards.length;
  }
  if (candidates.length === 0) return result;

  if (useLlm) {
    let callsLeft = Math.min(options.llmCallLimit ?? Number.POSITIVE_INFINITY, budgetRemaining(llm.budget));
    let budgetExhausted = false;

    const batches: Array<{ batchNum: number; slice: RawItemRecord[] }> = [];
    for (let i = 0; i < candidates.length; i += LLM_BATCH_SIZE) {
      batches.push({ batchNum: i / LLM_BATCH_SIZE + 1, slice: candidates.slice(i, i + LLM_BATCH_SIZE) });
    }

    await mapWithConcurrency(batches, LLM_EXTRACT_CONCURRENCY, async ({ batchNum, slice }) => {
      let batchAtoms: SignalAtomInput[] = [];
      let batchDiscards: Array<{ id: number; reason: string }> = [];

      if (budgetExhausted || callsLeft <= 0) {
        // Out of budget: keep the run moving with $0 heuristic atoms (upgrade later via --reextract-heuristic)
        result.budgetSkippedItems += slice.length;
        result.fallbackItems += slice.length;
        batchAtoms = slice.map(extractHeuristicAtom);
      } else {
        callsLeft--;
        try {
          const batch = await extractBatchWithLlm(slice, llm);
          result.llmBatches++;
          result.fallbackItems += batch.missing;
          batchAtoms = batch.atoms;
          batchDiscards = batch.discards;
        } catch (error) {
          // Never lose items on rate limits / bad JSON: fall back to the heuristic extractor for this batch
          if (error instanceof LlmBudgetExceededError) {
            budgetExhausted = true;
            result.budgetSkippedItems += slice.length;
          } else {
            result.fallbackBatches++;
            const reason = errorReason(error);
            console.warn(
              `[extract] LLM batch ${batchNum} (${slice.length} items, ${llm.provider}/${llm.model}) failed; using heuristic fallback: ${reason}`,
            );
            if (result.warnings.length < 10) result.warnings.push(`Batch ${batchNum}: ${reason}`);
          }
          result.fallbackItems += slice.length;
          batchAtoms = slice.map(extractHeuristicAtom);
        }
      }

      // Checkpoint each batch immediately so a restart mid-run never wastes already-paid LLM calls
      if (batchAtoms.length > 0) {
        const saved = await repo.upsertSignalAtoms(batchAtoms);
        result.extracted += saved;
      }
      if (batchDiscards.length > 0) {
        await repo.markRawItemsDiscarded(batchDiscards);
        result.discarded += batchDiscards.length;
      }
      const keptIds = batchAtoms.map((a) => a.rawItemId);
      if (keptIds.length > 0) {
        await repo.markRawItemsProcessed(keptIds);
      }
    });

    if (result.budgetSkippedItems > 0) {
      const msg = `LLM call budget reached: ${result.budgetSkippedItems} item(s) extracted heuristically (raise MAX_LLM_CALLS_PER_RUN or run \`npm run extract -- --reextract-heuristic\` later).`;
      console.warn(`[extract] ${msg}`);
      result.warnings.push(msg);
    }
    if (result.fallbackItems > 0) {
      result.mode = result.llmBatches > 0 ? "mixed" : "heuristic";
    }
  } else {
    const atoms = candidates.map(extractHeuristicAtom);
    result.extracted = await repo.upsertSignalAtoms(atoms);
    await repo.markRawItemsProcessed(candidates.map((r) => r.id));
  }

  return result;
}

function errorReason(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.replace(/\s+/g, " ").slice(0, 240);
}

async function extractBatchWithLlm(
  items: RawItemRecord[],
  llm: LlmClient,
): Promise<{ atoms: SignalAtomInput[]; discards: Array<{ id: number; reason: string }>; missing: number }> {
  const systemPrompt = `You are a strict business-opportunity signal extractor.
For each raw item, FIRST decide whether it contains a genuine, actionable signal (real user/business pain, paid workaround, budget spend, regulatory/pricing/market catalyst, technical capability unlock, or product launch saturation).
REJECT (set "isActionable": false) any item that is:
- A hobby showcase, birthday/meta post, beginner tutorial, entertainment/sports/politics trivia, or generic news with no concrete commercial workflow pain or catalyst.
- Do NOT invent pain where none exists!

For Product Hunt / YC launch items, always keep with signalVector: "market_saturation".

Return strict JSON:
{
  "atoms": [
    {
      "rawItemId": number,
      "isActionable": true | false,
      "discardReason": "short reason ONLY if isActionable is false",
      "signalVector": "pain_friction"|"willingness_to_pay"|"timing_trigger"|"capability_enabler"|"market_saturation",
      "summary": "1 crisp sentence stating the exact workflow friction, spend proof, or catalyst",
      "quoteEvidence": "short verbatim excerpt from the item",
      "jobToBeDone": "verb + concrete workflow object (e.g. 'reconcile multi-currency Stripe payouts into QuickBooks')",
      "brokenConstraint": "exact root cause failing today (e.g. 'silent webhook failures with no alerting')",
      "currentWorkaround": "what time/money/duct-tape they spend today, or 'None stated'",
      "personaIcp": "specific buyer/operator role",
      "buyerType": "b2b_smb"|"b2b_midmarket"|"b2b_enterprise"|"developer"|"prosumer"|"consumer"|"gov_civic",
      "painFrequency": "daily"|"weekly"|"monthly"|"one_off",
      "jurisdiction": "US"|"EU"|"UK"|"CA"|"BA"|country code if country-specific regulation, else "global",
      "industry": "concise industry name",
      "businessModelFit": "e.g. B2B Micro-SaaS, Ecosystem Plugin, DevTool, Data/Monitoring, Compliance Tool, Productized Service",
      "incumbentOrTool": "named product/company/agency or 'None'",
      "keywords": ["3 to 6 concrete lowercase domain keywords — never generic filler"],
      "urgencyScore": 1-5
    }
  ]
}`;

  const payload = items.map((item) => ({
    rawItemId: item.id,
    source: item.source,
    pillar: item.pillar,
    defaultVectors: item.defaultVectors,
    title: truncate(item.title, 180),
    body: truncate(item.body, 620),
    industryHint: item.industryHint,
  }));

  const res = await llm.completeJson<{
    atoms?: Array<{
      rawItemId: number;
      isActionable?: boolean;
      discardReason?: string;
      signalVector?: SignalVector | "noise";
      summary?: string;
      quoteEvidence?: string;
      jobToBeDone?: string;
      brokenConstraint?: string;
      currentWorkaround?: string;
      personaIcp?: string;
      buyerType?: BuyerType;
      painFrequency?: PainFrequency;
      jurisdiction?: string;
      industry?: string;
      businessModelFit?: string;
      incumbentOrTool?: string;
      keywords?: string[];
      urgencyScore?: number;
    }>;
  }>(systemPrompt, JSON.stringify({ items: payload }), 3600);

  const byId = new Map(items.map((x) => [x.id, x]));
  const result: SignalAtomInput[] = [];
  const discards: Array<{ id: number; reason: string }> = [];
  const handled = new Set<number>();

  for (const a of res.atoms ?? []) {
    const raw = byId.get(a.rawItemId);
    if (!raw) continue;
    handled.add(raw.id);

    const isSaturationSource = raw.source === "producthunt_launches" || raw.source === "yc_directory";
    if (!isSaturationSource && (a.isActionable === false || a.signalVector === "noise")) {
      discards.push({
        id: raw.id,
        reason: truncate((a.discardReason || "LLM noise gate: no concrete pain/spend/catalyst").trim(), 160),
      });
      continue;
    }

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
      confidence: 0.88,
      sourceUrl: raw.url,
      publishedAt: raw.publishedAt || raw.collectedAt,
      extractionMode: "llm",
      jobToBeDone: truncate((a.jobToBeDone || fallback.jobToBeDone || "").trim(), 220),
      brokenConstraint: truncate((a.brokenConstraint || fallback.brokenConstraint || "").trim(), 220),
      currentWorkaround: truncate((a.currentWorkaround || fallback.currentWorkaround || "None stated").trim(), 220),
      buyerType: validBuyerType(a.buyerType) ? a.buyerType : fallback.buyerType,
      painFrequency: validFrequency(a.painFrequency) ? a.painFrequency : fallback.painFrequency,
      jurisdiction: truncate((a.jurisdiction || fallback.jurisdiction || "global").trim(), 32),
    });
  }

  // Items the model omitted still get a $0 heuristic atom (counted as fallback)
  let missing = 0;
  for (const raw of items) {
    if (!handled.has(raw.id)) {
      result.push(extractHeuristicAtom(raw));
      missing++;
    }
  }
  return { atoms: result, discards, missing };
}

export function extractHeuristicAtom(raw: RawItemRecord): SignalAtomInput {
  const combined = `${raw.title}. ${raw.body}`;
  const painHits = (combined.match(PAIN_CUES) ?? []).length;
  const wtpHits = (combined.match(WTP_CUES) ?? []).length;
  const triggerHits = (combined.match(TRIGGER_CUES) ?? []).length;
  const enablerHits = (combined.match(ENABLER_CUES) ?? []).length;

  let signalVector: SignalVector = raw.defaultVectors[0] ?? "pain_friction";
  if (raw.defaultVectors.includes("market_saturation") && (raw.defaultVectors.length === 1 || painHits === 0)) {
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
  const buyerType = inferBuyerType(raw, `${cleanTitle} ${cleanBody}`);
  const painFrequency = inferFrequency(`${cleanTitle} ${cleanBody}`);
  const jurisdiction = inferJurisdiction(raw, `${cleanTitle} ${cleanBody}`);
  const workaround = inferWorkaround(`${cleanTitle} ${cleanBody}`);

  return {
    rawItemId: raw.id,
    source: raw.source,
    pillar: raw.pillar,
    signalVector,
    // Industry is stored in its own column; appending it to the summary made every item in a broad
    // vertical share "(AI, DevTools & Cloud Infra)" vocabulary and caused false cluster merges.
    summary: truncate(cleanTitle, 260),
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
    jobToBeDone: truncate(cleanTitle, 180),
    brokenConstraint: truncate(quote, 180),
    currentWorkaround: workaround,
    buyerType,
    painFrequency,
    jurisdiction,
  };
}

/**
 * Entity precedence: (1) a known incumbent named in the TITLE, (2) the item's own entity from collector
 * metadata (hiring company, app, recalling firm, agency), (3) a known incumbent mentioned in the body.
 */
function detectIncumbent(text: string, raw: RawItemRecord): string {
  const inTitle = findKnownIncumbent(raw.title);
  if (inTitle) return inTitle;
  const metaCompany = raw.metadata?.company || raw.metadata?.appName || raw.metadata?.firm || raw.metadata?.agency;
  if (typeof metaCompany === "string" && metaCompany.trim()) {
    return truncate(metaCompany.trim(), 60);
  }
  return findKnownIncumbent(text) ?? "None";
}

function findKnownIncumbent(text: string): string | null {
  for (const name of KNOWN_INCUMBENTS) {
    if (new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) {
      return name;
    }
  }
  return null;
}

function inferBuyerType(raw: RawItemRecord, text: string): BuyerType {
  if (raw.pillar === "7_procurement_rfps") return "gov_civic";
  if (raw.source === "cfpb_complaints" || raw.source === "nhtsa_recalls") return "consumer";
  if (raw.source === "atlassian_marketplace_reviews" || /\b(enterprise|soc2|sso|fortune 500|erp|netsuite|sap)\b/i.test(text)) {
    return "b2b_midmarket";
  }
  if (raw.pillar === "3_dev_friction" || raw.source === "lobsters" || raw.source === "devto") return "developer";
  if (raw.pillar === "5_hiring_freelance" || raw.pillar === "6_regulatory_legal") return "b2b_midmarket";
  if (raw.source === "wordpress_plugins" || raw.source === "wordpress_support_pain" || raw.source === "apple_appstore_reviews") {
    return "b2b_smb";
  }
  if (/\b(small business|smb|merchant|agency|contractor|accountant|bookkeep|store|client|team|saas|b2b)\b/i.test(text)) {
    return "b2b_smb";
  }
  return "prosumer";
}

function inferFrequency(text: string): PainFrequency {
  if (/\b(every day|daily|constantly|every time|hourly|real[- ]?time|every order|every message)\b/i.test(text)) {
    return "daily";
  }
  if (/\b(every week|weekly|each sprint|recurring|every monday)\b/i.test(text)) {
    return "weekly";
  }
  if (/\b(monthly|every month|quarter|billing cycle|close the books|reconcil)\b/i.test(text)) {
    return "monthly";
  }
  if (/\b(migration|one[- ]time|permit|renovation|recall|annual|once a year)\b/i.test(text)) {
    return "one_off";
  }
  return "weekly";
}

function inferJurisdiction(raw: RawItemRecord, text: string): string {
  if (
    raw.source === "federal_register" ||
    raw.source === "regulations_gov" ||
    raw.source === "usaspending_awards" ||
    raw.source === "sam_gov_rfps" ||
    raw.source === "cfpb_complaints" ||
    raw.source === "socrata_permits" ||
    raw.source === "sec_edgar_form_d"
  ) {
    return "US";
  }
  if (raw.pillar === "6_regulatory_legal" || raw.source === "google_news_triggers") {
    for (const [re, code] of COUNTRY_JURISDICTION_PATTERNS) {
      if (re.test(text)) return code;
    }
  }
  return "global";
}

function inferWorkaround(text: string): string {
  const m = text.match(/[^.!?]*\b(excel|spreadsheet|manually|copy[- ]past|script|cron|paying \$\d+[^.!?]*|hire[d]? [a-z ]+|workaround|zapier|n8n)\b[^.!?]*/i);
  return m ? truncate(m[0].trim(), 160) : "None stated";
}

function inferPersona(raw: RawItemRecord, industry: string): string {
  switch (raw.pillar) {
    case "2_review_mining":
      return `Dissatisfied ${industry} software/app buyers`;
    case "3_dev_friction":
      return "Software engineers, automation builders & technical founders";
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

function validBuyerType(v: unknown): v is BuyerType {
  return (
    v === "b2b_smb" ||
    v === "b2b_midmarket" ||
    v === "b2b_enterprise" ||
    v === "developer" ||
    v === "prosumer" ||
    v === "consumer" ||
    v === "gov_civic"
  );
}

function validFrequency(v: unknown): v is PainFrequency {
  return v === "daily" || v === "weekly" || v === "monthly" || v === "one_off";
}
