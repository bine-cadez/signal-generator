export type PillarId =
  | "1_direct_pain"
  | "2_review_mining"
  | "3_dev_friction"
  | "4_commercial_intent"
  | "5_hiring_freelance"
  | "6_regulatory_legal"
  | "7_procurement_rfps"
  | "8_corporate_capital"
  | "9_complaints_civic"
  | "10_macro_supply_chain"
  | "11_science_patents"
  | "12_events_monitors";

export const PILLAR_META: Record<
  PillarId,
  { number: number; label: string; shortLabel: string; description: string }
> = {
  "1_direct_pain": {
    number: 1,
    label: "Direct Pain & Rants",
    shortLabel: "Direct Pain",
    description: "Unfiltered frustration, tool requests, and DIY workarounds across communities",
  },
  "2_review_mining": {
    number: 2,
    label: "Review & Marketplace Mining",
    shortLabel: "Reviews",
    description: "Low-star reviews, abandoned plugins, and broken incumbents in paid marketplaces",
  },
  "3_dev_friction": {
    number: 3,
    label: "Dev Friction & Glue Code",
    shortLabel: "Dev Friction",
    description: "High-reaction open issues, n8n glue templates, abandoned OSS, and SDK momentum",
  },
  "4_commercial_intent": {
    number: 4,
    label: "Commercial Intent & Demand",
    shortLabel: "Commercial",
    description: "Pricing backlash, product sunsets, compliance shocks, and semantic commercial search",
  },
  "5_hiring_freelance": {
    number: 5,
    label: "Hiring & Freelance Spend",
    shortLabel: "Hiring",
    description: "Software-shaped manual ops roles and compensation bands paid with human labor",
  },
  "6_regulatory_legal": {
    number: 6,
    label: "Regulatory & Legal Catalysts",
    shortLabel: "Regulatory",
    description: "New federal/state rules, compliance deadlines, and industry comment dockets",
  },
  "7_procurement_rfps": {
    number: 7,
    label: "Government RFPs & Awards",
    shortLabel: "Procurement",
    description: "Public-sector contracts, legacy spend, and explicit agency problem statements",
  },
  "8_corporate_capital": {
    number: 8,
    label: "Corporate Filings & Capital",
    shortLabel: "Capital",
    description: "SEC Form D stealth raises, 10-K/8-K filings, and accelerator/VC funding clusters",
  },
  "9_complaints_civic": {
    number: 9,
    label: "Consumer & Civic Complaints",
    shortLabel: "Civic/Safety",
    description: "Structured federal/local failure archives: CFPB, FDA, NHTSA, building permits",
  },
  "10_macro_supply_chain": {
    number: 10,
    label: "Macro & Business Formation",
    shortLabel: "Macro",
    description: "New business formations (EINs), wage inflation, and structural economic shifts",
  },
  "11_science_patents": {
    number: 11,
    label: "Science, Grants & Patents",
    shortLabel: "Science",
    description: "Curated daily AI papers, R&D grants, and technical unlocks making old problems solvable",
  },
  "12_events_monitors": {
    number: 12,
    label: "Shocks, Odds & Change Monitors",
    shortLabel: "Events/Odds",
    description: "Economic/policy prediction odds, structured pricing diffs, and exogenous market triggers",
  },
};

export type SignalVector =
  | "pain_friction"
  | "willingness_to_pay"
  | "timing_trigger"
  | "capability_enabler"
  | "market_saturation";

export type BuyerType =
  | "b2b_smb"
  | "b2b_midmarket"
  | "b2b_enterprise"
  | "developer"
  | "prosumer"
  | "consumer"
  | "gov_civic"
  | "unknown";

export type PainFrequency = "daily" | "weekly" | "monthly" | "one_off" | "unknown";

export type MarketState = "open_wedge" | "incumbent_gap" | "crowded_clones" | "unchecked";

export type OpportunityStatus = "active" | "shortlisted" | "dismissed" | "quarantined";

export type CostTier = "free_no_key" | "free_key" | "micro_payg";

/** What a raw item contributes to a theme. */
export type EvidenceKind = "complaint" | "request" | "workaround" | "spend" | "context";

/** Who is speaking. Vendors, consultants and commentators never count as demand. */
export type SpeakerRole = "customer" | "vendor" | "observer" | "unknown";

/**
 * How close evidence is to a real purchase:
 * 0 context · 1 complaint or request · 2 workaround that costs time or labour · 3 price on a page ·
 * 4 a buyer says what they pay or would pay · 5 paying customers observed on a paid-only product
 */
export type MoneyLevel = 0 | 1 | 2 | 3 | 4 | 5;

/** Graded in code by src/pipeline/evidence.ts. */
export interface AtomEvidence {
  kind: EvidenceKind;
  moneyLevel: MoneyLevel;
  /** The speaker's own words. */
  quote: string;
  /** The sentence that earned a money level of 2 or more. */
  proof: string | null;
  /** True when the quote was found word for word in the source text. */
  verified: boolean;
  speaker: SpeakerRole;
  /** One person counts once, however often they post. */
  voice: string;
  /** Independent origin: a site or community, not a collector. */
  origin: string;
  /** Product the item is about. */
  anchor: string | null;
  /** Request or question that the item is a reply to. Set only where the replies are about the same problem. */
  thread: string | null;
  /** People who voted for this request. */
  votes: number;
  /** What the idea board shows about the request: how long it is open and what the vendor says. */
  requestNote: string | null;
  /** Why the request is no longer open, for example because the vendor has shipped it. Null while it is. */
  settled: string | null;
}

/** "unlisted" has paid plans, but the page we read shows no price. "unknown" does not even say whether it costs anything. */
export type PricingModel = "paid" | "freemium" | "free" | "unlisted" | "unknown";

/** A product people pay for, as shown on its marketplace or pricing page on one day. */
export interface MarketProduct {
  anchor: string;
  marketplace: string;
  name: string;
  url: string;
  /** What it does, in the vendor's words. Only for products just found by a search; not stored. */
  about?: string;
  category?: string;
  /** Lowest paid price shown. */
  priceFrom: number | null;
  /** What 100 users pay per year, where the marketplace lists prices by team size. The lowest price there is for 10 or 15 users. */
  price100Users?: number | null;
  currency: string | null;
  period: "month" | "user_month" | "year" | "once" | null;
  pricing: PricingModel;
  rating: number | null;
  reviewCount: number;
  /** Reviewers who gave 3 stars or fewer: exact if the page has a breakdown, else the minimum the average allows. */
  unhappyCount: number;
  installs: number | null;
  /** YYYY-MM-DD */
  observedOn: string;
}

export interface EvidenceGate {
  id: "voices" | "money" | "recent" | "allowed" | "open" | "coherent" | "solvable";
  passed: boolean;
  /** What was found, and what is missing when the gate failed. */
  detail: string;
  /** Failed only because no model has looked at it yet. */
  unchecked?: true;
}

/** A model's quick answer to: could someone other than the vendor solve this, and does it matter to a business? */
export interface ThemeCheck {
  solvable: boolean;
  /** "money" when the problem costs these people money, customers or hours; "friction" when it annoys them. */
  stakes: "money" | "friction";
  reason: string;
  /** What someone would type to find an existing solution. */
  search: string;
}

/** How well a theme's demand is proven. This is not a probability of success. */
export interface EvidenceAssessment {
  /** The shared problem in one line. Missing in assessments stored before it was added. */
  problem?: string;
  /** 0..100 */
  score: number;
  moneyLevel: MoneyLevel;
  /** Different people with a verified statement. */
  voices: number;
  /** Votes on the requests in this theme. */
  votes: number;
  /** What the problem costs these people, as judged by the screening model. */
  stakes?: ThemeCheck["stakes"];
  /** How many of the unhappy people read about the main product have this problem. */
  share?: { product: string; people: number; of: number };
  origins: string[];
  newestAt: string | null;
  products: MarketProduct[];
  gates: EvidenceGate[];
  passed: boolean;
  /** What the current brief was written from. A brief is rewritten when the evidence has clearly outgrown it. */
  basis?: { voices: number; votes: number; moneyLevel: MoneyLevel };
  /** What the writer or the critic found wrong with the evidence itself. It stands until a new brief is written. */
  objection?: { gate: "coherent" | "solvable"; detail: string };
}

export const PIPELINE_STAGES = ["discovery", "competition", "ideation", "validation", "devils_advocate", "ranking"] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export const STAGE_VERDICTS = ["advance", "park", "kill"] as const;
export type StageVerdict = (typeof STAGE_VERDICTS)[number];

/** What one stage of the research pipeline concluded about a theme (docs/PIPELINE.md). */
export interface StageResultInput {
  stage: PipelineStage;
  verdict: StageVerdict;
  /** Model that did the work, e.g. "claude-opus-5-6". */
  model: string | null;
  summary: string;
  details: unknown;
}

export interface StageResult extends StageResultInput {
  id: number;
  opportunityKey: string;
  createdAt: string;
}

export interface RawItemInput {
  source: string;
  externalId: string;
  pillar: PillarId;
  defaultVectors: SignalVector[];
  title: string;
  body: string;
  url: string;
  author?: string;
  publishedAt?: string;
  engagementScore?: number;
  industryHint?: string;
  metadata?: Record<string, unknown>;
}

export interface RawItemRecord extends RawItemInput {
  id: number;
  collectedAt: string;
  processed: boolean;
  discarded?: boolean;
  discardReason?: string | null;
}

export interface SignalAtomInput {
  rawItemId: number;
  source: string;
  pillar: PillarId;
  signalVector: SignalVector;
  summary: string;
  quoteEvidence: string;
  personaIcp: string;
  industry: string;
  businessModelFit: string;
  incumbentOrTool: string;
  keywords: string[];
  urgencyScore: number; // 1..5
  confidence: number; // 0..1
  sourceUrl: string;
  publishedAt: string;
  extractionMode: "llm" | "heuristic";
  /** Structured JTBD & commercial quality metadata (v2). */
  jobToBeDone?: string;
  brokenConstraint?: string;
  currentWorkaround?: string;
  buyerType?: BuyerType;
  painFrequency?: PainFrequency;
  jurisdiction?: string;
  /** Missing on atoms extracted before evidence grading existed; those are left out of themes. */
  evidence?: AtomEvidence;
}

export interface SignalAtomRecord extends SignalAtomInput {
  id: number;
  createdAt: string;
}

export interface TriangulatedCluster {
  id: number;
  slug: string;
  title: string;
  themeSummary: string;
  industries: string[];
  pillars: PillarId[];
  vectors: SignalVector[];
  pillarCount: number;
  vectorCount: number;
  atomCount: number;
  triangulationScore: number;
  topKeywords: string[];
  atomIds: number[];
  atoms?: SignalAtomRecord[];
  coherenceScore?: number;
  coherenceNote?: string | null;
  clusterHash?: string | null;
  check?: ThemeCheck;
  createdAt: string;
  updatedAt: string;
}

export interface OpportunityScorecard {
  painSeverity: number; // 0..10
  wtpProof: number; // 0..10
  timingCatalyst: number; // 0..10
  soloFit: number; // 0..10
  distributionClarity: number; // 0..10
  antiTarpit: number; // 0..10
}

export interface AlternativeWedge {
  title: string;
  businessType: string;
  angle: string;
  mvp: string;
}

export interface ValidationStep {
  step: string;
  channel: string;
  goal: string;
}

export interface OpportunityDossier {
  id: number;
  clusterId: number | null;
  opportunityKey?: string;
  title: string;
  businessType: string;
  oneLiner: string;
  problemThesis: string;
  whyNowTrigger: string;
  willingnessToPayProof: string;
  targetCustomer: string;
  proposedWedgeMvp: string;
  monetizationModel: string;
  distributionChannel: string;
  saturationCheck: string;
  marketState?: MarketState;
  namedCompetitors?: string[];
  devilsAdvocateRisks: string[];
  evidenceLinks: Array<{ title: string; url: string; pillar: PillarId; vector: SignalVector }>;
  convictionScore: number; // 0..100
  scorecard?: OpportunityScorecard | null;
  tarpitCheck?: string | null;
  alternativeWedges?: AlternativeWedge[];
  validationPlan?: ValidationStep[];
  status?: OpportunityStatus;
  dismissReason?: string | null;
  quarantineReason?: string | null;
  synthesisMode: "llm" | "dossier_pack";
  promptPack: string;
  clusterHash?: string | null;
  /** Null for briefs written before evidence was graded. */
  evidence?: EvidenceAssessment | null;
  /** Raw items behind the theme. They keep its identity stable from run to run. */
  rawItemIds?: number[];
  runsSeen?: number;
  previousScore?: number | null;
  firstSeenAt?: string;
  lastSeenAt?: string;
  createdAt: string;
}

export interface IdeaLens {
  builderMode: "solo" | "small_team" | "any";
  preferredModels: string[];
  targetPriceBand: string;
  maxMvpWeeks: number;
  excludedDomains: string[];
  customFocus: string;
  /** Hours a week, income goal, skills, people they can already reach, test budget. "" when unknown. */
  founderProfile: string;
}

export const DEFAULT_IDEA_LENS: IdeaLens = {
  builderMode: "solo",
  preferredModels: [
    "B2B Micro-SaaS",
    "DevTool",
    "Ecosystem Plugin",
    "Data / Monitoring Tool",
    "Productized Service",
  ],
  targetPriceBand: "$29–$299/mo",
  maxMvpWeeks: 4,
  excludedDomains: [
    "Enterprise banking / sovereign FX",
    "Sports betting / gambling",
    "Regulated clinical hardware",
    "Two-sided consumer social networks",
  ],
  customFocus: "",
  founderProfile: "",
};

export interface CollectorDescriptor {
  id: string;
  name: string;
  pillar: PillarId;
  costTier: CostTier;
  requiredEnv?: string[];
  estimatedCostNote: string;
  description: string;
  enabledByDefault: boolean;
}

export interface CollectorRunResult {
  collectorId: string;
  pillar: PillarId;
  status: "ok" | "skipped" | "error";
  fetched: number;
  inserted: number;
  durationMs: number;
  message?: string;
}

export interface CollectorRunRecord extends CollectorRunResult {
  id: number;
  startedAt: string;
}

export interface CollectorYieldStat {
  source: string;
  totalRaw: number;
  processedRaw: number;
  keptAtoms: number;
  discardedRaw: number;
}

export interface WatchTarget {
  id: number;
  kind: "pricing_page" | "rss_feed" | "discourse_forum" | "subreddit" | "ats_company";
  label: string;
  target: string;
  lastHash?: string | null;
  lastSnapshot?: string | null;
  lastCheckedAt?: string | null;
  enabled: boolean;
}
