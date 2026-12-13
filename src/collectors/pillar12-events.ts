import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, mapWithConcurrency } from "../utils/http.js";
import { checkPublicHttpUrl } from "../utils/net.js";
import { sha256, stripHtml, truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const polymarketOddsCollector: Collector = {
  descriptor: {
    id: "polymarket_odds",
    name: "Polymarket Live Real-Money Odds",
    pillar: "12_events_monitors",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated Polymarket Gamma REST API",
    description: "Real-money market probabilities on tariffs, regulations, macro events, AI milestones, and industry shocks",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const url = `https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=${Math.min(maxItems, 25)}&order=volume24hr&ascending=false`;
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

    // Prioritize policy/econ/tech/business markets over pure sports scores when possible
    const filtered = markets.filter((m) => !/\b(vs\.|NBA|NFL|NHL|MLB|Premier League|UFC|Champions League)\b/i.test(m.question));
    const list = (filtered.length >= 5 ? filtered : markets).slice(0, Math.min(maxItems, 18));

    return list.map((m) => {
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
    name: "Kalshi Regulated US Prediction Markets",
    pillar: "12_events_monitors",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated Kalshi Public Trade API v2",
    description: "Regulated US prediction markets tracking CPI, Fed rates, recession odds, climate, energy, and policy catalysts",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const url = `https://api.elections.kalshi.com/trade-api/v2/events?limit=${Math.min(maxItems, 30)}&status=open`;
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
      .filter((e) => e.title && !/\b(Sports|Pro Football|Pro Basketball|Pro Baseball)\b/i.test(e.category || ""))
      .slice(0, Math.min(maxItems, 15));

    return relevant.map((e) => ({
      source: "kalshi_markets",
      externalId: e.event_ticker,
      pillar: "12_events_monitors" as const,
      defaultVectors: ["timing_trigger" as const],
      title: `[Kalshi | ${e.category || "Macro"}] ${e.title}${e.sub_title ? ` — ${e.sub_title}` : ""}`,
      body: `Regulated US prediction market event (${e.event_ticker}) in ${e.category || "Economics/Policy"}: "${e.title}" ${e.sub_title || ""}. Tracks market-priced expectations for upcoming shifts.`,
      url: `https://kalshi.com/markets/${encodeURIComponent((e.series_ticker || e.event_ticker).toLowerCase())}`,
      engagementScore: 18,
      metadata: { ticker: e.event_ticker, category: e.category },
    }));
  },
};

export const websiteChangeMonitorCollector: Collector = {
  descriptor: {
    id: "website_change_monitor",
    name: "SaaS Pricing & Changelog Diff Monitor (Built-in)",
    pillar: "12_events_monitors",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — built-in lightweight pricing/changelog snapshot differ in SQLite",
    description: "Snapshots watched competitor pricing & changelog pages; emits high-urgency trigger signals the moment pricing or tiers change",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo }) {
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
        const clean = stripHtml(html).slice(0, 6000);
        // Extract dollar / pricing / tier sentences for stable diffing (ignores dynamic CSRF tokens/timestamps)
        const pricingLines = clean
          .split(/(?<=[.!?])\s+/)
          .filter((s) => /(\$\d|€\d|\/mo|\/month|\/year|pricing|enterprise|free tier|deprecated|discontinu|plan)/i.test(s))
          .slice(0, 25)
          .join(" ");
        const normalized = (pricingLines || clean.slice(0, 2000)).replace(/\s+/g, " ").trim();
        const hash = sha256(normalized);

        if (t.lastHash && t.lastHash !== hash) {
          items.push({
            source: "website_change_monitor",
            externalId: `${t.id}:${hash.slice(0, 12)}`,
            pillar: "12_events_monitors",
            defaultVectors: ["timing_trigger", "pain_friction"],
            title: `[PRICING / PAGE CHANGE DETECTED] ${t.label}`,
            body: `Detected a pricing/tier content change on ${t.label} (${t.target}). Previous excerpt: "${truncate(t.lastSnapshot || "", 400)}" -> New excerpt: "${truncate(normalized, 800)}"`,
            url: t.target,
            publishedAt: new Date().toISOString(),
            engagementScore: 50,
            metadata: { watchTargetId: t.id, previousHash: t.lastHash, newHash: hash },
          });
        }
        await repo.updateWatchSnapshot(t.id, hash, normalized);
      } catch {
        // Ignore single page fetch failure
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
