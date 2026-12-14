import type { RawItemInput, SignalVector } from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { checkPublicHttpUrl } from "../utils/net.js";
import { stripHtml, truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

const PAIN_REGEX =
  /\b(wish there was|is there a|alternative to|switched away|switched from|migrated off|stopped using|hate how|so broken|nightmare|manually|spreadsheet|excel|why is there no|paying too much|we pay|price hike|need a better|looking for a|frustrat\w*|wasting hours|pain point|broken|scam|terrible|outage|deprecated|impossible to|can't figure out|workaround|duct tape|copy[- ]past)\b/i;

const SELF_PROMO_REGEX =
  /^\s*(show hn:|i built |i made |we built |check out my|launching my|i created |introducing my|feedback on my|roast my)/i;

const DEV_PAIN_REGEX =
  /\b(migrat\w*|why we left|switched from|alternative|broken|cost|bill|outage|post[- ]?mortem|workaround|self[- ]hosted|nightmare|pain|bottleneck|pricing|slow|fail\w*|bug|friction|replace|deprecated|sunset)\b/i;

export const hnAlgoliaCollector: Collector = {
  descriptor: {
    id: "hn_algolia",
    name: "Hacker News Pain Stories & Comments (Algolia)",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated Algolia REST API (engagement-filtered stories + B2B comments)",
    description:
      "Engaged Ask HN pain threads, switching discussions, and high-intent HN comments citing real spend & manual workarounds",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const storyQueries = [
      { q: "alternative to", tags: "story", minPoints: 5, minComments: 3 },
      { q: "wish there was", tags: "ask_hn", minPoints: 4, minComments: 3 },
      { q: "pricing", tags: "story", minPoints: 10, minComments: 5 },
      { q: "Ask HN: What tools", tags: "ask_hn", minPoints: 5, minComments: 4 },
    ];
    const commentQueries = [
      { q: '"we pay" OR "paying too much"' },
      { q: '"switched away from" OR "migrated off"' },
      { q: '"doing this manually" OR "spreadsheet nightmare"' },
    ];

    const perStoryQuery = Math.max(3, Math.ceil((maxItems * 0.55) / storyQueries.length));
    const perCommentQuery = Math.max(3, Math.ceil((maxItems * 0.45) / commentQueries.length));
    const items: RawItemInput[] = [];
    const seen = new Set<string>();

    // 1. Engagement-filtered HN stories
    await mapWithConcurrency(storyQueries, 2, async ({ q, tags, minPoints, minComments }) => {
      try {
        const filters = `points>=${minPoints},num_comments>=${minComments}`;
        const url = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q)}&tags=${tags}&numericFilters=${encodeURIComponent(filters)}&hitsPerPage=${perStoryQuery}`;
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
          const isShowHn = /^\s*show hn:/i.test(hit.title);
          const vectors: SignalVector[] = isShowHn ? ["market_saturation"] : ["pain_friction", "timing_trigger"];
          items.push({
            source: "hn_algolia",
            externalId: hit.objectID,
            pillar: "1_direct_pain",
            defaultVectors: vectors,
            title: hit.title,
            body: stripHtml(hit.story_text || hit.title),
            url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
            author: hit.author,
            publishedAt: hit.created_at,
            engagementScore: (hit.points ?? 0) + (hit.num_comments ?? 0) * 1.5,
            metadata: { externalUrl: hit.url, points: hit.points, numComments: hit.num_comments, query: q, kind: isShowHn ? "show_hn" : "story" },
          });
        }
      } catch {
        // Ignore single sub-query error
      }
    });

    // 2. High-intent HN comments (real spend & switching receipts!)
    const sinceSec = Math.floor((Date.now() - 45 * 86400_000) / 1000);
    await mapWithConcurrency(commentQueries, 2, async ({ q }) => {
      try {
        const filters = `created_at_i>${sinceSec}`;
        const url = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q)}&tags=comment&numericFilters=${encodeURIComponent(filters)}&hitsPerPage=${perCommentQuery * 2}`;
        const data = await fetchJson<{
          hits: Array<{
            objectID: string;
            story_title?: string;
            comment_text?: string;
            author?: string;
            created_at?: string;
            story_id?: number;
          }>;
        }>(url, { userAgent: config.userAgent });

        let kept = 0;
        for (const hit of data.hits ?? []) {
          if (kept >= perCommentQuery) break;
          if (seen.has(`c:${hit.objectID}`)) continue;
          const text = stripHtml(hit.comment_text || "");
          if (text.length < 90 || !PAIN_REGEX.test(text)) continue;
          seen.add(`c:${hit.objectID}`);
          kept++;
          const storyPrefix = hit.story_title ? `[HN Comment | ${truncate(hit.story_title, 55)}] ` : "[HN Comment] ";
          items.push({
            source: "hn_algolia",
            externalId: `c:${hit.objectID}`,
            pillar: "1_direct_pain",
            defaultVectors: /\$|\bpay(ing)?\b|\bbudget\b|\binvoice\b/i.test(text)
              ? ["pain_friction", "willingness_to_pay"]
              : ["pain_friction"],
            title: `${storyPrefix}${truncate(text, 90)}`,
            body: truncate(text, 2500),
            url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
            author: hit.author,
            publishedAt: hit.created_at,
            engagementScore: 26,
            metadata: { storyTitle: hit.story_title, storyId: hit.story_id, query: q, kind: "comment" },
          });
        }
      } catch {
        // Ignore single comment query failure
      }
    });

    return items.sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0)).slice(0, maxItems);
  },
};

export const redditArcticShiftCollector: Collector = {
  descriptor: {
    id: "reddit_arctic_shift",
    name: "Reddit Pain & Workaround Miner (Arctic Shift)",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — Arctic Shift public archive API (pain-filtered posts + comments)",
    description:
      "Targeted pain, manual-workflow, and software-switching posts & comments across high-WTP B2B, trades, accounting, e-commerce & ops subreddits",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems }) {
    const customSubs = (await repo.listWatchTargets("subreddit")).map((t) => t.target);
    const subreddits = [...new Set([...config.subreddits, ...customSubs])].slice(0, 14);
    const perSub = Math.max(2, Math.ceil(maxItems / subreddits.length) + 1);
    const items: RawItemInput[] = [];
    const seen = new Set<string>();
    const afterDate = new Date(Date.now() - 45 * 86400_000).toISOString().slice(0, 10);

    // 1. Over-fetch per subreddit & keep only engaged, non-promotional pain/workflow posts
    await mapWithConcurrency(subreddits, 3, async (subreddit) => {
      try {
        const url = `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(subreddit)}&after=${afterDate}&limit=45`;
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

        const candidates = (data.data ?? [])
          .filter((p) => {
            if (!p.title || p.selftext === "[removed]" || p.selftext === "[deleted]") return false;
            if (SELF_PROMO_REGEX.test(p.title)) return false;
            const body = stripHtml(p.selftext || "");
            const full = `${p.title}. ${body}`;
            if (full.length < 70) return false;
            const engaged = (p.score ?? 0) >= 3 || (p.num_comments ?? 0) >= 4;
            const hasPain = PAIN_REGEX.test(full);
            return hasPain && (engaged || body.length >= 160);
          })
          .sort((a, b) => (b.score ?? 0) + (b.num_comments ?? 0) * 2 - ((a.score ?? 0) + (a.num_comments ?? 0) * 2));

        for (const p of candidates.slice(0, perSub)) {
          if (seen.has(p.id)) continue;
          seen.add(p.id);
          const body = truncate(stripHtml(p.selftext || p.title || ""), 3000);
          const hasSpend = /(\$\d|paying|invoice|subscription|budget|hire|hiring|cost)/i.test(`${p.title} ${body}`);
          items.push({
            source: "reddit_arctic_shift",
            externalId: p.id,
            pillar: "1_direct_pain",
            defaultVectors: hasSpend ? ["pain_friction", "willingness_to_pay"] : ["pain_friction"],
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

    // 2. Targeted pain phrase search across top B2B subreddits via comments/posts
    const painQueries = [
      { subreddit: "smallbusiness", query: "spreadsheet" },
      { subreddit: "accounting", query: "alternative" },
      { subreddit: "ecommerce", query: "manually" },
      { subreddit: "msp", query: "hate" },
    ];
    await mapWithConcurrency(painQueries, 2, async ({ subreddit, query }) => {
      try {
        const url = `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(subreddit)}&query=${encodeURIComponent(query)}&after=${afterDate}&limit=10`;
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

        for (const p of (data.data ?? []).slice(0, 3)) {
          if (!p.title || seen.has(p.id) || SELF_PROMO_REGEX.test(p.title)) continue;
          if (p.selftext === "[removed]" || p.selftext === "[deleted]") continue;
          seen.add(p.id);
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
            engagementScore: Math.max(8, (p.score ?? 1) + (p.num_comments ?? 0) * 2),
            industryHint: subredditToIndustry(p.subreddit),
            metadata: { subreddit: p.subreddit, query, score: p.score, numComments: p.num_comments },
          });
        }
      } catch {
        // Ignore single targeted query error
      }
    });

    return items.sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0)).slice(0, Math.min(maxItems * 2, 45));
  },
};

export const blueskyPainSearchCollector: Collector = {
  descriptor: {
    id: "bluesky_pain_search",
    name: "Bluesky Targeted Pain & Tool-Request Search",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official public Bluesky AppView searchPosts API (no key, Workers-native)",
    description:
      "Runs Sales Safari pain & switching queries on Bluesky's public search API to surface engaged complaints and software wishes",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const queries = [
      '"alternative to" software',
      '"wish there was" tool',
      '"is there a tool"',
      '"doing this manually" spreadsheet',
      '"switched away from" SaaS',
      '"price hike" software',
    ];
    const perQuery = Math.max(4, Math.ceil(maxItems / queries.length));
    const items: RawItemInput[] = [];
    const seen = new Set<string>();

    await mapWithConcurrency(queries, 2, async (q) => {
      try {
        const url = `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&limit=${perQuery}&sort=latest&lang=en`;
        const data = await fetchJson<{
          posts?: Array<{
            uri: string;
            author?: { handle?: string; did?: string };
            record?: { text?: string; createdAt?: string };
            likeCount?: number;
            replyCount?: number;
            repostCount?: number;
          }>;
        }>(url, { userAgent: config.userAgent, timeoutMs: 10_000 });

        for (const p of data.posts ?? []) {
          const text = (p.record?.text || "").trim();
          if (text.length < 45 || seen.has(p.uri) || SELF_PROMO_REGEX.test(text)) continue;
          seen.add(p.uri);
          const rkey = p.uri.split("/").pop() || "";
          const handleOrDid = p.author?.handle || p.author?.did || "post";
          const eng = (p.likeCount ?? 0) + (p.replyCount ?? 0) * 3 + (p.repostCount ?? 0) * 2;
          items.push({
            source: "bluesky_pain_search",
            externalId: p.uri,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction"],
            title: `[Bluesky] ${truncate(text.replace(/\s+/g, " "), 115)}`,
            body: text,
            url: rkey ? `https://bsky.app/profile/${handleOrDid}/post/${rkey}` : "https://bsky.app",
            author: handleOrDid,
            publishedAt: p.record?.createdAt,
            engagementScore: Math.max(8, eng),
            metadata: { query: q, likes: p.likeCount, replies: p.replyCount, reposts: p.repostCount },
          });
        }
      } catch {
        // Ignore single query failure
      }
    });

    return items.sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0)).slice(0, maxItems);
  },
};

export const blueskyJetstreamCollector: Collector = {
  descriptor: {
    id: "bluesky_jetstream",
    name: "Bluesky Live Jetstream Firehose (Opt-in)",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — live AT Protocol WebSocket sample (superseded by bluesky_pain_search)",
    description: "6.5s live sample of the Bluesky firehose; opt-in since bluesky_pain_search yields higher-intent matches",
    enabledByDefault: false,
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
            if (!text || text.length < 45) return;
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
    description: "High-vote recurring problems across code, cloud ops, personal finance, law, GIS & trades/DIY",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const perSite = Math.max(3, Math.ceil(maxItems / config.stackExchangeSites.length));
    const items: RawItemInput[] = [];
    const fromDate = Math.floor((Date.now() - 30 * 86400_000) / 1000);

    await mapWithConcurrency(config.stackExchangeSites, 2, async ({ site, industry }) => {
      try {
        // Sort by votes over the last 30 days so recurring real pain rises above one-off homework questions
        const url = `https://api.stackexchange.com/2.3/questions?order=desc&sort=votes&fromdate=${fromDate}&site=${site}&pagesize=${perSite}&filter=default`;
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
          if ((q.score ?? 0) < 2 && (q.view_count ?? 0) < 100) continue;
          items.push({
            source: "stackexchange",
            externalId: `${site}:${q.question_id}`,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction"],
            title: `[SE/${site}] ${stripHtml(q.title)}`,
            body: `Tags: ${(q.tags ?? []).join(", ")}. Score: ${q.score ?? 0}, Answers: ${q.answer_count ?? 0}, Answered: ${Boolean(q.is_answered)}, Views: ${q.view_count ?? 0}. Question: ${stripHtml(q.title)}`,
            url: q.link,
            author: q.owner?.display_name,
            publishedAt: q.creation_date ? new Date(q.creation_date * 1000).toISOString() : undefined,
            engagementScore: (q.score ?? 0) * 5 + Math.log10(Math.max(10, q.view_count ?? 10)) * 4,
            industryHint: industry,
            metadata: { site, tags: q.tags, isAnswered: q.is_answered, views: q.view_count, score: q.score },
          });
        }
      } catch {
        // Resilient per-site fetch
      }
    });

    return items.slice(0, maxItems);
  },
};

const DISCOURSE_IGNORE_TITLE =
  /\b(birthday|anniversary|welcome to|introduce yourself|showcase|looking for \d+ people to test|free unit|joins works with|release notes|newsletter|monthly roundup)\b/i;

export const discourseForumsCollector: Collector = {
  descriptor: {
    id: "discourse_forums",
    name: "Discourse Product & Ecosystem Pain Forums (.json)",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — native Discourse /search.json & /top.json endpoints (excludes showcases)",
    description:
      "Unresolved bugs, workflow breakages, and feature gaps across high-WTP ecosystems (n8n, Retool, Bubble, Obsidian, Home Assistant, custom)",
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
              pinned?: boolean;
            }>;
          };
        }>(`${forum.baseUrl}/top.json?period=monthly`, { userAgent: config.userAgent, publicOnly: true });

        const topics = (data.topic_list?.topics ?? []).filter((t) => {
          if (t.pinned) return false;
          if (DISCOURSE_IGNORE_TITLE.test(t.title)) return false;
          const tags = (t.tags ?? []).join(" ").toLowerCase();
          if (/\b(showcase|announcement|meta|community-event|solved)\b/.test(tags)) return false;
          const text = `${t.title} ${stripHtml(t.excerpt || "")}`;
          // Keep topics that look like real questions, pain, bugs, or feature requests
          return (
            /\?/.test(t.title) ||
            PAIN_REGEX.test(text) ||
            /\b(fail\w*|error|break\w*|bug|feature|request|sync|export|import|limit|missing|pricing|slow|workaround|silent|webhook|auth|billing)\b/i.test(
              text,
            )
          );
        });

        for (const t of topics.slice(0, perForum)) {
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
    name: "Mastodon Public Trends (Opt-in)",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated Mastodon REST API (opt-in due to general news/social noise)",
    description: "Trending public posts across the fediverse (disabled by default to keep signal-to-noise high)",
    enabledByDefault: false,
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
      .filter((s) => (!s.language || s.language.startsWith("en")) && PAIN_REGEX.test(stripHtml(s.content)))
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
    name: "Lobste.rs Engineering Pain & Post-Mortems",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public hottest.json feed (filtered to migrations, costs & post-mortems)",
    description: "Senior-engineer infrastructure friction, migrations, cost shocks, and tooling critiques",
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

    return stories
      .filter((s) => {
        const text = `${s.title} ${stripHtml(s.description || "")} ${(s.tags ?? []).join(" ")}`;
        return DEV_PAIN_REGEX.test(text) || (s.comment_count ?? 0) >= 15;
      })
      .slice(0, maxItems)
      .map((s) => ({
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
    name: "Dev.to Migration & Post-Mortem Articles",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public Forem REST API (filtered to production pain & workarounds)",
    description: "Production post-mortems, migration write-ups, and glue-code workarounds (filters out beginner tutorials)",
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
    >(`https://dev.to/api/articles?top=14&per_page=40`, {
      userAgent: config.userAgent,
    });

    return articles
      .filter((a) => {
        const text = `${a.title} ${a.description || ""}`;
        if (/\b(beginners?|tutorial|for dummies|cheat ?sheet|roadmap|my first|cozy|cat|how to learn)\b/i.test(text)) {
          return false;
        }
        return DEV_PAIN_REGEX.test(text) && (a.positive_reactions_count ?? 0) >= 10;
      })
      .slice(0, maxItems)
      .map((a) => ({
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
  if (["accounting", "bookkeeping", "personalfinance", "tax"].includes(s)) return "Fintech, Tax & Accounting";
  if (["ecommerce", "shopify", "fulfillmentbyamazon"].includes(s)) return "E-Commerce & Retail";
  if (["healthcare", "medicine", "nursing", "dentistry"].includes(s)) return "Healthcare & Biotech";
  if (["realestate", "propertymanagement", "construction", "hvac", "contractors"].includes(s)) {
    return "Real Estate, Construction & Trades";
  }
  if (["logistics", "truckers", "freightbrokers", "supplychain"].includes(s)) return "Logistics, Mobility & Automotive";
  if (["sysadmin", "msp", "localllama", "selfhosted", "devops"].includes(s)) return "AI, DevTools & Cloud Infra";
  if (["freelance", "smallbusiness", "entrepreneur", "saas", "agency"].includes(s)) return "SMB & B2B Operations";
  return "Cross-Industry / General";
}

export const pillar1Collectors: Collector[] = [
  hnAlgoliaCollector,
  redditArcticShiftCollector,
  blueskyPainSearchCollector,
  blueskyJetstreamCollector,
  stackExchangeCollector,
  discourseForumsCollector,
  mastodonTrendsCollector,
  lobstersCollector,
  devtoCollector,
];
