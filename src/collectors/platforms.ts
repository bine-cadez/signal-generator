import type { MarketProduct } from "../types.js";

/**
 * Prices of the platforms whose forums and idea boards are read, checked by hand on this date.
 * They only show that the people there use a product with paid plans, so small changes do not matter.
 */
const CHECKED_ON = "2026-12-31";

type PlatformFacts = Pick<MarketProduct, "name" | "url" | "pricing"> & Partial<Pick<MarketProduct, "priceFrom" | "currency" | "period">>;

const PLATFORMS: Record<string, PlatformFacts> = {
  jira: { name: "Jira", url: "https://www.atlassian.com/software/jira/pricing", pricing: "freemium", priceFrom: 8.48, currency: "USD", period: "user_month" },
  jsm: {
    name: "Jira Service Management",
    url: "https://www.atlassian.com/software/jira/service-management/pricing",
    pricing: "freemium",
    priceFrom: 21.5,
    currency: "USD",
    period: "user_month",
  },
  confluence: { name: "Confluence", url: "https://www.atlassian.com/software/confluence/pricing", pricing: "freemium", priceFrom: 5.78, currency: "USD", period: "user_month" },
  n8n: { name: "n8n", url: "https://n8n.io/pricing/", pricing: "freemium", priceFrom: 20, currency: "EUR", period: "month" },
  asana: { name: "Asana", url: "https://asana.com/pricing", pricing: "freemium", priceFrom: 10.99, currency: "USD", period: "user_month" },
  glide: { name: "Glide", url: "https://www.glideapps.com/pricing", pricing: "freemium", priceFrom: 25, currency: "USD", period: "month" },
  quickfile: { name: "QuickFile", url: "https://www.quickfile.co.uk/home/pricing", pricing: "freemium", priceFrom: 60, currency: "GBP", period: "year" },
  auth0: { name: "Auth0", url: "https://auth0.com/pricing", pricing: "freemium", priceFrom: 35, currency: "USD", period: "month" },
  ghost: { name: "Ghost", url: "https://ghost.org/pricing/", pricing: "freemium", priceFrom: 18, currency: "USD", period: "month" },
  retool: { name: "Retool", url: "https://retool.com/pricing", pricing: "freemium", priceFrom: 9, currency: "EUR", period: "user_month" },
  shopify: { name: "Shopify", url: "https://www.shopify.com/pricing", pricing: "paid", priceFrom: 27, currency: "EUR", period: "month" },
  coda: { name: "Coda", url: "https://coda.io/pricing", pricing: "unlisted" },
  bubble: { name: "Bubble", url: "https://bubble.io/pricing", pricing: "unlisted" },
  make: { name: "Make", url: "https://www.make.com/en/pricing", pricing: "unlisted" },
};

export const platformAnchor = (id: string) => `platform:${id}`;

/** The stored price facts of these platforms; unknown ids are skipped. */
export function platformProducts(ids: string[]): MarketProduct[] {
  return [...new Set(ids)].flatMap((id) => {
    const facts = PLATFORMS[id];
    if (!facts) return [];
    return {
      anchor: platformAnchor(id),
      marketplace: "platform",
      priceFrom: null,
      currency: null,
      period: null,
      rating: null,
      reviewCount: 0,
      unhappyCount: 0,
      installs: null,
      observedOn: CHECKED_ON,
      ...facts,
    };
  });
}
