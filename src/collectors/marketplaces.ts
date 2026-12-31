import { minUnhappyReviewers } from "../pipeline/evidence.js";
import type { MarketProduct, RawItemInput } from "../types.js";
import { decodeXml, fetchJson, fetchText, mapWithConcurrency } from "../utils/http.js";
import { stripHtml, truncate } from "../utils/text.js";
import { rotate, stalestFirst } from "./rotate.js";
import type { Collector } from "./types.js";

/**
 * Marketplaces that show what people pay. A price, a review count and unhappy reviewers prove demand
 * better than any forum thread, so these collectors store product facts next to the review texts.
 */

const today = () => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// WooCommerce Marketplace
// ---------------------------------------------------------------------------

interface WooPage {
  total_pages?: number;
  products?: Array<{
    slug: string;
    title: string;
    link: string;
    raw_price?: number;
    currency?: string;
    rating?: number | null;
    reviews_count?: number | null;
  }>;
}

export const woocommerceMarketplaceCollector: Collector = {
  descriptor: {
    id: "woocommerce_marketplace",
    name: "WooCommerce Marketplace: paid extensions",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0, public product search API (allowed in robots.txt)",
    description:
      "Yearly price, rating and review count of every paid WooCommerce extension. Product facts only; the API has no review texts",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, reportIssue, saveProducts }) {
    const fetchPage = (page: number) =>
      fetchJson<WooPage>(`https://woocommerce.com/wp-json/wccom-extensions/1.0/search?per_page=100&page=${page}`, {
        userAgent: config.userAgent,
        timeoutMs: 20_000,
      });
    const first = await fetchPage(1);
    const pages = Array.from({ length: Math.min(40, first.total_pages ?? 1) - 1 }, (_, i) => i + 2);
    const rest = await mapWithConcurrency(pages, 3, async (page) => {
      try {
        return (await fetchPage(page)).products ?? [];
      } catch (error) {
        reportIssue(error);
        return [];
      }
    });

    const products = new Map<string, MarketProduct>();
    for (const p of [first.products ?? [], ...rest].flat()) {
      const reviewCount = p.reviews_count ?? 0;
      if (!p.raw_price || reviewCount === 0) continue;
      const anchor = `woocommerce:${p.slug}`;
      products.set(anchor, {
        anchor,
        marketplace: "woocommerce",
        name: decodeXml(p.title),
        url: p.link.replace(/\?.*$/, ""),
        priceFrom: p.raw_price,
        currency: p.currency ?? "USD",
        period: "year",
        pricing: "paid",
        rating: p.rating ?? null,
        reviewCount,
        unhappyCount: minUnhappyReviewers(p.rating ?? null, reviewCount),
        installs: null,
        observedOn: today(),
      });
    }
    await saveProducts([...products.values()]);
    return [];
  },
};

// ---------------------------------------------------------------------------
// Atlassian Marketplace
// ---------------------------------------------------------------------------

const ATLASSIAN = "https://marketplace.atlassian.com";
const ATLASSIAN_APPS_PER_RUN = 12;

interface AtlassianAddon {
  key?: string;
  name?: string;
  tagLine?: string;
  summary?: string;
  _links?: { alternate?: { href?: string } };
  _embedded?: {
    reviews?: { averageStars?: number; count?: number };
    distribution?: { totalInstalls?: number };
    categories?: Array<{ name?: string }>;
  };
}

interface AtlassianPrice {
  amount?: number;
  monthsValid?: number;
  /** The team size that this price is for. */
  unitCount?: number;
}

/**
 * The lowest price, which is for 10 or 15 users, and the price for 100 users. Among 39 apps in December 2026 the second was
 * 7 to 74 times the first, so the lowest price alone makes every idea for this marketplace look tiny.
 * Apps that are free for 10 users list their first paid size only as a yearly price.
 */
function atlassianPrices(prices: AtlassianPrice[]): Pick<MarketProduct, "priceFrom" | "price100Users" | "currency" | "period" | "pricing"> {
  const paid = (months: number) => prices.filter((p) => p.monthsValid === months && (p.amount ?? 0) > 0);
  const [listed, period] = paid(1).length > 0 ? [paid(1), "month" as const] : [paid(12), "year" as const];
  const amounts = listed.map((p) => p.amount!);
  const hasFreeTier = prices.some((p) => p.amount === 0);
  return {
    priceFrom: amounts.length > 0 ? Math.min(...amounts) : null,
    price100Users: paid(12).find((p) => p.unitCount === 100)?.amount ?? null,
    currency: amounts.length > 0 ? "USD" : null,
    period: amounts.length > 0 ? period : null,
    pricing: amounts.length === 0 ? (hasFreeTier ? "free" : "unlisted") : hasFreeTier ? "freemium" : "paid",
  };
}

const atlassianUrl = (addon: AtlassianAddon) =>
  `${ATLASSIAN}${addon._links?.alternate?.href?.replace(/\?.*$/, "") ?? `/search?query=${encodeURIComponent(addon.name ?? "")}`}`;

/** Rating, installs and prices of one app. Lists report 0 stars for most apps, so each app has to be asked for itself. */
async function fetchAtlassianProduct(key: string, userAgent: string): Promise<MarketProduct> {
  const path = `${ATLASSIAN}/rest/2/addons/${encodeURIComponent(key)}`;
  const [app, prices] = await Promise.all([
    fetchJson<AtlassianAddon>(path, { userAgent }),
    fetchJson<{ items?: AtlassianPrice[] }>(`${path}/pricing/cloud/live`, { userAgent }),
  ]);
  const rating = app._embedded?.reviews?.averageStars || null;
  const reviewCount = app._embedded?.reviews?.count ?? 0;
  return {
    anchor: `atlassian:${key}`,
    marketplace: "atlassian",
    name: app.name ?? key,
    url: atlassianUrl(app),
    about: app.tagLine || app.summary,
    category: app._embedded?.categories?.[0]?.name,
    ...atlassianPrices(prices.items ?? []),
    rating,
    reviewCount,
    unhappyCount: minUnhappyReviewers(rating, reviewCount),
    installs: app._embedded?.distribution?.totalInstalls ?? null,
    observedOn: today(),
  };
}

/** Cloud apps that match these words, best match first. An app that cannot be read is left out. */
export async function searchAtlassianMarketplace(words: string, limit: number, userAgent: string): Promise<MarketProduct[]> {
  const query = new URLSearchParams({ hosting: "cloud", limit: String(limit), text: words });
  const found = await fetchJson<{ _embedded?: { addons?: AtlassianAddon[] } }>(`${ATLASSIAN}/rest/2/addons?${query}`, { userAgent, timeoutMs: 20_000 });
  const apps = await mapWithConcurrency(found._embedded?.addons ?? [], 3, async ({ key }) => {
    try {
      return key ? await fetchAtlassianProduct(key, userAgent) : null;
    } catch {
      return null;
    }
  });
  return apps.filter((a) => a !== null);
}

export const atlassianMarketplaceReviewsCollector: Collector = {
  descriptor: {
    id: "atlassian_marketplace_reviews",
    name: "Atlassian Marketplace: paid Jira and Confluence apps",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0, official Atlassian Marketplace REST API",
    description: "Price, installs, rating and the latest 1–3★ reviews of the 100 most popular paid cloud apps, 12 apps per run",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems, reportIssue, saveProducts }) {
    const get = <T>(path: string) => fetchJson<T>(`${ATLASSIAN}/rest/2/addons${path}`, { userAgent: config.userAgent });
    const lists = await mapWithConcurrency([0, 50], 2, async (offset) => {
      try {
        const page = await get<{ _embedded?: { addons?: AtlassianAddon[] } }>(
          `?hosting=cloud&cost=marketplace&filter=popular&limit=50&offset=${offset}`,
        );
        return page._embedded?.addons ?? [];
      } catch (error) {
        reportIssue(error);
        return [];
      }
    });
    const candidates = lists.flat().flatMap((a) => (a.key ? [{ key: a.key, anchor: `atlassian:${a.key}` }] : []));
    const apps = (await stalestFirst(repo, candidates)).slice(0, ATLASSIAN_APPS_PER_RUN);

    const items: RawItemInput[] = [];
    await mapWithConcurrency(apps, 3, async ({ key, anchor }) => {
      try {
        const [product, reviews] = await Promise.all([
          fetchAtlassianProduct(key, config.userAgent),
          get<{
            _embedded?: {
              reviews?: Array<{
                id?: string;
                stars?: number;
                review?: string;
                date?: string;
                _links?: { alternate?: { href?: string } };
                _embedded?: { author?: { name?: string } };
              }>;
            };
          }>(`/${encodeURIComponent(key)}/reviews?sort=recent&limit=50`),
        ]);
        const { name, url } = product;
        const unhappy = (reviews._embedded?.reviews ?? []).filter((r) => (r.stars ?? 5) <= 3);
        await saveProducts([{ ...product, unhappyCount: Math.max(unhappy.length, product.unhappyCount) }]);

        for (const r of unhappy) {
          const text = stripHtml(r.review ?? "");
          if (text.length < 40) continue;
          items.push({
            source: "atlassian_marketplace_reviews",
            externalId: `atl:${key}:${r.id ?? text.slice(0, 40)}`,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction"],
            title: `[Atlassian ${r.stars}★ | ${truncate(name, 60)}]`,
            body: truncate(text, 2400),
            url: r._links?.alternate?.href ? `${ATLASSIAN}${r._links.alternate.href}` : url,
            author: r._embedded?.author?.name,
            publishedAt: r.date,
            engagementScore: 30 - (r.stars ?? 3) * 5,
            industryHint: "AI, DevTools & Cloud Infra",
            metadata: { anchor, speaker: "customer", appName: name, stars: r.stars },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    });
    return newestPerProduct(items, maxItems);
  },
};

/** Shared problems only show up when many reviews of the same product are read, so the limit is per product. */
function newestPerProduct(items: RawItemInput[], limit: number): RawItemInput[] {
  const kept = new Map<unknown, number>();
  return [...items]
    .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))
    .filter((item) => {
      const n = (kept.get(item.metadata?.anchor) ?? 0) + 1;
      kept.set(item.metadata?.anchor, n);
      return n <= limit;
    });
}

// ---------------------------------------------------------------------------
// Shopify App Store (opt-in)
// ---------------------------------------------------------------------------

const SHOPIFY = "https://apps.shopify.com";
const SHOPIFY_APPS_PER_RUN = 10;
const SHOPIFY_CATEGORIES = [
  "store-management-operations",
  "store-management-finances",
  "store-management-support",
  "orders-and-shipping",
  "marketing-and-conversion",
  "selling-products",
  "sales-channels",
  "finding-products",
  "store-design",
];

export interface ShopifyCard {
  handle: string;
  name: string;
  rating: number;
  reviewCount: number;
}

export function parseShopifyCards(html: string): ShopifyCard[] {
  return html
    .split('data-controller="app-card"')
    .slice(1)
    .flatMap((card) => {
      const handle = /data-app-card-handle-value="([^"]+)"/.exec(card)?.[1];
      const name = /data-app-card-name-value="([^"]+)"/.exec(card)?.[1];
      const text = stripHtml(card);
      const rating = /([\d.]+)\s*out of 5 stars/.exec(text)?.[1];
      const reviews = /([\d,]+)\s*total reviews/.exec(text)?.[1];
      if (!handle || !name || !rating || !reviews) return [];
      return [{ handle, name: decodeXml(name), rating: Number(rating), reviewCount: Number(reviews.replace(/,/g, "")) }];
    });
}

export function parseShopifyReviews(html: string) {
  // Filter panel: one checkbox per star rating, followed by an icon and the number of reviews in brackets
  const counts = new Map<number, number>();
  for (const option of html.split('name="ratings[]"').slice(1)) {
    const stars = /value="([1-5])"/.exec(option)?.[1];
    const count = />\(([\d,.]+[KkMm]?)\)</.exec(option.slice(0, 4000))?.[1];
    if (stars && count) counts.set(Number(stars), parseCount(count));
  }
  const reviews = html
    .split('data-merchant-review=""')
    .slice(1)
    .flatMap((block) => {
      const own = block.split("data-merchant-review-reply")[0];
      const id = /data-review-content-id="(\d+)"/.exec(own)?.[1];
      const stars = /aria-label="([1-5]) out of 5 stars"/.exec(own)?.[1];
      const text = [...own.matchAll(/<p class="tw-break-words">([\s\S]*?)<\/p>/g)].map((m) => stripHtml(m[1])).join("\n").trim();
      if (!id || !stars || !text) return [];
      const date = /\b((?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4})\b/.exec(own)?.[1];
      return [
        {
          id,
          stars: Number(stars),
          text,
          store: decodeXml(/title="([^"]+)"/.exec(own)?.[1] ?? ""),
          publishedAt: date ? new Date(`${date} UTC`).toISOString() : undefined,
        },
      ];
    });
  return { counts, reviews };
}

export function parseShopifyPrice(html: string): Pick<MarketProduct, "priceFrom" | "pricing"> {
  const cards = html.split("app-details-pricing-plan-card").slice(1).map((card) => stripHtml(card.slice(0, 2500)));
  const monthly = cards.flatMap((text) => {
    const price = /\$\s?([\d,]+(?:\.\d+)?)\s*\/\s*month/.exec(text)?.[1];
    return price ? [Number(price.replace(/,/g, ""))] : [];
  });
  const paid = monthly.filter((p) => p > 0);
  const hasFreePlan = cards.some((text) => /\bfree(?: to install| plan)?\b(?! trial)/i.test(text.slice(0, 160)));
  if (paid.length === 0) return { priceFrom: null, pricing: hasFreePlan ? "free" : "unlisted" };
  return { priceFrom: Math.min(...paid), pricing: hasFreePlan ? "freemium" : "paid" };
}

function parseCount(text: string): number {
  const n = Number(text.replace(/[,KkMm]/g, ""));
  return Math.round(n * (/k$/i.test(text) ? 1_000 : /m$/i.test(text) ? 1_000_000 : 1));
}

export const shopifyAppReviewsCollector: Collector = {
  descriptor: {
    id: "shopify_app_reviews",
    name: "Shopify App Store: 1★ reviews of paid apps (opt-in)",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0. Off by default: robots.txt allows these pages, but Shopify's terms forbid scrapers",
    description: "Price, rating breakdown and newest 1★ reviews of mid-size apps, 10 apps per run. Turn it on only if you accept Shopify's terms (section 1.9)",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems, reportIssue, saveProducts }) {
    const get = (path: string) => fetchText(`${SHOPIFY}${path}`, { userAgent: config.userAgent, timeoutMs: 20_000 });
    const cards = new Map<string, ShopifyCard & { anchor: string }>();
    await mapWithConcurrency(rotate(SHOPIFY_CATEGORIES, 3), 2, async (category) => {
      try {
        for (const card of parseShopifyCards(await get(`/categories/${category}`))) {
          cards.set(card.handle, { ...card, anchor: `shopify:${card.handle}` });
        }
      } catch (error) {
        reportIssue(error);
      }
    });
    // Large apps have a team behind them, and tiny ones prove no demand
    const candidates = [...cards.values()]
      .filter((c) => c.reviewCount >= 20 && c.reviewCount <= 1500 && c.rating <= 4.7)
      .sort((a, b) => minUnhappyReviewers(b.rating, b.reviewCount) - minUnhappyReviewers(a.rating, a.reviewCount));
    const apps = (await stalestFirst(repo, candidates)).slice(0, SHOPIFY_APPS_PER_RUN);

    const items: RawItemInput[] = [];
    await mapWithConcurrency(apps, 2, async (app) => {
      try {
        const reviewPage = `/${app.handle}/reviews?ratings%5B%5D=1&sort_by=newest`;
        const { counts, reviews } = parseShopifyReviews(await get(reviewPage));
        const price = parseShopifyPrice(await get(`/${app.handle}`));
        await saveProducts([
          {
            anchor: app.anchor,
            marketplace: "shopify",
            name: app.name,
            url: `${SHOPIFY}/${app.handle}`,
            ...price,
            currency: price.priceFrom === null ? null : "USD",
            period: price.priceFrom === null ? null : "month",
            rating: app.rating,
            reviewCount: app.reviewCount,
            unhappyCount:
              counts.size > 0
                ? [1, 2, 3].reduce((n, stars) => n + (counts.get(stars) ?? 0), 0)
                : minUnhappyReviewers(app.rating, app.reviewCount),
            installs: null,
            observedOn: today(),
          },
        ]);
        for (const r of reviews) {
          if (r.text.length < 40) continue;
          items.push({
            source: "shopify_app_reviews",
            externalId: `shopify:${app.handle}:${r.id}`,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction"],
            title: `[Shopify ${r.stars}★ | ${truncate(app.name, 60)}]`,
            body: truncate(r.text, 2400),
            url: `${SHOPIFY}${reviewPage}`,
            author: r.store || undefined,
            publishedAt: r.publishedAt,
            engagementScore: 30 - r.stars * 5,
            industryHint: "E-Commerce & Retail",
            metadata: { anchor: app.anchor, speaker: "customer", appName: app.name, stars: r.stars },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    });
    return newestPerProduct(items, maxItems);
  },
};
