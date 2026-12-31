import type { RawItemInput } from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { slugify, stripHtml, truncate } from "../utils/text.js";
import { rotate } from "./rotate.js";
import type { Collector } from "./types.js";

/**
 * Optional high-ROI micro-budget power-ups ($0 free tiers or ~$1-$5 pay-as-you-go — NO $30-$50/mo subscriptions).
 * Every collector here automatically stays skipped unless you add its env var in `.env` or `wrangler secret put`.
 */

/** Reddit closes its public API in March 2027, so what Google has indexed is the durable way to read it. */
const GENERAL_SEARCHES = [
  'site:reddit.com ("we pay" OR "we were paying") "per month" software (business OR shop OR clients)',
  'site:reddit.com ("is there a tool" OR "is there software" OR "is there an app") (business OR clients OR invoices)',
  'site:reddit.com ("doing this manually" OR "do this manually" OR "copy and paste") spreadsheet (business OR clients OR orders)',
  'site:reddit.com ("price increase" OR "raised prices") software (switched OR alternative OR cancelled)',
  'site:reddit.com ("I would pay" OR "I\'d pay" OR "happily pay") (tool OR software OR app) business',
  'site:g2.com "What do you dislike" (missing OR manual OR "too expensive" OR workaround)',
  'site:capterra.com "Cons" (missing OR manual OR "too expensive" OR workaround)',
  'site:trustpilot.com software ("cancelled" OR "refund" OR "price increase") (business OR subscription)',
];
const SEARCHES_PER_RUN = 5;
const PRODUCTS_PER_RUN = 5;
/** Added to product names that mean little on their own, such as "Bookings". */
const MARKETPLACE_CONTEXT: Record<string, string> = {
  woocommerce: "WooCommerce",
  atlassian: "(Jira OR Confluence)",
  shopify: "Shopify app",
};

export const serperPainDorksCollector: Collector = {
  descriptor: {
    id: "serper_pain_dorks",
    name: "Google search: Reddit, G2, Capterra and Trustpilot complaints (Serper)",
    pillar: "1_direct_pain",
    costTier: "micro_payg",
    requiredEnv: ["SERPER_API_KEY"],
    estimatedCostNote: "10 searches per run; 2,500 free, then about $1 per 1,000",
    description:
      "Searches Google for people who name a price, do work by hand or ask for a tool, and for complaints about the paid products with the unhappiest reviewers",
    enabledByDefault: true,
  },
  isConfigured: (cfg) => Boolean(cfg.serperApiKey),
  async collect({ config, repo, maxItems, reportIssue }) {
    const unhappyProducts = await repo.listPaidProducts({ limit: 60 });
    const searches: Array<{ q: string; days: number; anchor?: string; appName?: string }> = [
      ...rotate(GENERAL_SEARCHES, SEARCHES_PER_RUN).map((q) => ({ q, days: 30 })),
      ...rotate(unhappyProducts, PRODUCTS_PER_RUN).map((p) => ({
        q: `"${p.name}" ${MARKETPLACE_CONTEXT[p.marketplace] ?? ""} (problem OR alternative OR refund OR expensive) (site:reddit.com OR site:wordpress.org OR site:g2.com OR site:trustpilot.com)`,
        days: 180,
        anchor: p.anchor,
        appName: p.name,
      })),
    ];
    const items = new Map<string, RawItemInput>();

    await mapWithConcurrency(searches, 2, async ({ q, days, anchor, appName }) => {
      try {
        const res = await fetchJson<{
          organic?: Array<{ title: string; link: string; snippet?: string; date?: string }>;
        }>("https://google.serper.dev/search", {
          method: "POST",
          headers: { "X-API-KEY": config.serperApiKey!, "Content-Type": "application/json" },
          body: JSON.stringify({ q, num: 10, tbs: days <= 30 ? "qdr:m" : "qdr:m6" }),
        });

        for (const r of res.organic ?? []) {
          const snippet = (r.snippet ?? "").trim();
          if (snippet.length < 60 || items.has(r.link)) continue;
          items.set(r.link, {
            source: "serper_pain_dorks",
            externalId: r.link,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction"],
            title: appName ? `[${appName}] ${r.title}` : r.title,
            body: snippet,
            url: r.link,
            publishedAt: serpDate(r.date, days),
            engagementScore: 30,
            metadata: { query: q, anchor, appName },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    });

    return [...items.values()].slice(0, maxItems * 2);
  },
};

/** "3 days ago" or "Dec 12, 2026". Without a date, assume the oldest one the search allows. */
export function serpDate(date: string | undefined, maxAgeDays: number, now = new Date()): string {
  const ago = /^(\d+)\s+(hour|day|week|month)s? ago$/i.exec(date?.trim() ?? "");
  if (ago) {
    const days = { hour: 1 / 24, day: 1, week: 7, month: 30 }[ago[2].toLowerCase() as "hour" | "day" | "week" | "month"];
    return new Date(now.getTime() - Number(ago[1]) * days * 86_400_000).toISOString();
  }
  const parsed = date ? Date.parse(`${date} UTC`) : Number.NaN;
  return new Date(Number.isFinite(parsed) ? parsed : now.getTime() - maxAgeDays * 86_400_000).toISOString();
}

export const apifyB2bReviewsCollector: Collector = {
  descriptor: {
    id: "apify_b2b_reviews",
    name: "Apify: G2, Trustpilot and app store reviews from your actor runs",
    pillar: "2_review_mining",
    costTier: "micro_payg",
    requiredEnv: ["APIFY_TOKEN"],
    estimatedCostNote: "Apify's free plan includes $5 a month",
    description:
      "Reads 1–3★ reviews from the datasets of your last finished Apify runs. It starts nothing: schedule a G2, Trustpilot or Shopify review actor in the Apify console first",
    enabledByDefault: true,
  },
  isConfigured: (cfg) => Boolean(cfg.apifyToken),
  async collect({ config, maxItems, reportIssue }) {
    const headers = { Authorization: `Bearer ${config.apifyToken!}` };
    const list = await fetchJson<{ data?: { items?: Array<{ defaultDatasetId?: string }> } }>(
      "https://api.apify.com/v2/actor-runs?status=SUCCEEDED&desc=true&limit=5",
      { headers },
    );
    const datasets = (list.data?.items ?? []).flatMap((run) => run.defaultDatasetId ?? []);
    if (datasets.length === 0) {
      throw new Error("No finished Apify run. Schedule a G2, Trustpilot or Shopify review actor in the Apify console; this collector only reads finished runs.");
    }

    const items = new Map<string, RawItemInput>();
    await mapWithConcurrency(datasets, 2, async (dataset) => {
      try {
        const rows = await fetchJson<Array<Record<string, unknown>>>(
          `https://api.apify.com/v2/datasets/${encodeURIComponent(dataset)}/items?limit=200&clean=true`,
          { headers },
        );
        rows.forEach((row, i) => {
          const item = apifyReviewItem(row, `${dataset}:${i}`);
          if (item) items.set(item.externalId, item);
        });
      } catch (error) {
        reportIssue(error);
      }
    });
    if (items.size === 0) reportIssue(new Error(`None of the last ${datasets.length} Apify runs holds a review with 3 stars or fewer.`));
    return [...items.values()].slice(0, maxItems * 2);
  },
};

/** Actors name their fields differently, so take the first one that is filled in. */
function firstField(row: Record<string, unknown>, names: string[]): string | undefined {
  for (const name of names) {
    const value = row[name];
    const text = value && typeof value === "object" ? ((value as { name?: unknown; displayName?: unknown }).name ?? (value as { displayName?: unknown }).displayName) : value;
    if ((typeof text === "string" && text.trim()) || typeof text === "number") return String(text).trim();
  }
  return undefined;
}

export function apifyReviewItem(row: Record<string, unknown>, fallbackId: string): RawItemInput | null {
  const rating = Number(firstField(row, ["rating", "stars", "score", "reviewRating"]) ?? Number.NaN);
  if (Number.isFinite(rating) && rating > 3) return null;
  const text = firstField(row, ["cons", "dislikes", "dislike", "reviewText", "text", "review", "reviewBody", "body", "content", "comment"]);
  if (!text || text.length < 50) return null;
  const handle = firstField(row, ["appHandle"]);
  const appName = firstField(row, ["appName", "productName", "companyName", "company", "software", "productSlug", "companyDomain"]) ?? handle;
  // Trustpilot keeps its dates in an object of their own
  const date = firstField({ ...row, ...(row.dates as Record<string, unknown> | undefined) }, ["reviewDateIso", "publishedDate", "publishedAt", "reviewDate", "date", "createdAt"]);
  const time = date ? Date.parse(date) : Number.NaN;
  return {
    source: "apify_b2b_reviews",
    externalId: firstField(row, ["reviewId", "id", "reviewUrl"]) ?? fallbackId,
    pillar: "2_review_mining",
    defaultVectors: ["pain_friction"],
    title: `[Review${Number.isFinite(rating) ? ` ${rating}★` : ""} | ${truncate(appName ?? "unknown product", 60)}] ${truncate(firstField(row, ["title", "headline"]) ?? "", 85)}`.trim(),
    body: truncate(stripHtml(text), 2400),
    url: firstField(row, ["reviewUrl", "url", "link", "appUrl"]) ?? "https://console.apify.com",
    author: firstField(row, ["reviewerName", "merchantName", "author", "consumer", "userName"]),
    publishedAt: Number.isFinite(time) ? new Date(time).toISOString() : undefined,
    engagementScore: 34,
    industryHint: "SMB & B2B Operations",
    metadata: {
      anchor: handle ? `shopify:${handle}` : appName ? `reviews:${slugify(appName)}` : undefined,
      speaker: "customer",
      appName,
      rating: Number.isFinite(rating) ? rating : undefined,
    },
  };
}

export const twitterApiIoCollector: Collector = {
  descriptor: {
    id: "twitterapi_io_pain",
    name: "X / Twitter Pain Stream (twitterapi.io)",
    pillar: "1_direct_pain",
    costTier: "micro_payg",
    requiredEnv: ["TWITTERAPI_IO_KEY"],
    estimatedCostNote: "~$0.15 per 1,000 tweets PAYG (33x cheaper than official X API, no monthly sub)",
    description: "Queries live X/Twitter posts for tool wishes, pricing rage, and broken workflow complaints",
    enabledByDefault: true,
  },
  isConfigured: (cfg) => Boolean(cfg.twitterApiIoKey),
  async collect({ config, maxItems }) {
    const query = '("wish there was a tool" OR "is there an app that" OR "switched away from" OR "hate how") -is:retweet lang:en';
    const url = `https://api.twitterapi.io/twitter/tweet/advanced_search?query=${encodeURIComponent(query)}&queryType=Top`;
    const res = await fetchJson<{
      tweets?: Array<{
        id: string;
        text: string;
        url?: string;
        author?: { userName?: string };
        likeCount?: number;
        replyCount?: number;
        retweetCount?: number;
        createdAt?: string;
      }>;
    }>(url, {
      headers: { "X-API-Key": config.twitterApiIoKey! },
    });

    return (res.tweets ?? []).slice(0, maxItems).map((t) => ({
      source: "twitterapi_io_pain",
      externalId: t.id,
      pillar: "1_direct_pain" as const,
      defaultVectors: ["pain_friction" as const],
      title: `[X/Twitter] ${truncate(t.text.replace(/\s+/g, " "), 115)}`,
      body: t.text,
      url: t.url || `https://x.com/i/status/${t.id}`,
      author: t.author?.userName,
      publishedAt: t.createdAt,
      engagementScore: (t.likeCount ?? 0) + (t.replyCount ?? 0) * 3 + (t.retweetCount ?? 0) * 2,
    }));
  },
};

export const exaSemanticCollector: Collector = {
  descriptor: {
    id: "exa_semantic_discovery",
    name: "Exa.ai Neural Semantic Pain & Trend Discovery",
    pillar: "4_commercial_intent",
    costTier: "micro_payg",
    requiredEnv: ["EXA_API_KEY"],
    estimatedCostNote: "~2,500 FREE Lite searches/mo, then ~$7/1k PAYG",
    description: "Uses embedding search to discover niche blog post-mortems, workflow complaints, and underserved vertical gaps",
    enabledByDefault: true,
  },
  isConfigured: (cfg) => Boolean(cfg.exaApiKey),
  async collect({ config, maxItems, reportIssue }) {
    const prompts = [
      "blog post complaining about manual spreadsheet workflows or broken legacy software in small businesses",
      "post explaining why our company migrated away from an overpriced SaaS or agency tool",
    ];
    const items: RawItemInput[] = [];
    const seen = new Set<string>();

    for (const query of prompts) {
      try {
        const res = await fetchJson<{
          results?: Array<{ id?: string; title?: string; url: string; text?: string; publishedDate?: string; author?: string }>;
        }>("https://api.exa.ai/search", {
          method: "POST",
          headers: {
            "x-api-key": config.exaApiKey!,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query,
            numResults: Math.ceil(maxItems / prompts.length),
            type: "neural",
            contents: { text: { maxCharacters: 1200 } },
          }),
        });
        for (const r of res.results ?? []) {
          if (seen.has(r.url)) continue;
          seen.add(r.url);
          items.push({
            source: "exa_semantic_discovery",
            externalId: r.id || r.url,
            pillar: "4_commercial_intent",
            defaultVectors: ["pain_friction"],
            title: `[Exa Neural] ${r.title || r.url}`,
            body: r.text || r.title || r.url,
            url: r.url,
            author: r.author,
            publishedAt: r.publishedDate,
            engagementScore: 24,
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    }

    return items.slice(0, maxItems);
  },
};

export const youtubeCommentsCollector: Collector = {
  descriptor: {
    id: "youtube_pain_comments",
    name: "YouTube Tutorial & Review Pain Miner",
    pillar: "1_direct_pain",
    costTier: "free_key",
    requiredEnv: ["YOUTUBE_API_KEY"],
    estimatedCostNote: "$0 — official YouTube Data API v3 (10,000 free units/day)",
    description: "Finds high-intent software/business/consumer review videos and pulls viewer complaints & feature wishes from comments",
    enabledByDefault: true,
  },
  isConfigured: (cfg) => Boolean(cfg.youtubeApiKey),
  async collect({ config, maxItems, reportIssue }) {
    const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=date&maxResults=5&q=${encodeURIComponent(
      '"worst part about" OR "stopped using" OR "alternative to" software OR business',
    )}&key=${encodeURIComponent(config.youtubeApiKey!)}`;
    const search = await fetchJson<{
      items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string; publishedAt?: string } }>;
    }>(searchUrl);

    const items: RawItemInput[] = [];
    for (const v of search.items ?? []) {
      const videoId = v.id?.videoId;
      if (!videoId) continue;
      try {
        const cUrl = `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${videoId}&order=relevance&maxResults=5&key=${encodeURIComponent(
          config.youtubeApiKey!,
        )}`;
        const comments = await fetchJson<{
          items?: Array<{
            id: string;
            snippet?: {
              topLevelComment?: {
                snippet?: { textOriginal?: string; authorDisplayName?: string; likeCount?: number; publishedAt?: string };
              };
            };
          }>;
        }>(cUrl);

        for (const c of comments.items ?? []) {
          const s = c.snippet?.topLevelComment?.snippet;
          if (!s?.textOriginal || s.textOriginal.length < 40) continue;
          items.push({
            source: "youtube_pain_comments",
            externalId: c.id,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction"],
            title: `[YT Comment | ${truncate(v.snippet?.title || "Video", 60)}] ${truncate(s.textOriginal, 80)}`,
            body: s.textOriginal,
            url: `https://www.youtube.com/watch?v=${videoId}&lc=${c.id}`,
            author: s.authorDisplayName,
            publishedAt: s.publishedAt,
            engagementScore: (s.likeCount ?? 0) * 2 + 10,
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    }
    return items.slice(0, maxItems);
  },
};

export const powerupCollectors: Collector[] = [
  serperPainDorksCollector,
  apifyB2bReviewsCollector,
  twitterApiIoCollector,
  exaSemanticCollector,
  youtubeCommentsCollector,
];
