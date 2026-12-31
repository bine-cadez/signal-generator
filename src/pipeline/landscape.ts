import { searchAtlassianMarketplace } from "../collectors/marketplaces.js";
import type { AppConfig } from "../config.js";
import type { MarketProduct, MarketState, SignalAtomRecord } from "../types.js";
import { decodeXml, fetchJson } from "../utils/http.js";
import { concreteTokens, truncate } from "../utils/text.js";
import { marketOf, minUnhappyReviewers, productAnchor } from "./evidence.js";

/** What a quick look at the market shows before a brief is written. The competition stage goes deeper. */
export interface Landscape {
  summary: string;
  marketState: MarketState;
  /** Products that the people in the evidence use. */
  namedCompetitors: string[];
  /** Products from a marketplace search. They match the words; whether they do the job is for the critic to say. */
  matches: MarketProduct[];
}

export interface LandscapeInput {
  atoms: SignalAtomRecord[];
  products: MarketProduct[];
  topKeywords: string[];
  /** What a buyer would type to find a solution, or "" when nobody has worked that out. */
  search: string;
  launches: SignalAtomRecord[];
}

const MAX_MATCHES = 6;

export async function checkLandscape(config: AppConfig, input: LandscapeInput): Promise<Landscape> {
  const { atoms, products, launches, search } = input;
  const competitors = new Set(products.map((p) => p.name));
  for (const a of atoms) if (a.incumbentOrTool && a.incumbentOrTool !== "None") competitors.add(a.incumbentOrTool.trim());
  const notes: string[] = [];
  let searched = false;
  let matches: MarketProduct[] = [];

  const market = marketplaceFor(productAnchor(atoms));
  if (market && search) {
    try {
      const known = new Set(products.map((p) => p.name.toLowerCase()));
      matches = (await market.search(search, config.userAgent)).filter((p) => !known.has(p.name.toLowerCase())).slice(0, MAX_MATCHES);
      searched = true;
      notes.push(`${market.name} search for "${search}": ${matches.length > 0 ? `${matches.length} products, listed as [M…]` : "no other product found"}.`);
    } catch (error) {
      notes.push(`The ${market.name} search failed.`);
      console.warn(`[landscape] ${market.name} search failed: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
    }
  }

  if (config.serperApiKey) {
    const task = search || atoms.find((a) => a.jobToBeDone)?.jobToBeDone || input.topKeywords.slice(0, 4).join(" ");
    const query = `${products[0]?.name ?? ""} ${truncate(task, 100)} software`.trim();
    try {
      const results = await searchGoogle(config.serperApiKey, query);
      searched = true;
      notes.push(
        results.length > 0
          ? `Google results for "${query}": ${results.map((r) => `${truncate(r.title, 70)} (${hostOf(r.link)})`).join("; ")}.`
          : `Google returned nothing for "${query}".`,
      );
    } catch (error) {
      notes.push("The Google search failed.");
      console.warn(`[landscape] Google search failed: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
    }
  }
  if (!searched) notes.push("Nobody has searched for competitors yet; the competition stage has to do that.");

  const themeTokens = new Set([...input.topKeywords, search].flatMap((k) => [...concreteTokens(k)]));
  const similar = launches
    .filter((a) => {
      const tokens = concreteTokens(`${a.summary} ${a.keywords.join(" ")} ${a.incumbentOrTool}`);
      return [...themeTokens].filter((t) => tokens.has(t)).length >= 2;
    })
    .slice(0, 4);
  if (similar.length > 0) {
    notes.push(`Recent launches that share words with this theme (Product Hunt, YC): ${similar.map((a) => truncate(a.summary, 90)).join("; ")}.`);
  }

  return {
    summary: notes.join(" "),
    marketState: competitors.size > 0 ? "incumbent_gap" : searched ? "open_wedge" : "unchecked",
    namedCompetitors: [...competitors].slice(0, 6),
    matches,
  };
}

// ---------------------------------------------------------------------------
// Searches
// ---------------------------------------------------------------------------

interface Marketplace {
  name: string;
  search(words: string, userAgent: string): Promise<MarketProduct[]>;
}

/** Where customers of this product would look for a solution, if it has a public search. */
function marketplaceFor(anchor: string | null): Marketplace | null {
  if (!anchor) return null;
  const market = marketOf(anchor);
  if (market === "atlassian") {
    return { name: "Atlassian Marketplace", search: (words, userAgent) => searchAtlassianMarketplace(words, MAX_MATCHES + 2, userAgent) };
  }
  if (market === "wordpress") return { name: "WordPress plugin directory", search: searchWordpress };
  if (market.startsWith("appstore:")) return { name: "App Store", search: searchAppStore };
  return null;
}

const today = () => new Date().toISOString().slice(0, 10);

function product(facts: Partial<MarketProduct> & Pick<MarketProduct, "anchor" | "marketplace" | "name" | "url" | "pricing" | "reviewCount">): MarketProduct {
  const rating = facts.rating || null;
  return {
    priceFrom: null,
    currency: null,
    period: null,
    installs: null,
    observedOn: today(),
    ...facts,
    rating: rating && Math.round(rating * 10) / 10,
    unhappyCount: minUnhappyReviewers(rating, facts.reviewCount),
  };
}

async function searchWordpress(words: string, userAgent: string): Promise<MarketProduct[]> {
  const query = new URLSearchParams({ action: "query_plugins", "request[search]": words, "request[per_page]": "10" });
  const data = await fetchJson<{
    plugins?: Array<{ slug: string; name: string; short_description?: string; rating?: number; num_ratings?: number; active_installs?: number }>;
  }>(`https://api.wordpress.org/plugins/info/1.2/?${query}`, { userAgent, timeoutMs: 20_000 });
  return (data.plugins ?? []).map((p) =>
    product({
      anchor: `wporg:${p.slug}`,
      marketplace: "wordpress.org",
      name: decodeXml(p.name),
      url: `https://wordpress.org/plugins/${p.slug}/`,
      about: decodeXml(p.short_description ?? ""),
      // The directory only holds plugins with a free version; it does not say whether a paid one exists
      pricing: "free",
      rating: (p.rating ?? 0) / 20,
      reviewCount: p.num_ratings ?? 0,
      installs: p.active_installs ?? null,
    }),
  );
}

async function searchAppStore(words: string, userAgent: string): Promise<MarketProduct[]> {
  const query = new URLSearchParams({ term: words, entity: "software", country: "us", limit: "10" });
  const data = await fetchJson<{
    results?: Array<{ trackId: number; trackName: string; trackViewUrl: string; description?: string; averageUserRating?: number; userRatingCount?: number }>;
  }>(`https://itunes.apple.com/search?${query}`, { userAgent, timeoutMs: 20_000 });
  return (data.results ?? []).map((a) =>
    product({
      anchor: `appstore:${a.trackId}`,
      marketplace: "App Store",
      name: a.trackName,
      url: a.trackViewUrl.replace(/\?.*$/, ""),
      about: a.description,
      // Business apps are free to download and bill elsewhere, so the store price says nothing
      pricing: "unknown",
      rating: a.averageUserRating,
      reviewCount: a.userRatingCount ?? 0,
    }),
  );
}

async function searchGoogle(apiKey: string, q: string): Promise<Array<{ title: string; link: string }>> {
  const res = await fetchJson<{ organic?: Array<{ title: string; link: string }> }>("https://google.serper.dev/search", {
    method: "POST",
    headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ q, num: 8 }),
  });
  return (res.organic ?? []).slice(0, 6);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "?";
  }
}
