import crypto from "node:crypto";

const STOP_WORDS = new Set([
  "a", "about", "above", "after", "again", "against", "all", "am", "an", "and", "any", "are", "as",
  "at", "be", "because", "been", "before", "being", "below", "between", "both", "but", "by", "can",
  "could", "did", "do", "does", "doing", "down", "during", "each", "few", "for", "from", "further",
  "get", "got", "had", "has", "have", "having", "he", "her", "here", "hers", "herself", "him",
  "himself", "his", "how", "i", "if", "in", "into", "is", "it", "its", "itself", "just", "know",
  "like", "make", "may", "me", "more", "most", "my", "myself", "need", "new", "no", "nor", "not",
  "now", "of", "off", "on", "once", "one", "only", "or", "other", "our", "ours", "out", "over",
  "own", "people", "really", "same", "see", "she", "should", "so", "some", "still", "such", "take",
  "than", "that", "the", "their", "theirs", "them", "themselves", "then", "there", "these", "they",
  "think", "this", "those", "through", "time", "to", "too", "under", "until", "up", "use", "used",
  "using", "very", "want", "was", "way", "we", "well", "were", "what", "when", "where", "which",
  "while", "who", "whom", "why", "will", "with", "work", "would", "year", "years", "you", "your",
  "yours", "http", "https", "www", "com", "org", "net", "amp", "quot", "gt", "lt", "nbsp",
  "company", "business", "product", "service", "system", "data", "tool", "tools", "app", "software",
  "platform", "market", "based", "also", "much", "many", "even", "good", "best", "first", "last",
  "week", "month", "day", "today", "help", "looking", "anyone", "someone", "something", "thing",
  "things", "going", "actually", "trying", "found", "without", "within", "every", "around",
  "update", "version", "issue", "issues", "problem", "problems", "question", "help", "please",
  "thanks", "thank", "hello", "hey", "everyone", "guys", "share", "post", "reddit", "comment",
  "thread", "article", "news", "report", "reports", "public", "federal", "united", "states",
  "general", "program", "project", "projects", "support", "management", "services", "solutions",
  "senior", "staff", "lead", "manager", "engineer", "engineering", "director", "specialist",
  "remote", "full", "part", "role", "team", "experience", "required", "apply", "position", "open",
  "google", "trends", "trending", "breakout", "search", "searches", "wiki", "wikipedia", "spike",
  "views", "ranked", "globally", "steam", "seller", "top", "release", "downloads", "weekly", "npm",
  "package", "logged", "between", "product", "hunt", "space", "model", "models", "demo", "likes",
  "active", "installs", "rating", "reviews", "threads", "resolved", "updated", "query", "category",
  "hiring", "company", "organization", "department", "location", "compensation", "award", "awards",
  "grant", "grants", "federal", "agency", "notice", "rule", "rules", "rulemaking", "document",
  "filed", "form", "private", "issuer", "capital", "raise", "market", "odds", "volume", "event",
  "polymarket", "kalshi", "arxiv", "openalex", "citations", "research", "paper", "works", "work",
  "store", "publisher", "apps", "app", "free", "paid", "new", "recent", "latest", "series", "value",
  "period", "change", "yoy", "implication", "signals", "signal", "indicates", "demand", "strong",
  "tags", "answers", "answered", "forum", "community", "issue", "repo", "stars", "language", "mixed",
  "firm", "unknown", "reason", "distribution", "details", "permit", "cost", "status", "type", "use",
  // Collector template / boilerplate prose that must never act as a clustering bridge
  "high", "real-world", "adoption", "creates", "ecosystem", "template", "templates", "developer",
  "developers", "velocity", "tracker", "logged", "indicate", "indicating", "rising", "growth",
  "likes", "liked", "trend", "popular", "consequence", "remedy", "summary", "excerpt", "previous",
  "detected", "launch", "launches", "launched", "today", "yesterday", "weeks", "months", "via",
]);

/**
 * Generic single words that are legitimately informative inside a phrase but far too broad to glue
 * two unrelated signals together on their own (e.g. "Grafana Labs" + "Jackson Labs", "sales manager"
 * + "sales tax"). They stay in TF-IDF vectors but do not count as "concrete shared domain tokens".
 */
export const WEAK_LINK_TERMS = new Set([
  "labs", "lab", "performance", "sales", "agent", "agents", "cloud", "devops", "remote", "account",
  "executive", "operations", "ops", "customer", "customers", "user", "users", "feature", "features",
  "code", "multiple", "error", "errors", "build", "release", "stable", "official", "inc", "llc",
  "gmbh", "ltd", "corp", "group", "global", "international", "national", "center", "centre",
  "health", "care", "infra", "infrastructure", "devtools", "hospitality",
  "smb", "local", "retail", "commerce", "media", "gaming", "creator", "workplace", "tech",
  "technology", "technologies", "digital", "online", "time", "high", "low", "large", "small",
  "large-scale", "open", "source", "open-source", "free", "pro", "plus", "best", "better", "fast",
  "faster", "simple", "easy", "great", "real", "world", "artists", "artist", "anything", "everything",
  "show", "made",
  "run", "running", "test", "testing", "control", "risk", "safety", "quality", "level", "based",
  "analysis", "platforms", "solution", "sdk", "api", "apis", "app", "ai", "engineer", "manager",
  // Broad cross-domain nouns that caused v1 false merges (e.g., Bosnia FX + US SEC, Blender + 3B LLM, Rust cat blog + stdlib)
  "compliance", "regulation", "regulations", "regulatory", "finance", "financial",
  "creative", "content", "generation", "programming", "development", "design", "software",
  "workflow", "workflows", "automation", "productivity", "integration", "integrations",
  "utility", "utilities", "access", "documentation", "learning", "education", "beginners",
  "b2b", "saas", "startup", "startups", "enterprise", "pricing", "cost", "reduction",
]);

/** Industry names that heuristic summaries historically appended as "(Industry Name)". */
const INDUSTRY_SUFFIX_RE = /\s*\((?:[A-Z][A-Za-z]*(?:[ ,&/-]+[A-Za-z][A-Za-z-]*){0,6})\)\s*$/;

/** Remove a trailing "(Industry, Name & Vertical)" label from a summary so it can't act as shared vocabulary. */
export function stripIndustrySuffix(text: string, industry?: string): string {
  if (industry) {
    const esc = industry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exact = new RegExp(`\\s*\\(${esc}\\)\\s*$`);
    if (exact.test(text)) return text.replace(exact, "").trim();
  }
  const m = INDUSTRY_SUFFIX_RE.exec(text);
  if (m && /&|,/.test(m[0])) return text.slice(0, m.index).trim();
  return text;
}

/** Concrete (non-stop, non-weak) unigram tokens of a text — the vocabulary allowed to link signals. */
export function concreteTokens(text: string): Set<string> {
  return new Set(tokenize(text).filter((t) => t.length >= 3 && !WEAK_LINK_TERMS.has(t)));
}

/** True when a keyword/phrase carries at least one concrete, non-boilerplate token. */
export function isInformativeKeyword(keyword: string): boolean {
  return concreteTokens(keyword).size > 0;
}

export function stripHtml(input: string): string {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, " ")
    .trim();
}

export function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "cluster";
}

export function tokenize(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9+#.-]+/g, " ");
  return cleaned
    .split(/\s+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ""))
    .filter(
      (t) =>
        t.length >= 3 &&
        t.length <= 28 &&
        !STOP_WORDS.has(t) &&
        !/^\d+$/.test(t) &&
        !/^\d{4}[-/]\d{2}(?:[-/]\d{2})?$/.test(t),
    );
}

export function extractKeywords(text: string, maxKeywords = 8): string[] {
  const tokens = tokenize(text);
  const counts = new Map<string, number>();

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    counts.set(t, (counts.get(t) ?? 0) + 1);
    if (i + 1 < tokens.length && tokens[i] !== tokens[i + 1]) {
      const bigram = `${t} ${tokens[i + 1]}`;
      if (tokens[i].length >= 4 && tokens[i + 1].length >= 4) {
        counts.set(bigram, (counts.get(bigram) ?? 0) + 1.35);
      }
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxKeywords)
    .map(([term]) => term);
}

export interface SparseVector {
  weights: Map<string, number>;
  norm: number;
}

export function buildTfIdfVectors(docs: string[]): SparseVector[] {
  const tokenized = docs.map((d) => {
    const unigrams = tokenize(d);
    const terms = [...unigrams];
    for (let i = 0; i + 1 < unigrams.length; i++) {
      terms.push(`${unigrams[i]}_${unigrams[i + 1]}`);
    }
    return terms;
  });

  const df = new Map<string, number>();
  for (const terms of tokenized) {
    for (const uniqueTerm of new Set(terms)) {
      df.set(uniqueTerm, (df.get(uniqueTerm) ?? 0) + 1);
    }
  }

  const totalDocs = Math.max(1, docs.length);
  return tokenized.map((terms) => {
    const tf = new Map<string, number>();
    for (const t of terms) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    const weights = new Map<string, number>();
    let sumSq = 0;
    for (const [term, count] of tf.entries()) {
      const docFreq = df.get(term) ?? 1;
      // Ignore ultra-common terms that appear in >45% of all docs
      if (totalDocs >= 10 && docFreq / totalDocs > 0.45) continue;
      const idf = Math.log(1 + totalDocs / (1 + docFreq));
      const w = (1 + Math.log(count)) * idf;
      weights.set(term, w);
      sumSq += w * w;
    }
    return { weights, norm: Math.sqrt(sumSq) || 1 };
  });
}

export function cosineSimilarity(a: SparseVector, b: SparseVector): number {
  if (a.weights.size === 0 || b.weights.size === 0) return 0;
  const [smaller, larger] = a.weights.size <= b.weights.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [term, weight] of smaller.weights.entries()) {
    const other = larger.weights.get(term);
    if (other !== undefined) {
      dot += weight * other;
    }
  }
  return dot / (a.norm * b.norm);
}

const INDUSTRY_PATTERNS: Array<{ industry: string; modelFit: string; pattern: RegExp }> = [
  {
    industry: "Healthcare & Biotech",
    modelFit: "Vertical SaaS / Compliance / Clinical Workflow",
    // NOTE: no bare "recall" here — vehicle (NHTSA) and food recalls are not healthcare.
    pattern:
      /\b(drug recalls?|fda drug|medical device|clinical|patients?|hospitals?|medical|pharma\w*|biotech|hipaa|ehr|clinics?|dental|therap\w*|drugs?|nih|diagnostics?|telehealth|tablets?|capsules?|injection|dosage|sterile|prescription|physicians?|nursing|oncology|genomic\w*)\b/gi,
  },
  {
    industry: "Fintech, Tax & Accounting",
    modelFit: "B2B SaaS / Consumer Fintech / Bookkeeping Automation",
    pattern: /\b(bank\w*|credit|mortgages?|loans?|cfpb|fintech|invoic\w*|quickbooks|accounting|tax|taxes|payroll|stripe|payments?|billing|debt|insurance|audit|fraud|crypto|treasury|bookkeeping|reconciliation)\b/gi,
  },
  {
    industry: "E-Commerce & Retail",
    modelFit: "Merchant App / D2C Brand / Supply Chain Tool",
    pattern: /\b(shopify|amazon|ecommerce|e-commerce|woocommerce|dropship\w*|inventory|fulfillment|warehouse|checkout|storefront|sku|retail|merchants?|shipping|returns)\b/gi,
  },
  {
    industry: "Real Estate, Construction & Trades",
    modelFit: "Local Service / Vertical SaaS / Proptech",
    pattern: /\b(permits?|construction|contractors?|hvac|plumb\w*|electricians?|roofing|real estate|landlords?|tenants?|property|zoning|inspections?|remodel\w*|architects?|solar|hoa)\b/gi,
  },
  {
    industry: "Logistics, Mobility & Automotive",
    modelFit: "Fleet SaaS / Supply Chain / Physical Ops",
    pattern:
      /\b(freight|trucking|logistics|supply chain|customs|tariffs?|fleet|vehicles?|nhtsa|ev|evs|automotive|ford|tesla|toyota|delivery|route|dispatch|maritime|drones?|seats?|airbags?|brakes?|steering|axle|motorists?|seat belts?|f-150|camry|model y)\b/gi,
  },
  {
    industry: "Legal, GovCon & Compliance",
    modelFit: "RegTech / GovTech / Legal AI",
    pattern: /\b(regulations?|compliance|sec|contract|rfp|lawsuits?|litigation|privacy|gdpr|copyright|patents?|trademarks?|attorneys?|legal|procurement|policy|epa|ftc)\b/gi,
  },
  {
    industry: "AI, DevTools & Cloud Infra",
    modelFit: "DevTool / Open-Core / API Infrastructure",
    pattern: /\b(llm|llms|mcp|sdk|kubernetes|docker|github|typescript|javascript|python|rust|database|postgres|sqlite|devops|ci\/cd|inference|embeddings?|huggingface|gpu|compiler|npm|observability|grafana|open-weights)\b/gi,
  },
  {
    industry: "Smart Home, Hardware & Robotics",
    modelFit: "IoT / Consumer Hardware / Robotics",
    pattern: /\b(home assistant|iot|zigbee|sensors?|hardware|robot\w*|3d print\w*|pcb|firmware|smart home|battery|batteries|thermostats?|wearables?)\b/gi,
  },
  {
    industry: "Creator, Media & Gaming",
    modelFit: "Creator Tool / Prosumer App / Indie Gaming",
    pattern: /\b(video|podcasts?|youtube|tiktok|blender|3d|steam|games?|gaming|modding|creators?|newsletters?|editing|audio|music|figma|thumbnails?|streaming|render\w*|animation)\b/gi,
  },
  {
    industry: "HR, Recruiting & Workplace Ops",
    modelFit: "B2B SaaS / Marketplace / Workforce Automation",
    pattern: /\b(recruit\w*|onboarding|hr|employees?|shift scheduling|remote work|freelanc\w*|staffing|interviews?|resumes?)\b/gi,
  },
  {
    industry: "Food, Hospitality & Local SMB",
    modelFit: "Local SMB Software / Consumer Marketplace",
    pattern:
      /\b(restaurants?|cafes?|hotels?|salons?|booking|pos|menu|catering|food|foods|food safety|grocery|hospitality|local business|small business|undeclared|allergens?|listeria|salmonella|sesame|peanuts?|dairy|milk|beverages?|snacks?|bakery|cpg|meat|poultry|seafood|frozen)\b/gi,
  },
];

const GENERIC_INDUSTRY = "Cross-Industry / General";
const DEFAULT_MODEL_FIT = "Vertical SaaS / Productized Service / Consumer Tool";

/** Count DISTINCT matched terms per vertical so one stray generic word can't decide the industry. */
function scoreIndustries(text: string): Array<{ industry: string; modelFit: string; score: number }> {
  return INDUSTRY_PATTERNS.map((rule) => {
    const hits = new Set<string>();
    for (const m of text.matchAll(rule.pattern)) hits.add(m[0].toLowerCase());
    return { industry: rule.industry, modelFit: rule.modelFit, score: hits.size };
  });
}

/**
 * Classify text into a vertical.
 * - Scores every vertical by distinct term matches (not first-rule-wins).
 * - A known, specific `fallback` (collector industryHint) gets a +2 prior, so e.g. an NHTSA recall
 *   stays Automotive and an FDA food recall stays Food unless the text STRONGLY matches elsewhere.
 * - A custom, non-catalog hint (e.g. "Automation & Ops") is kept unless another vertical scores >= 2.
 */
export function classifyIndustry(text: string, fallback = GENERIC_INDUSTRY): {
  industry: string;
  businessModelFit: string;
} {
  const scores = scoreIndustries(text);
  const hintRule = INDUSTRY_PATTERNS.find((r) => r.industry === fallback);
  const isGenericHint = !fallback || fallback === GENERIC_INDUSTRY;

  if (hintRule) {
    const hintEntry = scores.find((x) => x.industry === fallback)!;
    hintEntry.score += 2;
  }

  // Highest score wins; ties prefer the hint, then catalog order (stable sort)
  const ranked = [...scores].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.industry === fallback) return -1;
    if (b.industry === fallback) return 1;
    return 0;
  });
  const best = ranked[0];

  if (hintRule) {
    return { industry: best.industry, businessModelFit: best.modelFit };
  }
  const minScore = isGenericHint ? 1 : 2;
  if (best.score >= minScore) {
    return { industry: best.industry, businessModelFit: best.modelFit };
  }
  return { industry: isGenericHint ? GENERIC_INDUSTRY : fallback, businessModelFit: DEFAULT_MODEL_FIT };
}
