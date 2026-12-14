import type { WorkersAiBindingLike } from "./cf-env.js";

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
  /** Model used for Stage 2 atom extraction & Stage 3.5 cluster auditing (defaults to llmModel). */
  llmExtractModel: string;
  /** Model used for Stage 4 dossier synthesis (defaults to llmModel). */
  llmSynthModel: string;
  /** Model used for Stage 4C adversarial critic / YC tarpit check (defaults to llmSynthModel). */
  llmCriticModel: string;
  /** Embedding model for semantic clustering (OpenRouter / OpenAI / Gemini / Ollama). */
  llmEmbedModel: string;
  /** "heuristic" keeps extraction at $0 even when an LLM is configured (LLM used only for synthesis). */
  llmExtractMode: LlmExtractMode;
  /** Hard cap on LLM calls per pipeline run (extraction + audit + synthesis + critic combined). */
  maxLlmCallsPerRun: number;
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
  discourseForums: Array<{ name: string; baseUrl: string; industry: string }>;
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

function detectLlmProvider(env: EnvRecord): { provider: LlmProviderName; model: string } {
  const explicit = (envStr(env, "LLM_PROVIDER") || "").toLowerCase() as LlmProviderName;
  const modelEnv = envStr(env, "LLM_MODEL");
  if (explicit && ["gemini", "openrouter", "openai", "anthropic", "ollama", "none"].includes(explicit)) {
    return {
      provider: explicit,
      model: modelEnv || defaultModelFor(explicit),
    };
  }
  if (envStr(env, "GEMINI_API_KEY")) {
    return { provider: "gemini", model: modelEnv || defaultModelFor("gemini") };
  }
  if (envStr(env, "OPENROUTER_API_KEY")) {
    return { provider: "openrouter", model: modelEnv || defaultModelFor("openrouter") };
  }
  if (envStr(env, "OPENAI_API_KEY")) {
    return { provider: "openai", model: modelEnv || defaultModelFor("openai") };
  }
  if (envStr(env, "ANTHROPIC_API_KEY")) {
    return { provider: "anthropic", model: modelEnv || defaultModelFor("anthropic") };
  }
  if (envStr(env, "OLLAMA_MODEL")) {
    return { provider: "ollama", model: envStr(env, "OLLAMA_MODEL")! };
  }
  return { provider: "none", model: "deterministic-heuristic" };
}

function defaultModelFor(provider: LlmProviderName): string {
  switch (provider) {
    case "gemini":
      return "gemini-2.5-flash";
    case "openrouter":
      return "openai/gpt-4.1-mini";
    case "openai":
      return "gpt-4.1-mini";
    case "anthropic":
      return "claude-3-5-haiku-latest";
    case "ollama":
      return "llama3.1:8b";
    default:
      return "deterministic-heuristic";
  }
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
  const detected = detectLlmProvider(env);
  const stageModel = (raw: string | undefined) =>
    detected.provider === "none" ? detected.model : (raw || "").trim() || detected.model;
  const synthModel = stageModel(envStr(env, "LLM_SYNTH_MODEL"));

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
    llmProvider: detected.provider,
    llmModel: detected.model,
    llmExtractModel: stageModel(envStr(env, "LLM_EXTRACT_MODEL")),
    llmSynthModel: synthModel,
    llmCriticModel:
      detected.provider === "none" ? detected.model : (envStr(env, "LLM_CRITIC_MODEL") || "").trim() || synthModel,
    llmEmbedModel: (envStr(env, "LLM_EMBED_MODEL") || "").trim() || defaultEmbedModelFor(detected.provider),
    llmExtractMode: parseExtractMode(envStr(env, "LLM_EXTRACT_MODE")),
    maxLlmCallsPerRun: parsePositiveInt(envStr(env, "MAX_LLM_CALLS_PER_RUN"), 80),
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
    discourseForums: [
      { name: "n8n Community", baseUrl: "https://community.n8n.io", industry: "Automation & Ops" },
      { name: "Retool Community", baseUrl: "https://community.retool.com", industry: "AI, DevTools & Cloud Infra" },
      { name: "Bubble Forum", baseUrl: "https://forum.bubble.io", industry: "SMB & B2B Operations" },
      { name: "Obsidian Forum", baseUrl: "https://forum.obsidian.md", industry: "Knowledge Work" },
      { name: "Home Assistant", baseUrl: "https://community.home-assistant.io", industry: "Smart Home, Hardware & Robotics" },
    ],
    stackExchangeSites: [
      { site: "stackoverflow", industry: "AI, DevTools & Cloud Infra" },
      { site: "serverfault", industry: "AI, DevTools & Cloud Infra" },
      { site: "money", industry: "Fintech, Tax & Accounting" },
      { site: "law", industry: "Legal, GovCon & Compliance" },
      { site: "gis", industry: "Logistics, Mobility & Automotive" },
      { site: "diy", industry: "Real Estate, Construction & Trades" },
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
    appStoreIds: [
      { id: "584606479", name: "QuickBooks Accounting", category: "Fintech, Tax & Accounting" },
      { id: "371294472", name: "Shopify", category: "E-Commerce & Retail" },
      { id: "335393788", name: "Square Point of Sale", category: "Food, Hospitality & Local SMB" },
      { id: "1065812266", name: "Jobber Field Service", category: "Real Estate, Construction & Trades" },
      { id: "1006687923", name: "Housecall Pro", category: "Real Estate, Construction & Trades" },
      { id: "1232780281", name: "Notion", category: "SMB & B2B Operations" },
      { id: "1006972087", name: "Jira Cloud", category: "AI, DevTools & Cloud Infra" },
      { id: "1107711722", name: "HubSpot CRM", category: "SMB & B2B Operations" },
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
