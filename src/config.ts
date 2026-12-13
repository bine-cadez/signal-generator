import "dotenv/config";
import path from "node:path";

export type LlmProviderName = "gemini" | "openrouter" | "openai" | "anthropic" | "ollama" | "none";
export type LlmExtractMode = "auto" | "heuristic";

export interface AppConfig {
  port: number;
  /** Optional bind address. Unset = Node default (all interfaces, dual-stack IPv4+IPv6). */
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
  /** Model used for Stage 2 atom extraction (defaults to llmModel). */
  llmExtractModel: string;
  /** Model used for Stage 4 dossier synthesis (defaults to llmModel). */
  llmSynthModel: string;
  /** "heuristic" keeps extraction at $0 even when an LLM is configured (LLM used only for synthesis). */
  llmExtractMode: LlmExtractMode;
  /** Hard cap on LLM calls per pipeline run (extraction + synthesis combined). */
  maxLlmCallsPerRun: number;
  geminiApiKey?: string;
  openrouterApiKey?: string;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  ollamaBaseUrl: string;
  // Optional $0 free-key government/platform APIs
  githubToken?: string;
  samGovApiKey?: string;
  regulationsGovApiKey?: string;
  censusApiKey?: string;
  fredApiKey?: string;
  youtubeApiKey?: string;
  // Optional ultra-cheap ($1-$5 PAYG, NO $30-50 subs) power-ups
  serperApiKey?: string;
  twitterApiIoKey?: string;
  exaApiKey?: string;
  jinaApiKey?: string;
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

function detectLlmProvider(): { provider: LlmProviderName; model: string } {
  const explicit = (process.env.LLM_PROVIDER || "").toLowerCase() as LlmProviderName;
  if (explicit && ["gemini", "openrouter", "openai", "anthropic", "ollama", "none"].includes(explicit)) {
    return {
      provider: explicit,
      model: process.env.LLM_MODEL || defaultModelFor(explicit),
    };
  }
  if (process.env.GEMINI_API_KEY) {
    return { provider: "gemini", model: process.env.LLM_MODEL || defaultModelFor("gemini") };
  }
  if (process.env.OPENROUTER_API_KEY) {
    return { provider: "openrouter", model: process.env.LLM_MODEL || defaultModelFor("openrouter") };
  }
  if (process.env.OPENAI_API_KEY) {
    return { provider: "openai", model: process.env.LLM_MODEL || defaultModelFor("openai") };
  }
  if (process.env.ANTHROPIC_API_KEY) {
    return { provider: "anthropic", model: process.env.LLM_MODEL || defaultModelFor("anthropic") };
  }
  if (process.env.OLLAMA_MODEL) {
    return { provider: "ollama", model: process.env.OLLAMA_MODEL };
  }
  return { provider: "none", model: "deterministic-heuristic" };
}

function defaultModelFor(provider: LlmProviderName): string {
  switch (provider) {
    case "gemini":
      return "gemini-2.5-flash";
    case "openrouter":
      return "google/gemini-2.5-flash";
    case "openai":
      return "gpt-4o-mini";
    case "anthropic":
      return "claude-3-5-haiku-latest";
    case "ollama":
      return "llama3.1:8b";
    default:
      return "deterministic-heuristic";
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

export function loadConfig(): AppConfig {
  const detected = detectLlmProvider();
  const stageModel = (raw: string | undefined) =>
    detected.provider === "none" ? detected.model : (raw || "").trim() || detected.model;
  const dbPath = process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : path.resolve(process.cwd(), "data", "signal-radar.db");

  return {
    port: Number(process.env.PORT || 3847),
    host: process.env.HOST?.trim() || undefined,
    dashboardPassword: process.env.DASHBOARD_PASSWORD || undefined,
    dashboardUser: process.env.DASHBOARD_USER?.trim() || "admin",
    dbPath,
    userAgent: process.env.USER_AGENT || "SignalRadar/1.0 contact@signalradar.local",
    cronSchedule: process.env.CRON_SCHEDULE || "0 8 * * *",
    enableCron: process.env.ENABLE_CRON === "true",
    maxItemsPerCollector: Number(process.env.MAX_ITEMS_PER_COLLECTOR || 25),
    llmProvider: detected.provider,
    llmModel: detected.model,
    llmExtractModel: stageModel(process.env.LLM_EXTRACT_MODEL),
    llmSynthModel: stageModel(process.env.LLM_SYNTH_MODEL),
    llmExtractMode: parseExtractMode(process.env.LLM_EXTRACT_MODE),
    maxLlmCallsPerRun: parsePositiveInt(process.env.MAX_LLM_CALLS_PER_RUN, 80),
    geminiApiKey: process.env.GEMINI_API_KEY || undefined,
    openrouterApiKey: process.env.OPENROUTER_API_KEY || undefined,
    openaiApiKey: process.env.OPENAI_API_KEY || undefined,
    anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434",
    githubToken: process.env.GITHUB_TOKEN || undefined,
    samGovApiKey: process.env.SAM_GOV_API_KEY || undefined,
    regulationsGovApiKey: process.env.REGULATIONS_GOV_API_KEY || undefined,
    censusApiKey: process.env.CENSUS_API_KEY || undefined,
    fredApiKey: process.env.FRED_API_KEY || undefined,
    youtubeApiKey: process.env.YOUTUBE_API_KEY || undefined,
    serperApiKey: process.env.SERPER_API_KEY || undefined,
    twitterApiIoKey: process.env.TWITTERAPI_IO_KEY || undefined,
    exaApiKey: process.env.EXA_API_KEY || undefined,
    jinaApiKey: process.env.JINA_API_KEY || undefined,
    discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || undefined,
    slackWebhookUrl: process.env.SLACK_WEBHOOK_URL || undefined,
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || undefined,
    telegramChatId: process.env.TELEGRAM_CHAT_ID || undefined,
    subreddits: (
      process.env.SUBREDDITS ||
      "smallbusiness,ecommerce,accounting,logistics,realestate,construction,healthcare,SaaS,sysadmin,freelance,personalfinance,LocalLLaMA"
    )
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    discourseForums: [
      { name: "n8n Community", baseUrl: "https://community.n8n.io", industry: "Automation & Ops" },
      { name: "Obsidian Forum", baseUrl: "https://forum.obsidian.md", industry: "Knowledge Work" },
      { name: "Home Assistant", baseUrl: "https://community.home-assistant.io", industry: "Smart Home & IoT" },
      { name: "Blender Artists", baseUrl: "https://blenderartists.org", industry: "3D & Creative" },
    ],
    stackExchangeSites: [
      { site: "stackoverflow", industry: "Software Engineering" },
      { site: "serverfault", industry: "IT & Cloud Ops" },
      { site: "money", industry: "Personal Finance & Tax" },
      { site: "law", industry: "Legal & Compliance" },
      { site: "gis", industry: "Geospatial & Logistics" },
      { site: "diy", industry: "Home & Trades" },
    ],
    atsCompanies: [
      { ats: "greenhouse", slug: "stripe", name: "Stripe" },
      { ats: "greenhouse", slug: "airbnb", name: "Airbnb" },
      { ats: "greenhouse", slug: "instacart", name: "Instacart" },
      { ats: "ashby", slug: "linear", name: "Linear" },
      { ats: "ashby", slug: "ramp", name: "Ramp" },
      { ats: "ashby", slug: "vanta", name: "Vanta" },
      { ats: "lever", slug: "palantir", name: "Palantir" },
    ],
    appStoreIds: [
      { id: "584606479", name: "QuickBooks Accounting", category: "SMB Finance" },
      { id: "371294472", name: "Shopify", category: "E-Commerce" },
      { id: "1232780281", name: "Notion", category: "Productivity" },
      { id: "547702041", name: "Tinder", category: "Consumer Social" },
    ],
    googleNewsQueries: [
      { query: '"price hike" OR "pricing backlash" OR "raises prices"', label: "Pricing Backlash" },
      { query: '"shortage" OR "supply chain bottleneck" OR "tariff impact"', label: "Supply Shocks" },
      { query: '"new regulation" OR "compliance deadline" OR "mandate takes effect"', label: "Regulatory Mandates" },
      { query: '"shutting down" OR "sunsetting" OR "discontinuing service"', label: "Product Sunsets" },
    ],
    watchPages: [
      { label: "Figma Pricing", url: "https://www.figma.com/pricing/" },
      { label: "Linear Pricing", url: "https://linear.app/pricing" },
      { label: "Vercel Pricing", url: "https://vercel.com/pricing" },
      { label: "Shopify Pricing", url: "https://www.shopify.com/pricing" },
    ],
  };
}
