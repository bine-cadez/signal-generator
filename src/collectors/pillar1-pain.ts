import type { RawItemInput } from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { checkPublicHttpUrl } from "../utils/net.js";
import { stripHtml, truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

const PAIN_REGEX =
  /\b(wish there was|is there a|alternative to|switched away|switched to|stopped using|hate how|so broken|nightmare|manually|spreadsheet|excel|why is there no|why does|paying too much|paying for|price hike|need a better|anyone know|looking for a|frustrat|annoying|wasting hours|pain point|broken|scam|terrible|outage|deprecated|exhausted|impossible to|can't figure out)\b/i;

export const hnAlgoliaCollector: Collector = {
  descriptor: {
    id: "hn_algolia",
    name: "Hacker News (Algolia Search)",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated Algolia REST API",
    description: "Ask HN pain threads, tool requests, switching discussions, and Show HN critiques",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const queries = [
      { q: "alternative to", tags: "story" },
      { q: "wish there was", tags: "ask_hn" },
      { q: "pricing", tags: "story" },
      { q: "Ask HN:", tags: "ask_hn" },
    ];
    const perQuery = Math.max(4, Math.ceil(maxItems / queries.length));
    const items: RawItemInput[] = [];
    const seen = new Set<string>();

    await mapWithConcurrency(queries, 2, async ({ q, tags }) => {
      try {
        const url = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q)}&tags=${tags}&hitsPerPage=${perQuery}`;
        const data = await fetchJson<{
          hits: Array<{
            objectID: string;
            title?: string;
            story_text?: string;
            url?: string;
            author?: string;
            points?: number;
            num_comments?: number;
            created_at?: string;
          }>;
        }>(url, { userAgent: config.userAgent });

        for (const hit of data.hits ?? []) {
          if (!hit.title || seen.has(hit.objectID)) continue;
          seen.add(hit.objectID);
          items.push({
            source: "hn_algolia",
            externalId: hit.objectID,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction", "timing_trigger"],
            title: hit.title,
            body: stripHtml(hit.story_text || hit.title),
            url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
            author: hit.author,
            publishedAt: hit.created_at,
            engagementScore: (hit.points ?? 0) + (hit.num_comments ?? 0) * 1.5,
            metadata: { externalUrl: hit.url, points: hit.points, numComments: hit.num_comments, query: q },
          });
        }
      } catch {
        // Ignore single sub-query error
      }
    });

    return items.slice(0, maxItems);
  },
};

export const redditArcticShiftCollector: Collector = {
  descriptor: {
    id: "reddit_arctic_shift",
    name: "Reddit via Arctic Shift (Multi-Vertical)",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — Arctic Shift public archive API (no Reddit OAuth/RSS needed)",
    description: "Recent pain posts across small business, trades, healthcare, e-commerce, finance, logistics & tech subreddits",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems }) {
    const customSubs = (await repo.listWatchTargets("subreddit")).map((t) => t.target);
    const subreddits = [...new Set([...config.subreddits, ...customSubs])].slice(0, 12);
    const perSub = Math.max(2, Math.ceil(maxItems / subreddits.length) + 1);
    const items: RawItemInput[] = [];

    await mapWithConcurrency(subreddits, 3, async (subreddit) => {
      try {
        const url = `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(subreddit)}&limit=${perSub}`;
        const data = await fetchJson<{
          data?: Array<{
            id: string;
            subreddit: string;
            title?: string;
            selftext?: string;
            permalink?: string;
            author?: string;
            score?: number;
            num_comments?: number;
            created_utc?: number;
          }>;
        }>(url, { userAgent: config.userAgent, timeoutMs: 10_000 });

        for (const p of data.data ?? []) {
          if (!p.title || p.selftext === "[removed]" || p.selftext === "[deleted]") continue;
          const body = truncate(stripHtml(p.selftext || p.title), 3000);
          items.push({
            source: "reddit_arctic_shift",
            externalId: p.id,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction"],
            title: `[r/${p.subreddit}] ${p.title}`,
            body,
            url: p.permalink ? `https://www.reddit.com${p.permalink}` : `https://www.reddit.com/r/${p.subreddit}/comments/${p.id}`,
            author: p.author,
            publishedAt: p.created_utc ? new Date(p.created_utc * 1000).toISOString() : undefined,
            engagementScore: (p.score ?? 1) + (p.num_comments ?? 0) * 2,
            industryHint: subredditToIndustry(p.subreddit),
            metadata: { subreddit: p.subreddit, score: p.score, numComments: p.num_comments },
          });
        }
      } catch {
        // Resilient per-subreddit fetch
      }
    });

    return items.slice(0, maxItems * 2);
  },
};

export const blueskyJetstreamCollector: Collector = {
  descriptor: {
    id: "bluesky_jetstream",
    name: "Bluesky Live Jetstream Firehose",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — live AT Protocol JSON WebSocket firehose",
    description: "Samples the live Bluesky public firehose for real-time complaints, wishes, and tool requests",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ maxItems }) {
    const items: RawItemInput[] = [];
    const seen = new Set<string>();
    const targetCount = Math.min(maxItems, 20);
    const listenMs = 6500;

    await new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (!finished) {
          finished = true;
          resolve();
        }
      };

      try {
        const ws = new WebSocket(
          "wss://jetstream2.us-east.bsky.network/subscribe?wantedCollections=app.bsky.feed.post",
        );
        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {}
          done();
        }, listenMs);

        ws.onmessage = (event) => {
          if (typeof event.data !== "string") return;
          try {
            const msg = JSON.parse(event.data) as {
              did?: string;
              kind?: string;
              commit?: {
                operation?: string;
                rkey?: string;
                record?: { text?: string; langs?: string[]; createdAt?: string };
              };
            };
            if (msg.kind !== "commit" || msg.commit?.operation !== "create") return;
            const text = msg.commit.record?.text?.trim();
            const langs = msg.commit.record?.langs ?? [];
            if (!text || text.length < 35) return;
            if (langs.length > 0 && !langs.some((l) => l.startsWith("en"))) return;
            if (!PAIN_REGEX.test(text)) return;

            const extId = `${msg.did}:${msg.commit.rkey}`;
            if (seen.has(extId)) return;
            seen.add(extId);

            items.push({
              source: "bluesky_jetstream",
              externalId: extId,
              pillar: "1_direct_pain",
              defaultVectors: ["pain_friction"],
              title: truncate(text.replace(/\s+/g, " "), 120),
              body: text,
              url: `https://bsky.app/profile/${msg.did}/post/${msg.commit.rkey}`,
              author: msg.did,
              publishedAt: msg.commit.record?.createdAt,
              engagementScore: 10,
              metadata: { did: msg.did, langs },
            });

            if (items.length >= targetCount) {
              clearTimeout(timer);
              ws.close();
              done();
            }
          } catch {
            // Skip malformed event
          }
        };

        ws.onerror = () => {
          clearTimeout(timer);
          done();
        };
        ws.onclose = () => {
          clearTimeout(timer);
          done();
        };
      } catch {
        done();
      }
    });

    return items;
  },
};

export const stackExchangeCollector: Collector = {
  descriptor: {
    id: "stackexchange",
    name: "Stack Exchange Multi-Domain Q&A",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official Stack Exchange REST API v2.3",
    description: "High-activity recurring questions across code, cloud ops, personal finance, law, GIS & trades/DIY",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const perSite = Math.max(3, Math.ceil(maxItems / config.stackExchangeSites.length));
    const items: RawItemInput[] = [];

    await mapWithConcurrency(config.stackExchangeSites, 2, async ({ site, industry }) => {
      try {
        const url = `https://api.stackexchange.com/2.3/questions?order=desc&sort=activity&site=${site}&pagesize=${perSite}&filter=default`;
        const data = await fetchJson<{
          items?: Array<{
            question_id: number;
            title: string;
            link: string;
            tags?: string[];
            score?: number;
            view_count?: number;
            answer_count?: number;
            is_answered?: boolean;
            creation_date?: number;
            owner?: { display_name?: string };
          }>;
        }>(url, { userAgent: config.userAgent });

        for (const q of data.items ?? []) {
          items.push({
            source: "stackexchange",
            externalId: `${site}:${q.question_id}`,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction"],
            title: `[SE/${site}] ${stripHtml(q.title)}`,
            body: `Tags: ${(q.tags ?? []).join(", ")}. Answers: ${q.answer_count ?? 0}, Answered: ${Boolean(q.is_answered)}, Views: ${q.view_count ?? 0}. Question: ${stripHtml(q.title)}`,
            url: q.link,
            author: q.owner?.display_name,
            publishedAt: q.creation_date ? new Date(q.creation_date * 1000).toISOString() : undefined,
            engagementScore: (q.score ?? 0) * 5 + Math.log10(Math.max(10, q.view_count ?? 10)) * 4,
            industryHint: industry,
            metadata: { site, tags: q.tags, isAnswered: q.is_answered, views: q.view_count },
          });
        }
      } catch {
        // Resilient per-site fetch
      }
    });

    return items.slice(0, maxItems);
  },
};

export const discourseForumsCollector: Collector = {
  descriptor: {
    id: "discourse_forums",
    name: "Discourse Product & Industry Forums (.json)",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — native Discourse /top.json endpoints",
    description: "Top weekly discussions, bugs, and feature requests across active Discourse communities (n8n, Obsidian, Home Assistant, Blender, custom)",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems }) {
    const customForums = (await repo.listWatchTargets("discourse_forum"))
      // Defense in depth against SSRF: only public http(s) forums are ever fetched
      .filter((t) => checkPublicHttpUrl(t.target).ok)
      .map((t) => ({
        name: t.label,
        baseUrl: t.target.replace(/\/+$/, ""),
        industry: "Custom Watched Community",
      }));
    const forums = [...config.discourseForums, ...customForums];
    const perForum = Math.max(4, Math.ceil(maxItems / forums.length));
    const items: RawItemInput[] = [];

    await mapWithConcurrency(forums, 3, async (forum) => {
      try {
        const data = await fetchJson<{
          topic_list?: {
            topics?: Array<{
              id: number;
              title: string;
              slug: string;
              excerpt?: string;
              posts_count?: number;
              views?: number;
              like_count?: number;
              created_at?: string;
              tags?: string[];
            }>;
          };
        }>(`${forum.baseUrl}/top.json?period=weekly`, { userAgent: config.userAgent, publicOnly: true });

        for (const t of (data.topic_list?.topics ?? []).slice(0, perForum)) {
          items.push({
            source: "discourse_forums",
            externalId: `${forum.baseUrl}:${t.id}`,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction"],
            title: `[${forum.name}] ${t.title}`,
            body: stripHtml(t.excerpt || t.title) + (t.tags?.length ? ` | Tags: ${t.tags.join(", ")}` : ""),
            url: `${forum.baseUrl}/t/${t.slug}/${t.id}`,
            publishedAt: t.created_at,
            engagementScore: (t.like_count ?? 0) * 3 + (t.posts_count ?? 0) * 2 + Math.log10(Math.max(10, t.views ?? 10)),
            industryHint: forum.industry,
            metadata: { forum: forum.name, postsCount: t.posts_count, views: t.views, likes: t.like_count },
          });
        }
      } catch {
        // Ignore single forum outage
      }
    });

    return items.slice(0, maxItems);
  },
};

export const mastodonTrendsCollector: Collector = {
  descriptor: {
    id: "mastodon_trends",
    name: "Mastodon Public Trends",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated Mastodon REST API",
    description: "Trending public posts and tech/policy/consumer reactions across the fediverse",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const limit = Math.min(maxItems, 20);
    const statuses = await fetchJson<
      Array<{
        id: string;
        content: string;
        url: string;
        created_at: string;
        reblogs_count?: number;
        favourites_count?: number;
        replies_count?: number;
        language?: string;
        account?: { acct?: string };
      }>
    >(`https://mastodon.social/api/v1/trends/statuses?limit=${limit}`, { userAgent: config.userAgent });

    return statuses
      .filter((s) => !s.language || s.language.startsWith("en"))
      .map((s) => {
        const clean = stripHtml(s.content);
        return {
          source: "mastodon_trends",
          externalId: s.id,
          pillar: "1_direct_pain" as const,
          defaultVectors: ["pain_friction" as const, "timing_trigger" as const],
          title: truncate(clean, 120),
          body: clean,
          url: s.url,
          author: s.account?.acct,
          publishedAt: s.created_at,
          engagementScore: (s.reblogs_count ?? 0) * 2 + (s.favourites_count ?? 0) + (s.replies_count ?? 0) * 3,
        };
      });
  },
};

export const lobstersCollector: Collector = {
  descriptor: {
    id: "lobsters",
    name: "Lobste.rs Hottest Discussions",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public hottest.json feed",
    description: "Deep technical architecture pain, systems tooling gaps, and senior-engineer critiques",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const stories = await fetchJson<
      Array<{
        short_id: string;
        title: string;
        url?: string;
        comments_url: string;
        description?: string;
        score?: number;
        comment_count?: number;
        created_at?: string;
        tags?: string[];
        submitter_user?: string;
      }>
    >("https://lobste.rs/hottest.json", { userAgent: config.userAgent });

    return stories.slice(0, maxItems).map((s) => ({
      source: "lobsters",
      externalId: s.short_id,
      pillar: "1_direct_pain" as const,
      defaultVectors: ["pain_friction" as const, "capability_enabler" as const],
      title: s.title,
      body: `${stripHtml(s.description || s.title)} | Tags: ${(s.tags ?? []).join(", ")}`,
      url: s.comments_url || s.url || `https://lobste.rs/s/${s.short_id}`,
      author: s.submitter_user,
      publishedAt: s.created_at,
      engagementScore: (s.score ?? 0) + (s.comment_count ?? 0) * 2,
      industryHint: "AI, DevTools & Cloud Infra",
      metadata: { tags: s.tags, targetUrl: s.url },
    }));
  },
};

export const devtoCollector: Collector = {
  descriptor: {
    id: "devto",
    name: "Dev.to Top Builder Articles",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public Forem REST API",
    description: "Tutorials, workarounds, and builder post-mortems showing what developers struggle to wire together",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const articles = await fetchJson<
      Array<{
        id: number;
        title: string;
        description?: string;
        url: string;
        published_at?: string;
        positive_reactions_count?: number;
        comments_count?: number;
        tag_list?: string[];
        user?: { username?: string };
      }>
    >(`https://dev.to/api/articles?top=7&per_page=${Math.min(maxItems, 20)}`, {
      userAgent: config.userAgent,
    });

    return articles.map((a) => ({
      source: "devto",
      externalId: String(a.id),
      pillar: "1_direct_pain" as const,
      defaultVectors: ["pain_friction" as const, "capability_enabler" as const],
      title: a.title,
      body: `${a.description || a.title} | Tags: ${(a.tag_list ?? []).join(", ")}`,
      url: a.url,
      author: a.user?.username,
      publishedAt: a.published_at,
      engagementScore: (a.positive_reactions_count ?? 0) + (a.comments_count ?? 0) * 2,
      industryHint: "AI, DevTools & Cloud Infra",
    }));
  },
};

function subredditToIndustry(sub: string): string {
  const s = sub.toLowerCase();
  if (["accounting", "personalfinance", "tax"].includes(s)) return "Fintech, Tax & Accounting";
  if (["ecommerce", "shopify", "fulfillmentbyamazon"].includes(s)) return "E-Commerce & Retail";
  if (["healthcare", "medicine", "nursing"].includes(s)) return "Healthcare & Biotech";
  if (["realestate", "construction", "hvac", "contractors"].includes(s)) return "Real Estate, Construction & Trades";
  if (["logistics", "truckers", "supplychain"].includes(s)) return "Logistics, Mobility & Automotive";
  if (["sysadmin", "localllama", "selfhosted", "devops"].includes(s)) return "AI, DevTools & Cloud Infra";
  if (["freelance", "smallbusiness", "entrepreneur", "saas"].includes(s)) return "SMB & B2B Operations";
  return "Cross-Industry / General";
}

export const pillar1Collectors: Collector[] = [
  hnAlgoliaCollector,
  redditArcticShiftCollector,
  blueskyJetstreamCollector,
  stackExchangeCollector,
  discourseForumsCollector,
  mastodonTrendsCollector,
  lobstersCollector,
  devtoCollector,
];
