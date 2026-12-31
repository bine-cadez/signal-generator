import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, mapWithConcurrency, parseXmlFeed } from "../utils/http.js";
import { stripHtml, truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const githubSignalsCollector: Collector = {
  descriptor: {
    id: "github_signals",
    name: "GitHub High-Reaction Issues, Rising & Abandoned OSS",
    pillar: "3_dev_friction",
    costTier: "free_no_key",
    requiredEnv: [],
    estimatedCostNote: "$0 — works keyless (60 req/hr) or 5,000 req/hr with free GITHUB_TOKEN",
    description:
      "Finds high-👍 open feature issues, fast-rising repos, and popular abandoned OSS repos (hosted/managed SaaS wedges)",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems, reportIssue }) {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
    };
    if (config.githubToken) {
      headers.Authorization = `Bearer ${config.githubToken}`;
    }

    const items: RawItemInput[] = [];
    const third = Math.max(4, Math.ceil(maxItems / 3));

    // 1. Open requests of the last 180 days that many people voted for
    try {
      const recent = new Date(Date.now() - 180 * 86400_000).toISOString().slice(0, 10);
      const issueUrl = `https://api.github.com/search/issues?q=is:open+is:issue+reactions:>25+created:>${recent}+-repo:rust-lang/rust+-repo:python/cpython+-repo:golang/go&sort=reactions&order=desc&per_page=${third}`;
      const issueData = await fetchJson<{
        items?: Array<{
          id: number;
          title: string;
          body?: string;
          html_url: string;
          comments?: number;
          reactions?: { total_count?: number; "+1"?: number };
          created_at?: string;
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
          publishedAt: issue.created_at,
          engagementScore: plusOnes + (issue.comments ?? 0) * 1.5,
          industryHint: "AI, DevTools & Cloud Infra",
          metadata: { repo: repoName, votes: plusOnes, thread: `github:${issue.id}`, comments: issue.comments, kind: "issue" },
        });
      }
    } catch (error) {
      reportIssue(error);
    }

    // 2. Newly created repos gaining rapid stars (capability enablers)
    try {
      const since = new Date(Date.now() - 45 * 86400_000).toISOString().slice(0, 10);
      const repoUrl = `https://api.github.com/search/repositories?q=created:>${since}+stars:>250&sort=stars&order=desc&per_page=${third}`;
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
          metadata: { stars: r.stargazers_count, language: r.language, topics: r.topics, kind: "rising_repo", speaker: "observer" },
        });
      }
    } catch (error) {
      reportIssue(error);
    }

    // 3. Popular abandoned OSS repos (proven demand, stale maintenance -> managed SaaS / modern fork wedge)
    try {
      const staleCutoff = new Date(Date.now() - 450 * 86400_000).toISOString().slice(0, 10);
      const abandonedUrl = `https://api.github.com/search/repositories?q=stars:>2000+pushed:<${staleCutoff}+archived:false+open_issues:>40&sort=updated&order=desc&per_page=${third}`;
      const abandonedData = await fetchJson<{
        items?: Array<{
          id: number;
          full_name: string;
          description?: string;
          html_url: string;
          stargazers_count?: number;
          open_issues_count?: number;
          pushed_at?: string;
          topics?: string[];
        }>;
      }>(abandonedUrl, { headers, userAgent: config.userAgent });

      for (const r of abandonedData.items ?? []) {
        if (!r.description || /\b(awesome|list of|interview|roadmap|course|book|cheatsheet)\b/i.test(`${r.full_name} ${r.description}`)) {
          continue;
        }
        items.push({
          source: "github_signals",
          externalId: `abandoned:${r.id}`,
          pillar: "3_dev_friction",
          defaultVectors: ["market_saturation"],
          title: `[Abandoned OSS ⭐${r.stargazers_count ?? 0} | ${r.open_issues_count ?? 0} open issues] ${r.full_name}`,
          body: `${r.description}. Last pushed: ${(r.pushed_at || "").slice(0, 10)}. ${r.open_issues_count ?? 0} open issues, ${(r.stargazers_count ?? 0).toLocaleString()} stars. Topics: ${(r.topics ?? []).join(", ")}.`,
          url: r.html_url,
          engagementScore: Math.min(80, Math.log10(Math.max(100, r.stargazers_count ?? 100)) * 14 + Math.min(25, (r.open_issues_count ?? 0) / 8)),
          industryHint: "AI, DevTools & Cloud Infra",
          metadata: { stars: r.stargazers_count, openIssues: r.open_issues_count, pushedAt: r.pushed_at, kind: "abandoned_oss", speaker: "observer" },
        });
      }
    } catch (error) {
      reportIssue(error);
    }

    return items.slice(0, maxItems);
  },
};

export const n8nGlueWorkflowsCollector: Collector = {
  descriptor: {
    id: "n8n_glue_workflows",
    name: "n8n Glue-Code Workflow Templates (Micro-SaaS Specs)",
    pillar: "3_dev_friction",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public n8n.io workflow template search JSON API",
    description:
      "Surfaces the most popular multi-app glue automations (3+ integrated tools) — repeatable workflows ripe to become standalone vertical micro-SaaS",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const rows = Math.min(maxItems, 25);
    const data = await fetchJson<{
      workflows?: Array<{
        id: number;
        name: string;
        description?: string;
        totalViews?: number;
        createdAt?: string;
        user?: { username?: string };
        nodes?: Array<{ displayName?: string; name?: string }>;
      }>;
    }>(`https://api.n8n.io/api/templates/search?rows=${rows}&page=1`, {
      userAgent: config.userAgent,
      timeoutMs: 10_000,
    });

    const items: RawItemInput[] = [];
    for (const wf of data.workflows ?? []) {
      const nodeNames = [
        ...new Set(
          (wf.nodes ?? [])
            .map((n) => (n.displayName || n.name || "").replace(/^n8n-nodes-base\./i, "").trim())
            .filter((n) => n && !/^(start|set|if|merge|code|sticky note|no operation|manual trigger|webhook|http request)$/i.test(n)),
        ),
      ];
      if (!wf.name || nodeNames.length < 2) continue;

      const views = wf.totalViews ?? 0;
      const desc = stripHtml(wf.description || wf.name);
      items.push({
        source: "n8n_glue_workflows",
        externalId: `n8n-tpl:${wf.id}`,
        pillar: "3_dev_friction",
        defaultVectors: ["pain_friction", "willingness_to_pay"],
        title: `[Glue Workflow | ${views.toLocaleString()} views] ${truncate(wf.name, 95)}`,
        body: truncate(
          `Popular multi-tool automation gluing ${nodeNames.slice(0, 6).join(" + ")} (${views.toLocaleString()} template views). Workflow: ${desc}`,
          2200,
        ),
        url: `https://n8n.io/workflows/${wf.id}/`,
        author: wf.user?.username,
        publishedAt: wf.createdAt,
        engagementScore: Math.log10(Math.max(50, views)) * 11 + nodeNames.length * 2,
        industryHint: "SMB & B2B Operations",
        metadata: { templateId: wf.id, views, integrations: nodeNames.slice(0, 8), company: nodeNames[0] },
      });
    }

    return items.sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0)).slice(0, maxItems);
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
    enabledByDefault: false,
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
    description: "Measures real weekly engineering adoption of emerging SDKs (MCP, AI agents, n8n, Supabase, Stripe, Playwright)",
    enabledByDefault: false,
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
      "posthog-js",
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
    description: "Tracks daily startup launches solely to flag crowded/saturated clone categories",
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
      // Pure market_saturation so PH launches never masquerade as pain or timing triggers
      defaultVectors: ["market_saturation" as const],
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
  n8nGlueWorkflowsCollector,
  huggingFaceCollector,
  npmVelocityCollector,
  productHuntAtomCollector,
];
