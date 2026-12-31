import type { RawItemInput } from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { checkPublicHttpUrl } from "../utils/net.js";
import { stripHtml, truncate } from "../utils/text.js";
import { discourse, isVendorPost, postText, topicTags, type DiscourseTopic } from "./discourse.js";
import { ideaBoardsCollector } from "./idea-boards.js";
import { platformAnchor, platformProducts } from "./platforms.js";
import type { Collector } from "./types.js";

const PAIN_REGEX =
  /\b(wish there was|is there a|alternative to|switched away|switched from|migrated off|stopped using|hate how|so broken|nightmare|manually|spreadsheet|excel|why is there no|paying too much|we pay|price hike|need a better|looking for a|frustrat\w*|wasting hours|pain point|broken|scam|terrible|outage|deprecated|impossible to|can't figure out|workaround|duct tape|copy[- ]past)\b/i;

const SELF_PROMO_REGEX =
  /^\s*(show hn:|i built |i made |we built |check out my|launching my|i created |introducing my|feedback on my|roast my)/i;

const DEV_PAIN_REGEX =
  /\b(migrat\w*|why we left|switched from|alternative|broken|cost|bill|outage|post[- ]?mortem|workaround|self[- ]hosted|nightmare|pain|bottleneck|pricing|slow|fail\w*|bug|friction|replace|deprecated|sunset)\b/i;

/** Phrases people use when they name a price, describe manual work or look for a tool. Algolia has no OR. */
const HN_COMMENT_PHRASES = [
  '"i would pay for"',
  '"i\'d pay for"',
  '"we were paying"',
  '"we pay" "per month"',
  '"doing this manually"',
  '"do this manually"',
  '"looking for a tool"',
  '"in a spreadsheet"',
];

export const hnAlgoliaCollector: Collector = {
  descriptor: {
    id: "hn_algolia",
    name: "Hacker News: comments about paying, manual work and missing tools",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0, public Algolia API",
    description: "Comments of the last 90 days in which people name what they pay, describe manual work or look for a tool",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems, reportIssue }) {
    interface Hit {
      objectID: string;
      story_title?: string;
      comment_text?: string;
      author?: string;
      created_at?: string;
    }
    const since = Math.floor((Date.now() - 90 * 86_400_000) / 1000);
    const search = async (query: string, limit: number) => {
      try {
        const params = new URLSearchParams({
          query,
          tags: "comment",
          advancedSyntax: "true",
          numericFilters: `created_at_i>${since}`,
          hitsPerPage: String(limit),
        });
        const url = `https://hn.algolia.com/api/v1/search_by_date?${params}`;
        return (await fetchJson<{ hits?: Hit[] }>(url, { userAgent: config.userAgent })).hits ?? [];
      } catch (error) {
        reportIssue(error);
        return [];
      }
    };

    const items = new Map<string, RawItemInput>();
    const perPhrase = Math.max(4, Math.ceil(maxItems / HN_COMMENT_PHRASES.length) * 2);
    await mapWithConcurrency(HN_COMMENT_PHRASES, 3, async (phrase) => {
      for (const hit of await search(phrase, perPhrase)) {
        const text = stripHtml(hit.comment_text || "");
        if (text.length < 90) continue;
        items.set(`c:${hit.objectID}`, {
          source: "hn_algolia",
          externalId: `c:${hit.objectID}`,
          pillar: "1_direct_pain",
          defaultVectors: ["pain_friction"],
          title: `[HN comment | ${truncate(hit.story_title ?? "Hacker News", 90)}]`,
          body: truncate(text, 2500),
          url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
          author: hit.author,
          publishedAt: hit.created_at,
          engagementScore: 20,
          metadata: { query: phrase },
        });
      }
    });
    return [...items.values()].slice(0, maxItems * 2);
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
  async collect({ config, repo, maxItems, reportIssue }) {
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
      } catch (error) {
        reportIssue(error);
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
      } catch (error) {
        reportIssue(error);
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
      "Off by default: mostly jokes and consumer wishes. Runs Sales Safari pain & switching queries on Bluesky's public search API to surface engaged complaints and software wishes",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems, reportIssue }) {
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
      } catch (error) {
        reportIssue(error);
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
    name: "Stack Exchange: software requests and admin problems",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0, official Stack Exchange API v2.3 (about 300 requests a day without a key)",
    description: "Top questions of the last 60 days with their full text: people asking for software, and admins of Salesforce and Magento",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems, reportIssue }) {
    const perSite = Math.max(5, Math.ceil(maxItems / Math.max(1, config.stackExchangeSites.length)));
    const items: RawItemInput[] = [];
    const fromDate = Math.floor((Date.now() - 60 * 86_400_000) / 1000);

    await mapWithConcurrency(config.stackExchangeSites, 2, async ({ site, industry }) => {
      try {
        const url = `https://api.stackexchange.com/2.3/questions?order=desc&sort=votes&fromdate=${fromDate}&site=${site}&pagesize=${perSite}&filter=withbody`;
        const data = await fetchJson<{
          items?: Array<{
            question_id: number;
            title: string;
            body?: string;
            link: string;
            tags?: string[];
            score?: number;
            view_count?: number;
            creation_date?: number;
            owner?: { display_name?: string };
          }>;
        }>(url, { userAgent: config.userAgent });

        for (const q of data.items ?? []) {
          if ((q.score ?? 0) < 0) continue;
          items.push({
            source: "stackexchange",
            externalId: `${site}:${q.question_id}`,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction"],
            title: `[SE/${site}] ${stripHtml(q.title)}`,
            body: truncate(stripHtml(q.body || q.title), 2500),
            url: q.link,
            author: q.owner?.display_name,
            publishedAt: q.creation_date ? new Date(q.creation_date * 1000).toISOString() : undefined,
            engagementScore: (q.score ?? 0) * 5 + Math.log10(Math.max(10, q.view_count ?? 10)) * 4,
            industryHint: industry,
            metadata: { site, tags: q.tags, views: q.view_count, score: q.score },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    });

    return items;
  },
};

const DISCOURSE_IGNORE_TITLE =
  /\b(birthday|anniversary|welcome to|introduce yourself|showcase|looking for \d+ people to test|free unit|joins works with|release notes|newsletter|monthly roundup)\b/i;

/** Replies from other people with the same problem. Each one is another voice. */
const SAME_PROBLEM =
  /\b(?:same (?:here|issue|problem|thing|boat|error|question)|me too|us too|\+1|(?:i'm|we're|i am|we are) also|also (?:having|seeing|facing|experiencing|need(?:ing)?|looking for)|having th(?:is|e same))\b/i;
const REPLIES_PER_TOPIC = 3;

export const discourseForumsCollector: Collector = {
  descriptor: {
    id: "discourse_forums",
    name: "Forums of paid business products (Discourse)",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0, public Discourse JSON",
    description:
      "Full first posts of this month's top problem threads (Shopify, QuickFile, Make, n8n, Asana, Bubble, Glide, Coda, Retool, Auth0, Ghost and your own), plus replies from others with the same problem",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems, reportIssue, saveProducts }) {
    const customForums: typeof config.discourseForums = (await repo.listWatchTargets("discourse_forum"))
      // Defense in depth against SSRF: only public http(s) forums are ever fetched
      .filter((t) => checkPublicHttpUrl(t.target).ok)
      .map((t) => ({ name: t.label, baseUrl: t.target.replace(/\/+$/, ""), industry: "Custom Watched Community" }));
    const forums = [...config.discourseForums, ...customForums];
    const topicsPerForum = Math.max(4, Math.ceil(maxItems / forums.length));
    const items: RawItemInput[] = [];

    await saveProducts(platformProducts(forums.flatMap((f) => f.product ?? [])));
    await mapWithConcurrency(forums, 4, async (forum) => {
      const site = discourse(forum.baseUrl, config.userAgent);
      let topics: DiscourseTopic[] = [];
      try {
        topics = (await site.topics("/top.json?period=monthly")).filter(isProblemTopic).slice(0, topicsPerForum);
      } catch (error) {
        reportIssue(error);
      }

      for (const topic of topics) {
        try {
          const [first, ...replies] = await site.posts(`/t/${topic.id}.json`);
          if (!first) continue;
          const echoes = replies
            .filter((r) => r.username !== first.username && !isVendorPost(r) && postText(r).length >= 40 && SAME_PROBLEM.test(postText(r)))
            .slice(0, REPLIES_PER_TOPIC);
          for (const post of [first, ...echoes]) {
            items.push({
              source: "discourse_forums",
              externalId: `${forum.baseUrl}:${topic.id}${post === first ? "" : `:${post.post_number}`}`,
              pillar: "1_direct_pain",
              defaultVectors: ["pain_friction"],
              title: `[${forum.name}${post === first ? "" : " reply"}] ${topic.title}`,
              body: truncate(postText(post) || topic.title, 2500),
              url: `${forum.baseUrl}/t/${topic.slug}/${topic.id}${post === first ? "" : `/${post.post_number}`}`,
              author: post.username,
              publishedAt: post.created_at,
              engagementScore: (topic.like_count ?? 0) * 3 + (topic.posts_count ?? 0) * 2 + Math.log10(Math.max(10, topic.views ?? 10)),
              industryHint: forum.industry,
              metadata: {
                forum: forum.name,
                postsCount: topic.posts_count,
                views: topic.views,
                thread: `${new URL(forum.baseUrl).host}:${topic.id}`,
                anchor: forum.product && platformAnchor(forum.product),
                speaker: isVendorPost(post) ? "vendor" : post.primary_group_name === "merchant" ? "customer" : undefined,
              },
            });
          }
        } catch (error) {
          reportIssue(error);
        }
      }
    });

    return items;
  },
};

/** Topics that look like a question, a problem or a request. */
function isProblemTopic(topic: DiscourseTopic): boolean {
  const tags = topicTags(topic).join(" ");
  if (topic.pinned || DISCOURSE_IGNORE_TITLE.test(topic.title) || SELF_PROMO_REGEX.test(topic.title)) return false;
  if (/\b(showcase|announcements?|meta|community-event|solved)\b/i.test(tags)) return false;
  return (
    /\?/.test(topic.title) ||
    PAIN_REGEX.test(topic.title) ||
    /\b(fail\w*|error|break\w*|bug|feature|request|sync|export|import|limit|missing|pricing|slow|workaround|silent|webhook|auth|billing)\b/i.test(topic.title)
  );
}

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
    description: "Off by default: links and articles for developers, rarely complaints from buyers. Senior-engineer infrastructure friction, migrations, cost shocks, and tooling critiques",
    enabledByDefault: false,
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
    description: "Off by default: articles by developers, rarely complaints from buyers. Production post-mortems, migration write-ups, and glue-code workarounds (filters out beginner tutorials)",
    enabledByDefault: false,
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
  ideaBoardsCollector,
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
