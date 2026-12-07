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
]);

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
    pattern: /\b(fda|clinical|patient|hospital|medical|pharma|biotech|hipaa|ehr|clinic|dental|therap|drug|recall|nih|diagnostic|telehealth)\b/i,
  },
  {
    industry: "Fintech, Tax & Accounting",
    modelFit: "B2B SaaS / Consumer Fintech / Bookkeeping Automation",
    pattern: /\b(bank|credit|mortgage|loan|cfpb|fintech|invoice|quickbooks|accounting|tax|payroll|stripe|payment|billing|debt|insurance|audit|fraud|crypto|treasury)\b/i,
  },
  {
    industry: "E-Commerce & Retail",
    modelFit: "Merchant App / D2C Brand / Supply Chain Tool",
    pattern: /\b(shopify|amazon|ecommerce|e-commerce|woocommerce|dropship|inventory|fulfillment|warehouse|checkout|storefront|sku|retail|merchant|shipping|returns)\b/i,
  },
  {
    industry: "Real Estate, Construction & Trades",
    modelFit: "Local Service / Vertical SaaS / Proptech",
    pattern: /\b(permit|construction|contractor|hvac|plumb|electrician|roofing|real estate|landlord|tenant|property|zoning|inspection|remodel|architect|solar|hoa)\b/i,
  },
  {
    industry: "Logistics, Mobility & Automotive",
    modelFit: "Fleet SaaS / Supply Chain / Physical Ops",
    pattern: /\b(freight|trucking|logistics|supply chain|customs|tariff|fleet|vehicle|nhtsa|ev|automotive|ford|tesla|toyota|delivery|route|dispatch|port|maritime|drone)\b/i,
  },
  {
    industry: "Legal, GovCon & Compliance",
    modelFit: "RegTech / GovTech / Legal AI",
    pattern: /\b(regulation|compliance|sec|federal|contract|rfp|lawsuit|litigation|privacy|gdpr|copyright|patent|trademark|attorney|legal|procurement|agency|policy|epa|ftc)\b/i,
  },
  {
    industry: "AI, DevTools & Cloud Infra",
    modelFit: "DevTool / Open-Core / API Infrastructure",
    pattern: /\b(llm|agent|mcp|api|sdk|kubernetes|docker|github|typescript|python|rust|database|postgres|sqlite|cloud|devops|ci\/cd|inference|embedding|huggingface|gpu|model|compiler)\b/i,
  },
  {
    industry: "Smart Home, Hardware & Robotics",
    modelFit: "IoT / Consumer Hardware / Robotics",
    pattern: /\b(home assistant|iot|zigbee|matter|sensor|hardware|robot|3d print|pcb|firmware|smart home|battery|energy|thermostat|camera|wearable)\b/i,
  },
  {
    industry: "Creator, Media & Gaming",
    modelFit: "Creator Tool / Prosumer App / Indie Gaming",
    pattern: /\b(video|podcast|youtube|tiktok|blender|3d|steam|game|modding|creator|newsletter|editing|audio|music|design|figma|thumbnail|streaming)\b/i,
  },
  {
    industry: "HR, Recruiting & Workplace Ops",
    modelFit: "B2B SaaS / Marketplace / Workforce Automation",
    pattern: /\b(hiring|recruiting|onboarding|payroll|hr|employee|shift|scheduling|remote work|freelance|contractor|staffing|interview|resume)\b/i,
  },
  {
    industry: "Food, Hospitality & Local SMB",
    modelFit: "Local SMB Software / Consumer Marketplace",
    pattern: /\b(restaurant|cafe|hotel|salon|booking|pos|menu|catering|food safety|grocery|hospitality|local business|small business)\b/i,
  },
];

export function classifyIndustry(text: string, fallback = "Cross-Industry / General"): {
  industry: string;
  businessModelFit: string;
} {
  for (const rule of INDUSTRY_PATTERNS) {
    if (rule.pattern.test(text)) {
      return { industry: rule.industry, businessModelFit: rule.modelFit };
    }
  }
  return { industry: fallback, businessModelFit: "Vertical SaaS / Productized Service / Consumer Tool" };
}
