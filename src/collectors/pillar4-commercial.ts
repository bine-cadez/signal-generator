import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, mapWithConcurrency, parseXmlFeed } from "../utils/http.js";
import { stripHtml } from "../utils/text.js";
import type { Collector } from "./types.js";

const NEWS_NOISE_REGEX =
  /\b(nfl|nba|mlb|nhl|premier league|champions league|world cup|box office|celebrity|kardashian|grammys?|oscars?|horoscope|weather forecast)\b/i;

export const googleTrendsRssCollector: Collector = {
  descriptor: {
    id: "google_trends_rss",
    name: "Google Trends Daily Breakout Searches (Opt-in)",
    pillar: "4_commercial_intent",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public Google Trends Daily RSS (opt-in; heavy sports/celebrity traffic)",
    description: "Real-time US breakout search queries — disabled by default to avoid sports & pop-culture noise",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const xml = await fetchText("https://trends.google.com/trending/rss?geo=US", {
      userAgent: config.userAgent,
    });
    const entries = parseXmlFeed(xml);

    return entries
      .filter((e) => !NEWS_NOISE_REGEX.test(`${e.title} ${e.extra?.newsHeadline || ""}`) && !/\bvs\.?\b/i.test(e.title))
      .slice(0, maxItems)
      .map((e) => {
        const trafficStr = e.extra?.approxTraffic || "";
        const trafficNum = Number(trafficStr.replace(/[^0-9]/g, "")) || 1000;
        const headline = e.extra?.newsHeadline ? ` — Related news: ${e.extra.newsHeadline}` : "";
        return {
          source: "google_trends_rss",
          externalId: `${e.title.toLowerCase()}:${(e.publishedAt || "").slice(0, 10)}`,
          pillar: "4_commercial_intent" as const,
          defaultVectors: ["timing_trigger" as const],
          title: `[Google Trends ${trafficStr || "Breakout"}] ${e.title}`,
          body: `Breakout search trend "${e.title}" (${trafficStr || "rising"} searches)${headline}. ${stripHtml(e.summary)}`,
          url: e.link || `https://trends.google.com/trends/explore?q=${encodeURIComponent(e.title)}`,
          publishedAt: e.publishedAt,
          engagementScore: Math.log10(Math.max(100, trafficNum)) * 12,
          metadata: { approxTraffic: trafficStr, newsHeadline: e.extra?.newsHeadline },
        };
      });
  },
};

export const googleNewsTriggersCollector: Collector = {
  descriptor: {
    id: "google_news_triggers",
    name: "Google News Market-Trigger Scanner",
    pillar: "4_commercial_intent",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public Google News RSS search (B2B/SaaS/SMB catalysts)",
    description:
      "Monitors vendor pricing backlash, product sunsets, PE acquisitions, and compliance deadlines that force buyers to switch",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems, reportIssue }) {
    const perQuery = Math.max(4, Math.ceil(maxItems / config.googleNewsQueries.length));
    const items: RawItemInput[] = [];
    const seen = new Set<string>();

    await mapWithConcurrency(config.googleNewsQueries, 2, async ({ query, label }) => {
      try {
        const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
        const xml = await fetchText(url, { userAgent: config.userAgent });
        const entries = parseXmlFeed(xml)
          .filter((e) => !NEWS_NOISE_REGEX.test(`${e.title} ${e.summary}`))
          .slice(0, perQuery);
        for (const e of entries) {
          if (seen.has(e.title)) continue;
          seen.add(e.title);
          items.push({
            source: "google_news_triggers",
            externalId: e.id.slice(0, 180),
            pillar: "4_commercial_intent",
            defaultVectors: ["timing_trigger", "pain_friction"],
            title: `[News | ${label}] ${e.title}`,
            body: stripHtml(e.summary || e.title),
            url: e.link,
            publishedAt: e.publishedAt,
            engagementScore: 22,
            metadata: { triggerCategory: label, query },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    });

    return items.slice(0, maxItems);
  },
};

export const wikimediaSpikesCollector: Collector = {
  descriptor: {
    id: "wikimedia_spikes",
    name: "Wikimedia Global Attention Spikes (Opt-in)",
    pillar: "4_commercial_intent",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official Wikimedia REST Pageviews API (opt-in; mostly pop-culture/celebrities)",
    description: "Tracks surging Wikipedia articles globally — disabled by default to prevent pop-culture noise",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    // Query 2 days ago to guarantee complete daily rollups
    const d = new Date(Date.now() - 2 * 86400_000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");

    const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${yyyy}/${mm}/${dd}`;
    const data = await fetchJson<{
      items?: Array<{ articles?: Array<{ article: string; views: number; rank: number }> }>;
    }>(url, { userAgent: config.userAgent });

    const ignored = new Set(["Main_Page", "Special:Search", "Wikipedia:Featured_pictures", "-"]);
    const articles = (data.items?.[0]?.articles ?? [])
      .filter((a) => !ignored.has(a.article) && !a.article.startsWith("Special:") && !a.article.startsWith("Wikipedia:"))
      .slice(0, Math.min(maxItems, 20));

    return articles.map((a) => {
      const cleanTitle = a.article.replace(/_/g, " ");
      return {
        source: "wikimedia_spikes",
        externalId: `${yyyy}-${mm}-${dd}:${a.article}`,
        pillar: "4_commercial_intent" as const,
        defaultVectors: ["timing_trigger" as const],
        title: `[Wiki Spike #${a.rank}] ${cleanTitle} (${a.views.toLocaleString()} views/day)`,
        body: `Wikipedia article "${cleanTitle}" ranked #${a.rank} globally with ${a.views.toLocaleString()} views on ${yyyy}-${mm}-${dd}.`,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(a.article)}`,
        publishedAt: `${yyyy}-${mm}-${dd}T00:00:00Z`,
        engagementScore: Math.log10(Math.max(100, a.views)) * 10,
        metadata: { rank: a.rank, views: a.views },
      };
    });
  },
};

export const pillar4Collectors: Collector[] = [
  googleNewsTriggersCollector,
  googleTrendsRssCollector,
  wikimediaSpikesCollector,
];
