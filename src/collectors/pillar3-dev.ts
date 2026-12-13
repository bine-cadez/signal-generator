import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, mapWithConcurrency, parseXmlFeed } from "../utils/http.js";
import { stripHtml, truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const githubSignalsCollector: Collector = {
  descriptor: {
    id: "github_signals",
    name: "GitHub High-Reaction Issues & Rising Repos",
    pillar: "3_dev_friction",
    costTier: "free_no_key",
    requiredEnv: [],
    estimatedCostNote: "$0 — works keyless (60 req/hr) or 5,000 req/hr with free GITHUB_TOKEN",
    description: "Finds open issues with 100+ 👍 reactions (unbuilt feature demand) and fast-rising recently created repos",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
    };
    if (config.githubToken) {
      headers.Authorization = `Bearer ${config.githubToken}`;
    }

    const items: RawItemInput[] = [];
    const half = Math.max(5, Math.ceil(maxItems / 2));

    // 1. High-reaction open feature requests / bugs
    try {
      const issueUrl = `https://api.github.com/search/issues?q=is:open+is:issue+reactions:>80&sort=updated&order=desc&per_page=${half}`;
      const issueData = await fetchJson<{
        items?: Array<{
          id: number;
          title: string;
          body?: string;
          html_url: string;
          comments?: number;
          reactions?: { total_count?: number; "+1"?: number };
          updated_at?: string;
          user?: { login?: string };
          repository_url?: string;
        }>;
      }>(issueUrl, { headers, userAgent: config.userAgent });

      for (const issue of issueData.items ?? []) {
        const repoName = issue.repository_url?.split("/repos/")[1] || "github";
        const plusOnes = issue.reactions?.["+1"] ?? issue.reactions?.total_count ?? 0;
        items.push({
          source: "github_signals",
          externalId: `issue:${issue.id}`,
          pillar: "3_dev_friction",
          defaultVectors: ["pain_friction"],
          title: `[GH Issue 👍${plusOnes} | ${repoName}] ${issue.title}`,
          body: truncate(stripHtml(issue.body || issue.title), 2500),
          url: issue.html_url,
          author: issue.user?.login,
          publishedAt: issue.updated_at,
          engagementScore: plusOnes + (issue.comments ?? 0) * 1.5,
          industryHint: "AI, DevTools & Cloud Infra",
          metadata: { repo: repoName, reactions: plusOnes, comments: issue.comments },
        });
      }
    } catch {
      // Rate limit resilience
    }

    // 2. Newly created repos gaining rapid stars (capability enablers)
    try {
      const since = new Date(Date.now() - 45 * 86400_000).toISOString().slice(0, 10);
      const repoUrl = `https://api.github.com/search/repositories?q=created:>${since}+stars:>250&sort=stars&order=desc&per_page=${half}`;
      const repoData = await fetchJson<{
        items?: Array<{
          id: number;
          full_name: string;
          description?: string;
          html_url: string;
          stargazers_count?: number;
          language?: string;
          topics?: string[];
          created_at?: string;
        }>;
      }>(repoUrl, { headers, userAgent: config.userAgent });

      for (const r of repoData.items ?? []) {
        items.push({
          source: "github_signals",
          externalId: `repo:${r.id}`,
          pillar: "3_dev_friction",
          defaultVectors: ["capability_enabler", "timing_trigger"],
          title: `[Rising OSS ⭐${r.stargazers_count ?? 0}] ${r.full_name}`,
          body: `${r.description || r.full_name}. Language: ${r.language || "mixed"}. Topics: ${(r.topics ?? []).join(", ")}`,
          url: r.html_url,
          publishedAt: r.created_at,
          engagementScore: (r.stargazers_count ?? 0) / 10,
          industryHint: "AI, DevTools & Cloud Infra",
          metadata: { stars: r.stargazers_count, language: r.language, topics: r.topics },
        });
      }
    } catch {
      // Rate limit resilience
    }

    return items.slice(0, maxItems);
  },
};

export const huggingFaceCollector: Collector = {
  descriptor: {
    id: "huggingface_trending",
    name: "Hugging Face Trending Models & Spaces",
    pillar: "3_dev_friction",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public Hugging Face Hub REST API",
    description: "Tracks newly trending open models & interactive Spaces — shows what workflows just became 100x cheaper to automate",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const half = Math.max(5, Math.ceil(maxItems / 2));
    const items: RawItemInput[] = [];

    const [models, spaces] = await Promise.all([
      fetchJson<
        Array<{
          id: string;
          pipeline_tag?: string;
          likes?: number;
          downloads?: number;
          trendingScore?: number;
          tags?: string[];
          lastModified?: string;
        }>
      >(`https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=${half}`, {
        userAgent: config.userAgent,
      }).catch(() => []),
      fetchJson<
        Array<{
          id: string;
          sdk?: string;
          likes?: number;
          trendingScore?: number;
          tags?: string[];
          lastModified?: string;
        }>
      >(`https://huggingface.co/api/spaces?sort=trendingScore&direction=-1&limit=${half}`, {
        userAgent: config.userAgent,
      }).catch(() => []),
    ]);

    for (const m of models) {
      items.push({
        source: "huggingface_trending",
        externalId: `model:${m.id}`,
        pillar: "3_dev_friction",
        defaultVectors: ["capability_enabler"],
        title: `[HF Model | ${m.pipeline_tag || "multimodal"}] ${m.id}`,
        body: `Trending open-weights model (${m.pipeline_tag || "general"}). Downloads: ${(m.downloads ?? 0).toLocaleString()}, Likes: ${m.likes ?? 0}. Tags: ${(m.tags ?? []).slice(0, 10).join(", ")}.`,
        url: `https://huggingface.co/${m.id}`,
        publishedAt: m.lastModified,
        engagementScore: (m.trendingScore ?? m.likes ?? 10) / 5,
        industryHint: "AI, DevTools & Cloud Infra",
        metadata: { kind: "model", pipelineTag: m.pipeline_tag, downloads: m.downloads, likes: m.likes },
      });
    }

    for (const s of spaces) {
      items.push({
        source: "huggingface_trending",
        externalId: `space:${s.id}`,
        pillar: "3_dev_friction",
        defaultVectors: ["capability_enabler", "market_saturation"],
        title: `[HF Space] ${s.id}`,
        body: `Trending live AI demo Space (${s.sdk || "app"}). Likes: ${s.likes ?? 0}. Tags: ${(s.tags ?? []).slice(0, 10).join(", ")}.`,
        url: `https://huggingface.co/spaces/${s.id}`,
        publishedAt: s.lastModified,
        engagementScore: (s.trendingScore ?? s.likes ?? 10) / 4,
        industryHint: "AI, DevTools & Cloud Infra",
        metadata: { kind: "space", sdk: s.sdk, likes: s.likes },
      });
    }

    return items.slice(0, maxItems);
  },
};

export const npmVelocityCollector: Collector = {
  descriptor: {
    id: "npm_velocity",
    name: "npm Ecosystem Velocity Tracker",
    pillar: "3_dev_friction",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public npm Downloads API",
    description: "Measures real weekly engineering adoption of emerging SDKs (MCP, AI agents, local-first DBs, scraping, payments)",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config }) {
    const packages = [
      "@modelcontextprotocol/sdk",
      "ai",
      "hono",
      "playwright",
      "stripe",
      "drizzle-orm",
      "@langchain/langgraph",
      "n8n",
      "supabase",
      "puppeteer",
    ];
    const items: RawItemInput[] = [];

    await mapWithConcurrency(packages, 4, async (pkg) => {
      try {
        const data = await fetchJson<{ downloads: number; start: string; end: string; package: string }>(
          `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(pkg)}`,
          { userAgent: config.userAgent },
        );
        items.push({
          source: "npm_velocity",
          externalId: `${pkg}:${data.end}`,
          pillar: "3_dev_friction",
          defaultVectors: ["capability_enabler", "willingness_to_pay"],
          title: `[npm Velocity] ${pkg}: ${data.downloads.toLocaleString()} weekly downloads`,
          // Keep the body package-specific: shared template prose made unrelated packages cluster together
          body: `${pkg}: ${data.downloads.toLocaleString()} npm downloads (${data.start} to ${data.end}).`,
          url: `https://www.npmjs.com/package/${pkg}`,
          publishedAt: new Date().toISOString(),
          engagementScore: Math.log10(Math.max(10, data.downloads)) * 10,
          industryHint: "AI, DevTools & Cloud Infra",
          metadata: { ...data, package: pkg },
        });
      } catch (error) {
        console.warn(`[npm_velocity] ${pkg}: ${error instanceof Error ? error.message.slice(0, 140) : String(error)}`);
      }
    });

    return items;
  },
};

export const productHuntAtomCollector: Collector = {
  descriptor: {
    id: "producthunt_launches",
    name: "Product Hunt Daily Launches (Saturation Radar)",
    pillar: "3_dev_friction",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official Product Hunt Atom feed (no OAuth required)",
    description: "Tracks daily startup launches to flag crowded/saturated categories and spot adjacent gaps",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const xml = await fetchText("https://www.producthunt.com/feed", { userAgent: config.userAgent });
    const entries = parseXmlFeed(xml);

    return entries.slice(0, maxItems).map((e) => ({
      source: "producthunt_launches",
      externalId: e.id,
      pillar: "3_dev_friction" as const,
      defaultVectors: ["market_saturation" as const, "timing_trigger" as const],
      title: `[Product Hunt] ${e.title}`,
      body: stripHtml(e.summary || e.title),
      url: e.link,
      author: e.author,
      publishedAt: e.publishedAt,
      engagementScore: 15,
    }));
  },
};

export const pillar3Collectors: Collector[] = [
  githubSignalsCollector,
  huggingFaceCollector,
  npmVelocityCollector,
  productHuntAtomCollector,
];
