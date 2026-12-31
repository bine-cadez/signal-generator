import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, mapWithConcurrency } from "../utils/http.js";
import { checkPublicHttpUrl } from "../utils/net.js";
import { sha256, stripHtml, truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

const PREDICTION_SPORTS_OR_TRIVIA_RE =
  /\b(vs\.|spread:|o\/u|over\/under|nba|nfl|nhl|mlb|ufc|fifa|premier league|champions league|la liga|serie a|bundesliga|dota|cs2|esports|eagles|colts|bears|dolphins|chiefs|lakers|celtics|yankees|super bowl|world series|mvp|oscar|grammy|emmy|eurovision|tweet|elon musk post|before 204\d|before 205\d|millennium prize|prime minister|president of|leave office)\b/i;

const PREDICTION_COMMERCIAL_RE =
  /\b(tariff|fed |federal reserve|interest rate|inflation|cpi|recession|gdp|sec |ftc |fda |antitrust|merger|acquisition|ipo|ai |openai|anthropic|nvidia|apple|google|microsoft|tiktok|ban|regulation|tax|climate|energy|oil|housing|mortgage|crypto|stablecoin|etf|supply chain|semiconductor|chip|china trade|healthcare|drug approval)\b/i;

/**
 * Extracts a stable structured pricing signature (currency amounts + billing cadence + plan tiers)
 * so marketing copy tweaks, CSRF tokens, or CSS/HTML churn never trigger fake pricing-hike alerts.
 */
export function extractStructuredPricingSignature(html: string): {
  signature: string;
  excerpt: string;
} {
  const clean = stripHtml(html).slice(0, 12_000);
  const prices = [...new Set((clean.match(/(?:\$|€|£)\s?\d{1,5}(?:[.,]\d{1,2})?(?:\s*(?:\/|\bper\b)\s*(?:mo|month|yr|year|user|seat|member|workspace|editor))?/gi) ?? []).map((p) => p.replace(/\s+/g, " ").trim().toLowerCase()))].sort();
  const tiers = [...new Set((clean.match(/\b(free tier|free plan|starter|hobby|pro|plus|team|business|organization|enterprise|scale|growth|basic|essential|advanced)\b/gi) ?? []).map((t) => t.toLowerCase()))].sort();
  const limits = [...new Set((clean.match(/\b\d+(?:,\d{3})*\s*(?:seats?|users?|projects?|workflows?|executions?|requests?|gb|tb|credits?|contacts?|emails?)\b/gi) ?? []).map((l) => l.replace(/\s+/g, " ").trim().toLowerCase()))].sort().slice(0, 20);

  if (prices.length === 0 && tiers.length === 0) {
    return { signature: "", excerpt: "" };
  }

  const signature = JSON.stringify({ prices: prices.slice(0, 25), tiers: tiers.slice(0, 15), limits });
  const excerpt = `Prices: ${prices.slice(0, 12).join(", ") || "none"} | Tiers: ${tiers.slice(0, 10).join(", ") || "none"}${limits.length ? ` | Limits: ${limits.slice(0, 8).join(", ")}` : ""}`;
  return { signature, excerpt };
}

export const polymarketOddsCollector: Collector = {
  descriptor: {
    id: "polymarket_odds",
    name: "Polymarket Macro, Policy & Tech Odds",
    pillar: "12_events_monitors",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated Polymarket Gamma REST API (strict macro/policy/tech filter)",
    description: "Real-money probabilities strictly filtered to tariffs, regulations, macro events, AI milestones, and industry shocks",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    // Over-fetch so sports betting doesn't crowd out macro/policy/tech markets
    const url = `https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=100&order=volume24hr&ascending=false`;
    const markets = await fetchJson<
      Array<{
        id: string;
        question: string;
        slug?: string;
        description?: string;
        outcomePrices?: string;
        outcomes?: string;
        volume24hr?: number;
        volumeNum?: number;
        endDate?: string;
      }>
    >(url, { userAgent: config.userAgent });

    const filtered = markets
      .filter((m) => {
        const text = `${m.question || ""} ${m.description || ""}`;
        if (PREDICTION_SPORTS_OR_TRIVIA_RE.test(text)) return false;
        return PREDICTION_COMMERCIAL_RE.test(text);
      })
      .slice(0, Math.min(maxItems, 15));

    return filtered.map((m) => {
      let probStr = "";
      try {
        const prices = JSON.parse(m.outcomePrices || "[]") as string[];
        const outcomes = JSON.parse(m.outcomes || '["Yes","No"]') as string[];
        if (prices.length && outcomes.length) {
          probStr = outcomes
            .slice(0, 2)
            .map((o, i) => `${o}: ${Math.round(Number(prices[i] || 0) * 100)}%`)
            .join(" / ");
        }
      } catch {}
      const vol = Math.round(m.volume24hr ?? m.volumeNum ?? 0);
      return {
        source: "polymarket_odds",
        externalId: m.id,
        pillar: "12_events_monitors" as const,
        defaultVectors: ["timing_trigger" as const],
        title: `[Polymarket ${probStr || "Active"} | $${vol.toLocaleString()} 24h] ${m.question}`,
        body: truncate(`Market odds: ${probStr}. 24h Volume: $${vol.toLocaleString()}. ${m.description || m.question}`, 2000),
        url: m.slug ? `https://polymarket.com/event/${m.slug}` : "https://polymarket.com",
        publishedAt: new Date().toISOString(),
        engagementScore: Math.log10(Math.max(100, vol)) * 8,
        metadata: { volume24hr: vol, probStr, endDate: m.endDate },
      };
    });
  },
};

export const kalshiMarketsCollector: Collector = {
  descriptor: {
    id: "kalshi_markets",
    name: "Kalshi Regulated US Macro & Policy Markets",
    pillar: "12_events_monitors",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated Kalshi Public Trade API v2 (strict econ/tech/policy filter)",
    description: "Regulated US prediction markets filtered strictly to CPI, Fed rates, regulation, energy & tech catalysts",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const url = `https://api.elections.kalshi.com/trade-api/v2/events?limit=80&status=open`;
    const data = await fetchJson<{
      events?: Array<{
        event_ticker: string;
        title?: string;
        sub_title?: string;
        category?: string;
        series_ticker?: string;
      }>;
    }>(url, { userAgent: config.userAgent });

    const relevant = (data.events ?? [])
      .filter((e) => {
        if (!e.title) return false;
        const cat = e.category || "";
        if (/\b(Sports|Entertainment|Politics|Elections|Culture|Pro Football|Pro Basketball|Pro Baseball)\b/i.test(cat)) {
          return false;
        }
        const text = `${e.title} ${e.sub_title || ""} ${cat}`;
        if (PREDICTION_SPORTS_OR_TRIVIA_RE.test(text)) return false;
        return PREDICTION_COMMERCIAL_RE.test(text);
      })
      .slice(0, Math.min(maxItems, 12));

    return relevant.map((e) => ({
      source: "kalshi_markets",
      externalId: e.event_ticker,
      pillar: "12_events_monitors" as const,
      defaultVectors: ["timing_trigger" as const],
      title: `[Kalshi | ${e.category || "Macro"}] ${e.title}${e.sub_title ? ` — ${e.sub_title}` : ""}`,
      body: `Regulated US prediction market event (${e.event_ticker}) in ${e.category || "Economics/Policy"}: "${e.title}" ${e.sub_title || ""}. Tracks market-priced expectations for upcoming economic/regulatory shifts.`,
      url: `https://kalshi.com/markets/${encodeURIComponent((e.series_ticker || e.event_ticker).toLowerCase())}`,
      engagementScore: 18,
      metadata: { ticker: e.event_ticker, category: e.category },
    }));
  },
};

export const websiteChangeMonitorCollector: Collector = {
  descriptor: {
    id: "website_change_monitor",
    name: "SaaS Structured Pricing & Tier Diff Monitor",
    pillar: "12_events_monitors",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — built-in structured price/tier differ in SQLite/D1 (ignores marketing copy churn)",
    description:
      "Extracts prices, plan tiers, and seat limits from watched pricing pages; emits trigger signals only when real pricing/tiers change",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo, reportIssue }) {
    await repo.ensureWatchTargets(
      config.watchPages.map((p) => ({ kind: "pricing_page", label: p.label, target: p.url })),
    );
    const targets = await repo.listWatchTargets("pricing_page");
    const items: RawItemInput[] = [];

    await mapWithConcurrency(targets, 3, async (t) => {
      // Defense in depth against SSRF: re-validate stored targets before every server-side fetch
      const safety = checkPublicHttpUrl(t.target);
      if (!safety.ok) {
        console.warn(`[website_change_monitor] Skipping unsafe watch target #${t.id}: ${safety.reason}`);
        return;
      }
      try {
        const html = await fetchText(t.target, { userAgent: config.userAgent, timeoutMs: 10_000, publicOnly: true });
        const { signature, excerpt } = extractStructuredPricingSignature(html);
        if (!signature) return;

        // Prefix hash with v2: so upgrading from legacy v1 full-text snapshots sets a clean baseline without false alarm
        const hash = `v2:${sha256(signature)}`;

        if (t.lastHash && t.lastHash.startsWith("v2:") && t.lastHash !== hash) {
          items.push({
            source: "website_change_monitor",
            externalId: `${t.id}:${hash.slice(3, 15)}`,
            pillar: "12_events_monitors",
            defaultVectors: ["timing_trigger", "pain_friction"],
            title: `[PRICING / TIER CHANGE DETECTED] ${t.label}`,
            body: `Detected a structured pricing/tier change on ${t.label} (${t.target}). Previous: "${truncate(t.lastSnapshot || "", 400)}" -> New: "${truncate(excerpt, 600)}"`,
            url: t.target,
            publishedAt: new Date().toISOString(),
            engagementScore: 52,
            metadata: { watchTargetId: t.id, previousHash: t.lastHash, newHash: hash, company: t.label.replace(/\s+pricing$/i, "") },
          });
        }
        await repo.updateWatchSnapshot(t.id, hash, excerpt);
      } catch (error) {
        reportIssue(error);
      }
    });

    return items;
  },
};

export const pillar12Collectors: Collector[] = [
  polymarketOddsCollector,
  kalshiMarketsCollector,
  websiteChangeMonitorCollector,
];
