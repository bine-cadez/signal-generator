import type { RawItemInput } from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

/**
 * Optional high-ROI micro-budget power-ups ($0 free tiers or ~$1-$5 pay-as-you-go — NO $30-$50/mo subscriptions).
 * Every collector here automatically stays skipped unless you add its env var in `.env` or `wrangler secret put`.
 */

export const serperPainDorksCollector: Collector = {
  descriptor: {
    id: "serper_pain_dorks",
    name: "Serper.dev Google Pain & Review Dorks (G2, Canny, Shopify, Reddit)",
    pillar: "1_direct_pain",
    costTier: "micro_payg",
    requiredEnv: ["SERPER_API_KEY"],
    estimatedCostNote: "2,500 FREE starter queries (~5 months free!), then ~$1 per 1,000 searches",
    description:
      "Runs high-intent Google dorks across G2/Capterra cons, Shopify 1–2★ reviews, Canny feature boards, and Reddit manual-spreadsheet complaints",
    enabledByDefault: true,
  },
  isConfigured: (cfg) => Boolean(cfg.serperApiKey),
  async collect({ config, maxItems }) {
    const dorks = [
      'site:g2.com "what do you dislike" ("too expensive" OR "missing" OR "manual" OR "nightmare")',
      'site:capterra.com "cons" ("pricing" OR "broken" OR "alternative" OR "support")',
      'site:apps.shopify.com ("1 star" OR "2 stars") ("stopped working" OR "overpriced" OR "support")',
      'site:canny.io ("votes" OR "under review") ("export" OR "sync" OR "automation" OR "alert")',
      'site:reddit.com ("doing this manually in excel" OR "spreadsheet nightmare" OR "switched away from")',
    ];
    const items: RawItemInput[] = [];
    const seen = new Set<string>();

    await mapWithConcurrency(dorks, 2, async (q) => {
      try {
        const res = await fetchJson<{
          organic?: Array<{ title: string; link: string; snippet?: string; date?: string }>;
        }>("https://google.serper.dev/search", {
          method: "POST",
          headers: {
            "X-API-KEY": config.serperApiKey!,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ q, num: 6, tbs: "qdr:m" }),
        });

        for (const r of res.organic ?? []) {
          if (seen.has(r.link)) continue;
          seen.add(r.link);
          items.push({
            source: "serper_pain_dorks",
            externalId: r.link,
            pillar: "1_direct_pain",
            defaultVectors: ["pain_friction", "willingness_to_pay"],
            title: `[SERP Pain] ${r.title}`,
            body: `${r.snippet || r.title} (Matched dork: ${q})`,
            url: r.link,
            engagementScore: 30,
            metadata: { query: q, date: r.date },
          });
        }
      } catch {
        // Ignore single dork error
      }
    });

    return items.slice(0, maxItems);
  },
};

export const apifyB2bReviewsCollector: Collector = {
  descriptor: {
    id: "apify_b2b_reviews",
    name: "Apify B2B Marketplace Reviews ($5/mo Free Credit Tier)",
    pillar: "2_review_mining",
    costTier: "micro_payg",
    requiredEnv: ["APIFY_TOKEN"],
    estimatedCostNote: "$0/mo Free Tier includes $5/mo platform credits (enough for weekly G2/Trustpilot/Shopify deltas)",
    description: "Pulls structured 1–3 star B2B SaaS & marketplace reviews from your Apify dataset/actor runs when APIFY_TOKEN is set",
    enabledByDefault: true,
  },
  isConfigured: (cfg) => Boolean(cfg.apifyToken),
  async collect({ config, maxItems }) {
    // Pull latest items from the user's most recent completed Apify dataset (works cleanly with any G2/Shopify/Chrome/Trustpilot Actor)
    const runs = await fetchJson<{
      data?: {
        items?: Array<{
          id: string;
          status?: string;
          defaultDatasetId?: string;
          actId?: string;
        }>;
      };
    }>(`https://api.apify.com/v2/actor-runs?status=SUCCEEDED&desc=true&limit=3`, {
      headers: { Authorization: `Bearer ${config.apifyToken!}` },
      timeoutMs: 12_000,
    });

    const items: RawItemInput[] = [];
    const seen = new Set<string>();

    for (const run of (runs.data?.items ?? []).slice(0, 2)) {
      if (!run.defaultDatasetId) continue;
      try {
        const rows = await fetchJson<Array<Record<string, unknown>>>(
          `https://api.apify.com/v2/datasets/${encodeURIComponent(run.defaultDatasetId)}/items?limit=${Math.min(maxItems, 25)}&clean=true`,
          {
            headers: { Authorization: `Bearer ${config.apifyToken!}` },
            timeoutMs: 12_000,
          },
        );
        for (let idx = 0; idx < rows.length; idx++) {
          const r = rows[idx];
          const ratingRaw = r.rating ?? r.stars ?? r.score;
          const rating = typeof ratingRaw === "number" ? ratingRaw : Number(ratingRaw);
          if (Number.isFinite(rating) && rating > 3) continue;

          const text = String(r.cons || r.dislike || r.text || r.review || r.body || r.content || "").trim();
          const title = String(r.title || r.headline || r.productName || r.appName || "").trim();
          const appName = String(r.productName || r.appName || r.company || r.software || "SaaS Incumbent").trim();
          const url = String(r.url || r.reviewUrl || r.link || "https://console.apify.com");
          if (text.length < 50) continue;

          const extId = String(r.id || `${run.defaultDatasetId}:${idx}`);
          if (seen.has(extId)) continue;
          seen.add(extId);

          items.push({
            source: "apify_b2b_reviews",
            externalId: extId,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction", "willingness_to_pay"],
            title: `[B2B Review${Number.isFinite(rating) ? ` ${rating}★` : ""} | ${truncate(appName, 40)}] ${truncate(title || text, 85)}`,
            body: truncate(`${appName} review: ${text}`, 2200),
            url,
            author: r.author ? String(r.author) : undefined,
            publishedAt: r.date || r.publishedAt ? String(r.date || r.publishedAt) : undefined,
            engagementScore: 34,
            industryHint: "SMB & B2B Operations",
            metadata: { appName, rating: Number.isFinite(rating) ? rating : undefined, datasetId: run.defaultDatasetId },
          });
        }
      } catch {
        // Ignore single dataset error
      }
    }

    return items.slice(0, maxItems);
  },
};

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
  async collect({ config, maxItems }) {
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
            defaultVectors: ["pain_friction", "willingness_to_pay"],
            title: `[Exa Neural] ${r.title || r.url}`,
            body: r.text || r.title || r.url,
            url: r.url,
            author: r.author,
            publishedAt: r.publishedDate,
            engagementScore: 24,
          });
        }
      } catch {
        // Resilient per prompt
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
  async collect({ config, maxItems }) {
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
      } catch {
        // Comments disabled or quota hit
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
