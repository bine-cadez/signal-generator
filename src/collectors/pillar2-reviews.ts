import type { RawItemInput } from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { stripHtml } from "../utils/text.js";
import type { Collector } from "./types.js";

export const wordpressPluginsCollector: Collector = {
  descriptor: {
    id: "wordpress_plugins",
    name: "WordPress.org Plugin Gap Scanner",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official WordPress.org Plugins API v1.2",
    description: "Finds high-install SMB plugins (10k–5M+ installs) with poor ratings or stale maintenance — prime replacement wedges",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const queries = ["invoice", "booking", "crm", "woocommerce", "shipping", "seo"];
    const items: RawItemInput[] = [];
    const seen = new Set<string>();

    await mapWithConcurrency(queries, 2, async (search) => {
      try {
        const url = `https://api.wordpress.org/plugins/info/1.2/?action=query_plugins&request[search]=${encodeURIComponent(search)}&request[per_page]=12`;
        const data = await fetchJson<{
          plugins?: Array<{
            slug: string;
            name: string;
            short_description?: string;
            active_installs?: number;
            rating?: number;
            num_ratings?: number;
            support_threads?: number;
            support_threads_resolved?: number;
            last_updated?: string;
          }>;
        }>(url, { userAgent: config.userAgent });

        for (const p of data.plugins ?? []) {
          if (seen.has(p.slug)) continue;
          const installs = p.active_installs ?? 0;
          const rating = p.rating ?? 100;
          const threads = p.support_threads ?? 0;
          const resolved = p.support_threads_resolved ?? 0;
          const unresolvedRatio = threads > 0 ? 1 - resolved / threads : 0;

          // Flag high-install plugins that show dissatisfaction, unresolved support backlog, or large active demand
          if (installs < 5_000) continue;
          const hasPainSignal = rating < 86 || unresolvedRatio > 0.45 || installs >= 100_000;
          if (!hasPainSignal) continue;

          seen.add(p.slug);
          const stars = (rating / 20).toFixed(1);
          items.push({
            source: "wordpress_plugins",
            externalId: p.slug,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction", "willingness_to_pay"],
            title: `[WP Plugin ${stars}★ | ${installs.toLocaleString()} installs] ${stripHtml(p.name)}`,
            body: `${stripHtml(p.short_description || "")}. Active installs: ${installs.toLocaleString()}, Rating: ${stars}/5 (${p.num_ratings ?? 0} reviews), Support threads resolved: ${resolved}/${threads}, Last updated: ${p.last_updated || "unknown"}. Category query: ${search}.`,
            url: `https://wordpress.org/plugins/${p.slug}/`,
            publishedAt: new Date().toISOString(),
            engagementScore: Math.log10(Math.max(10, installs)) * 12 + (100 - rating) * 0.8 + unresolvedRatio * 20,
            industryHint: search === "woocommerce" || search === "shipping" ? "E-Commerce & Retail" : "SMB & B2B Operations",
            metadata: { installs, rating, stars, threads, resolved, lastUpdated: p.last_updated, query: search },
          });
        }
      } catch {
        // Resilient per query
      }
    });

    return items.sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0)).slice(0, maxItems);
  },
};

export const appleAppStoreReviewsCollector: Collector = {
  descriptor: {
    id: "apple_appstore_charts",
    name: "Apple App Store Top Charts & Category Demand",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — Apple Marketing Tools Public JSON Feed",
    description: "Tracks surging top consumer & productivity iOS apps and genre shifts showing active mobile demand",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const limit = Math.min(maxItems, 25);
    const top = await fetchJson<{
      feed?: {
        results?: Array<{
          id: string;
          name: string;
          artistName?: string;
          url?: string;
          releaseDate?: string;
          genres?: Array<{ name: string }>;
        }>;
      };
    }>(`https://rss.marketingtools.apple.com/api/v2/us/apps/top-free/${limit}/apps.json`, {
      userAgent: config.userAgent,
    });

    return (top.feed?.results ?? []).map((app, idx) => {
      const genres = (app.genres ?? []).map((g) => g.name).join(", ") || "Mobile Consumer";
      return {
        source: "apple_appstore_charts",
        externalId: `ios:${app.id}`,
        pillar: "2_review_mining" as const,
        defaultVectors: ["willingness_to_pay" as const, "market_saturation" as const],
        title: `[App Store #${idx + 1} | ${genres}] ${app.name} by ${app.artistName || "Publisher"}`,
        body: `Ranked #${idx + 1} on US iOS App Store in ${genres}. Publisher: ${app.artistName || "Unknown"}. Release date: ${app.releaseDate || "recent"}. High consumer download velocity indicates strong active demand and potential unbundled niche opportunities.`,
        url: app.url || `https://apps.apple.com/us/app/id${app.id}`,
        publishedAt: new Date().toISOString(),
        engagementScore: Math.max(10, 35 - idx),
        industryHint: genres.includes("Finance")
          ? "Fintech, Tax & Accounting"
          : genres.includes("Shopping")
            ? "E-Commerce & Retail"
            : "Consumer Mobile",
        metadata: { rank: idx + 1, appId: app.id, artist: app.artistName, genres },
      };
    });
  },
};

export const steamFeaturedCollector: Collector = {
  descriptor: {
    id: "steam_featured",
    name: "Steam Top Sellers & Rising Titles",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — Steam Store Featured Categories JSON API",
    description: "Tracks Steam top sellers and new releases — signals consumer entertainment, utility, and modding demand",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const data = await fetchJson<{
      top_sellers?: { items?: Array<{ id: number; name: string; final_price?: number; discount_percent?: number }> };
      new_releases?: { items?: Array<{ id: number; name: string; final_price?: number }> };
    }>("https://store.steampowered.com/api/featuredcategories", { userAgent: config.userAgent });

    const combined = [
      ...(data.top_sellers?.items ?? []).map((x) => ({ ...x, bucket: "Top Seller" })),
      ...(data.new_releases?.items ?? []).map((x) => ({ ...x, bucket: "New Release" })),
    ];
    const seen = new Set<number>();
    const items: RawItemInput[] = [];

    for (const g of combined) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      const price = g.final_price ? `$${(g.final_price / 100).toFixed(2)}` : "Free";
      items.push({
        source: "steam_featured",
        externalId: `steam:${g.id}`,
        pillar: "2_review_mining",
        defaultVectors: ["willingness_to_pay"],
        title: `[Steam ${g.bucket}] ${g.name} (${price})`,
        body: `Trending on Steam (${g.bucket}) priced at ${price}. Strong consumer willingness to pay in gaming/utility category.`,
        url: `https://store.steampowered.com/app/${g.id}/`,
        engagementScore: g.bucket === "Top Seller" ? 30 : 20,
        industryHint: "Creator, Media & Gaming",
        metadata: { appId: g.id, bucket: g.bucket, priceCents: g.final_price },
      });
      if (items.length >= Math.min(maxItems, 12)) break;
    }

    return items;
  },
};

export const pillar2Collectors: Collector[] = [
  wordpressPluginsCollector,
  appleAppStoreReviewsCollector,
  steamFeaturedCollector,
];
