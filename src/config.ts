import type { WorkersAiBindingLike } from "./cf-env.js";
import { stageModels, type LlmStage } from "./llm/models.js";

export type LlmProviderName = "gemini" | "openrouter" | "openai" | "anthropic" | "ollama" | "none";
export type LlmExtractMode = "auto" | "heuristic";

export type EnvRecord = Record<string, unknown>;

export interface AppConfig {
  port: number;
  /** Optional bind address (Node only). Unset = all interfaces, dual-stack IPv4+IPv6. */
  host?: string;
  /** Optional dashboard/API password. When set, every route except GET /api/health requires auth. */
  dashboardPassword?: string;
  dashboardUser: string;
  dbPath: string;
  userAgent: string;
  cronSchedule: string;
  enableCron: boolean;
  maxItemsPerCollector: number;
  // LLM provider settings (all optional - $0 offline/prompt-pack mode works out of the box)
  llmProvider: LlmProviderName;
  llmModel: string;
  /** Reads quotes out of raw items and audits themes. Default: LLM_MODEL, else the provider's stage default. */
  llmExtractModel: string;
  /** Writes the briefs. Default: LLM_MODEL, else the provider's stage default. */
  llmSynthModel: string;
  /** Attacks the briefs. Default: LLM_SYNTH_MODEL, then LLM_MODEL, else the provider's stage default. */
  llmCriticModel: string;
  /** Embedding model for semantic clustering (OpenRouter / OpenAI / Gemini / Ollama). */
  llmEmbedModel: string;
  /** "heuristic" keeps extraction at $0 even when an LLM is configured (LLM used only for synthesis). */
  llmExtractMode: LlmExtractMode;
  /** Hard cap on LLM calls per pipeline run (extraction + audit + synthesis + critic combined). */
  maxLlmCallsPerRun: number;
  /** Stop LLM spending in a run at this many USD (0 = no limit). Only OpenRouter reports costs. */
  maxLlmCostPerRunUsd: number;
  geminiApiKey?: string;
  openrouterApiKey?: string;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  ollamaBaseUrl: string;
  /** Optional Cloudflare Workers AI binding for $0 edge embeddings (@cf/baai/bge-base-en-v1.5). */
  workersAi?: WorkersAiBindingLike;
  // Optional $0 free-key government/platform APIs
  githubToken?: string;
  samGovApiKey?: string;
  regulationsGovApiKey?: string;
  censusApiKey?: string;
  fredApiKey?: string;
  youtubeApiKey?: string;
  // Optional ultra-cheap ($0 free tiers or $1-$5 PAYG, NO $30-50 subs) power-ups
  serperApiKey?: string;
  twitterApiIoKey?: string;
  exaApiKey?: string;
  jinaApiKey?: string;
  apifyToken?: string;
  // Optional digest notification webhooks (all $0)
  discordWebhookUrl?: string;
  slackWebhookUrl?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  // Default cross-industry watchlists (not limited to software!)
  subreddits: string[];
  /** `product` names an entry in collectors/platforms.ts; `ideas` is the board (slug/id) where its customers vote on requests. */
  discourseForums: Array<{ name: string; baseUrl: string; industry: string; product?: string; ideas?: string }>;
  stackExchangeSites: Array<{ site: string; industry: string }>;
  atsCompanies: Array<{ ats: "greenhouse" | "lever" | "ashby"; slug: string; name: string }>;
  appStoreIds: Array<{ id: string; name: string; category: string }>;
  googleNewsQueries: Array<{ query: string; label: string }>;
  watchPages: Array<{ label: string; url: string }>;
}

function getDefaultEnv(): EnvRecord {
  const proc = (globalThis as { process?: { env?: EnvRecord } }).process;
  return proc?.env ?? {};
}

function envStr(env: EnvRecord, key: string): string | undefined {
  const v = env[key];
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

const LLM_PROVIDERS: readonly LlmProviderName[] = ["gemini", "openrouter", "openai", "anthropic", "ollama", "none"];

/** `model` is what the user chose with LLM_MODEL (or OLLAMA_MODEL); undefined means use the stage defaults. */
function detectLlmProvider(env: EnvRecord): { provider: LlmProviderName; model?: string } {
  const explicit = (envStr(env, "LLM_PROVIDER") || "").toLowerCase() as LlmProviderName;
  const model = envStr(env, "LLM_MODEL")?.trim() || undefined;
  const ollamaModel = envStr(env, "OLLAMA_MODEL");
  if (LLM_PROVIDERS.includes(explicit)) return { provider: explicit, model: model ?? (explicit === "ollama" ? ollamaModel : undefined) };
  if (envStr(env, "GEMINI_API_KEY")) return { provider: "gemini", model };
  if (envStr(env, "OPENROUTER_API_KEY")) return { provider: "openrouter", model };
  if (envStr(env, "OPENAI_API_KEY")) return { provider: "openai", model };
  if (envStr(env, "ANTHROPIC_API_KEY")) return { provider: "anthropic", model };
  if (ollamaModel) return { provider: "ollama", model: ollamaModel };
  return { provider: "none" };
}

function defaultEmbedModelFor(provider: LlmProviderName): string {
  switch (provider) {
    case "gemini":
      return "gemini-embedding-001";
    case "openrouter":
      return "openai/text-embedding-3-small";
    case "openai":
      return "text-embedding-3-small";
    case "ollama":
      return "nomic-embed-text";
    default:
      return "";
  }
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function parseUsd(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function parseExtractMode(raw: string | undefined): LlmExtractMode {
  return (raw || "").trim().toLowerCase() === "heuristic" ? "heuristic" : "auto";
}

function extractWorkersAi(env: EnvRecord): WorkersAiBindingLike | undefined {
  const ai = env.AI;
  if (ai && typeof ai === "object" && typeof (ai as { run?: unknown }).run === "function") {
    return ai as WorkersAiBindingLike;
  }
  return undefined;
}

/**
 * Runtime-agnostic configuration loader.
 * - In Cloudflare Workers / Workflows: pass the Worker `env` binding object (`loadConfig(env)`).
 * - In Node CLI / server / Vitest: omit `env` to read from `process.env`.
 */
export function loadConfig(env: EnvRecord = getDefaultEnv()): AppConfig {
  const llm = detectLlmProvider(env);
  const stageModel = (stage: LlmStage, ...chosen: Array<string | undefined>) =>
    llm.provider === "none"
      ? "deterministic-heuristic"
      : chosen.find((m) => m?.trim())?.trim() || llm.model || stageModels(llm.provider, stage)[0];
  const synthEnv = envStr(env, "LLM_SYNTH_MODEL");

  return {
    port: Number(envStr(env, "PORT") || 3847),
    host: envStr(env, "HOST")?.trim() || undefined,
    dashboardPassword: envStr(env, "DASHBOARD_PASSWORD"),
    dashboardUser: envStr(env, "DASHBOARD_USER")?.trim() || "admin",
    dbPath: envStr(env, "DB_PATH") || "./data/signal-radar.db",
    userAgent: envStr(env, "USER_AGENT") || "SignalRadar/2.0 (contact@signalradar.local)",
    cronSchedule: envStr(env, "CRON_SCHEDULE") || "0 8 * * 1,3,5",
    enableCron: envStr(env, "ENABLE_CRON") === "true",
    maxItemsPerCollector: Number(envStr(env, "MAX_ITEMS_PER_COLLECTOR") || 25),
    llmProvider: llm.provider,
    llmModel: stageModel("synth"),
    llmExtractModel: stageModel("extract", envStr(env, "LLM_EXTRACT_MODEL")),
    llmSynthModel: stageModel("synth", synthEnv),
    llmCriticModel: stageModel("critic", envStr(env, "LLM_CRITIC_MODEL"), synthEnv),
    llmEmbedModel: (envStr(env, "LLM_EMBED_MODEL") || "").trim() || defaultEmbedModelFor(llm.provider),
    llmExtractMode: parseExtractMode(envStr(env, "LLM_EXTRACT_MODE")),
    maxLlmCallsPerRun: parsePositiveInt(envStr(env, "MAX_LLM_CALLS_PER_RUN"), 160),
    maxLlmCostPerRunUsd: parseUsd(envStr(env, "MAX_LLM_COST_PER_RUN_USD"), 1.5),
    geminiApiKey: envStr(env, "GEMINI_API_KEY"),
    openrouterApiKey: envStr(env, "OPENROUTER_API_KEY"),
    openaiApiKey: envStr(env, "OPENAI_API_KEY"),
    anthropicApiKey: envStr(env, "ANTHROPIC_API_KEY"),
    ollamaBaseUrl: envStr(env, "OLLAMA_BASE_URL") || "http://127.0.0.1:11434",
    workersAi: extractWorkersAi(env),
    githubToken: envStr(env, "GITHUB_TOKEN"),
    samGovApiKey: envStr(env, "SAM_GOV_API_KEY"),
    regulationsGovApiKey: envStr(env, "REGULATIONS_GOV_API_KEY"),
    censusApiKey: envStr(env, "CENSUS_API_KEY"),
    fredApiKey: envStr(env, "FRED_API_KEY"),
    youtubeApiKey: envStr(env, "YOUTUBE_API_KEY"),
    serperApiKey: envStr(env, "SERPER_API_KEY"),
    twitterApiIoKey: envStr(env, "TWITTERAPI_IO_KEY"),
    exaApiKey: envStr(env, "EXA_API_KEY"),
    jinaApiKey: envStr(env, "JINA_API_KEY"),
    apifyToken: envStr(env, "APIFY_TOKEN"),
    discordWebhookUrl: envStr(env, "DISCORD_WEBHOOK_URL"),
    slackWebhookUrl: envStr(env, "SLACK_WEBHOOK_URL"),
    telegramBotToken: envStr(env, "TELEGRAM_BOT_TOKEN"),
    telegramChatId: envStr(env, "TELEGRAM_CHAT_ID"),
    subreddits: (
      envStr(env, "SUBREDDITS") ||
      "smallbusiness,accounting,bookkeeping,ecommerce,shopify,msp,sysadmin,propertymanagement,contractors,freightbrokers,SaaS,freelance"
    )
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    // Forums of products that businesses pay for. Add hobby forums as watch targets if you want them.
    discourseForums: [
      { name: "Shopify Community", baseUrl: "https://community.shopify.com", industry: "E-Commerce & Retail", product: "shopify" },
      { name: "QuickFile (UK accounting)", baseUrl: "https://community.quickfile.co.uk", industry: "Fintech, Tax & Accounting", product: "quickfile", ideas: "feature/2" },
      { name: "Make Community", baseUrl: "https://community.make.com", industry: "Automation & Ops", product: "make" },
      { name: "n8n Community", baseUrl: "https://community.n8n.io", industry: "Automation & Ops", product: "n8n", ideas: "feature-requests/5" },
      { name: "Asana Forum", baseUrl: "https://forum.asana.com", industry: "SMB & B2B Operations", product: "asana", ideas: "product-feedback/20" },
      { name: "Bubble Forum", baseUrl: "https://forum.bubble.io", industry: "SMB & B2B Operations", product: "bubble" },
      { name: "Glide Community", baseUrl: "https://community.glideapps.com", industry: "SMB & B2B Operations", product: "glide", ideas: "feature-requests/9" },
      { name: "Coda Community", baseUrl: "https://community.coda.io", industry: "SMB & B2B Operations", product: "coda", ideas: "suggestionbox/7" },
      { name: "Retool Community", baseUrl: "https://community.retool.com", industry: "AI, DevTools & Cloud Infra", product: "retool" },
      { name: "Auth0 Community", baseUrl: "https://community.auth0.com", industry: "AI, DevTools & Cloud Infra", product: "auth0", ideas: "feedback/95" },
      { name: "Ghost Forum", baseUrl: "https://forum.ghost.org", industry: "Creator, Media & Gaming", product: "ghost", ideas: "ideas/5" },
    ],
    // People asking for software, and admins of platforms with paid ecosystems
    stackExchangeSites: [
      { site: "softwarerecs", industry: "SMB & B2B Operations" },
      { site: "webapps", industry: "SMB & B2B Operations" },
      { site: "salesforce", industry: "SMB & B2B Operations" },
      { site: "magento", industry: "E-Commerce & Retail" },
    ],
    atsCompanies: [
      { ats: "greenhouse", slug: "stripe", name: "Stripe" },
      { ats: "greenhouse", slug: "shopify", name: "Shopify" },
      { ats: "greenhouse", slug: "gusto", name: "Gusto" },
      { ats: "greenhouse", slug: "toast", name: "Toast" },
      { ats: "ashby", slug: "linear", name: "Linear" },
      { ats: "ashby", slug: "ramp", name: "Ramp" },
      { ats: "ashby", slug: "vanta", name: "Vanta" },
      { ats: "ashby", slug: "deel", name: "Deel" },
    ],
    // Ids checked against the App Store on 2026-12-31
    appStoreIds: [
      { id: "1014146758", name: "Jobber", category: "Real Estate, Construction & Trades" },
      { id: "692833651", name: "Housecall Pro", category: "Real Estate, Construction & Trades" },
      { id: "1629928933", name: "ServiceTitan Field", category: "Real Estate, Construction & Trades" },
      { id: "1037989976", name: "ServiceTitan Mobile", category: "Real Estate, Construction & Trades" },
      { id: "1575955293", name: "FieldPulse", category: "Real Estate, Construction & Trades" },
      { id: "1469769810", name: "Workiz", category: "Real Estate, Construction & Trades" },
      { id: "504370616", name: "Buildertrend", category: "Real Estate, Construction & Trades" },
      { id: "960043499", name: "CompanyCam", category: "Real Estate, Construction & Trades" },
      { id: "1249069756", name: "Skimmer", category: "Real Estate, Construction & Trades" },
      { id: "1057763031", name: "AppFolio Property Manager", category: "Real Estate, Construction & Trades" },
      { id: "1632249196", name: "TurboTenant", category: "Real Estate, Construction & Trades" },
      { id: "1187683543", name: "RentRedi", category: "Real Estate, Construction & Trades" },
      { id: "1237641501", name: "Hostaway", category: "Real Estate, Construction & Trades" },
      { id: "1344816619", name: "Guesty", category: "Real Estate, Construction & Trades" },
      { id: "1475679185", name: "Hospitable", category: "Real Estate, Construction & Trades" },
      { id: "335393788", name: "Square Point of Sale", category: "Food, Hospitality & Local SMB" },
      { id: "1023050786", name: "Square Appointments", category: "Food, Hospitality & Local SMB" },
      { id: "969311778", name: "Clover Go", category: "Food, Hospitality & Local SMB" },
      { id: "6444586410", name: "Toast Now", category: "Food, Hospitality & Local SMB" },
      { id: "346778559", name: "Vagaro Pro", category: "Food, Hospitality & Local SMB" },
      { id: "1081286979", name: "GlossGenius", category: "Food, Hospitality & Local SMB" },
      { id: "725335996", name: "Booksy Biz", category: "Food, Hospitality & Local SMB" },
      { id: "1455346253", name: "Fresha for business", category: "Food, Hospitality & Local SMB" },
      { id: "599125654", name: "Mindbody Business", category: "Food, Hospitality & Local SMB" },
      { id: "371294472", name: "Shopify", category: "E-Commerce & Retail" },
      { id: "972151811", name: "ShipStation", category: "E-Commerce & Retail" },
      { id: "1534619962", name: "Etsy Seller", category: "E-Commerce & Retail" },
      { id: "1612168777", name: "Vendoo", category: "E-Commerce & Retail" },
      { id: "584606479", name: "QuickBooks Accounting", category: "Fintech, Tax & Accounting" },
      { id: "1052884030", name: "FreshBooks", category: "Fintech, Tax & Accounting" },
      { id: "881629660", name: "Wave", category: "Fintech, Tax & Accounting" },
      { id: "985378916", name: "Everlance", category: "Fintech, Tax & Accounting" },
      { id: "1232780281", name: "Notion", category: "SMB & B2B Operations" },
      { id: "1107711722", name: "HubSpot CRM", category: "SMB & B2B Operations" },
      { id: "1035199750", name: "WhenToWork", category: "SMB & B2B Operations" },
      { id: "1104772757", name: "HoneyBook", category: "SMB & B2B Operations" },
      { id: "686777370", name: "Clio", category: "SMB & B2B Operations" },
      { id: "327370808", name: "Planning Center Services", category: "SMB & B2B Operations" },
      { id: "738207604", name: "SimplePractice", category: "Healthcare & Biotech" },
      { id: "6749870103", name: "TherapyNotes", category: "Healthcare & Biotech" },
      { id: "1006972087", name: "Jira Cloud", category: "AI, DevTools & Cloud Infra" },
      { id: "1485646310", name: "Kajabi", category: "Creator, Media & Gaming" },
    ],
    googleNewsQueries: [
      { query: '"price hike" OR "pricing backlash" OR "raises prices" software OR SaaS OR cloud', label: "Pricing Backlash" },
      { query: '"shutting down" OR "sunsetting" OR "discontinuing" software OR app OR API', label: "Product Sunsets" },
      { query: '"compliance deadline" OR "new mandate" OR "reporting rule" small business OR employers', label: "Compliance Deadlines" },
      { query: '"private equity acquires" OR "migrating off" software OR ERP OR CRM', label: "Incumbent Churn Catalysts" },
    ],
    watchPages: [
      { label: "Figma Pricing", url: "https://www.figma.com/pricing/" },
      { label: "Linear Pricing", url: "https://linear.app/pricing" },
      { label: "Vercel Pricing", url: "https://vercel.com/pricing" },
      { label: "Shopify Pricing", url: "https://www.shopify.com/pricing" },
      { label: "QuickBooks Pricing", url: "https://quickbooks.intuit.com/pricing/" },
    ],
  };
}
