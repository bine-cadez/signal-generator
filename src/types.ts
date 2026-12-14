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
  | "gov_civic";

export type PainFrequency = "daily" | "weekly" | "monthly" | "one_off";

export type MarketState = "open_wedge" | "incumbent_gap" | "crowded_clones";

export type OpportunityStatus = "active" | "shortlisted" | "dismissed" | "quarantined";

export type CostTier = "free_no_key" | "free_key" | "micro_payg";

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
