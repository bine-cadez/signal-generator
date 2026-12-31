import { minUnhappyReviewers } from "../pipeline/evidence.js";
import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, mapWithConcurrency, parseXmlFeed } from "../utils/http.js";
import { stripHtml, truncate } from "../utils/text.js";
import { stalestFirst } from "./rotate.js";
import type { Collector } from "./types.js";

export const wordpressPluginsCollector: Collector = {
  descriptor: {
    id: "wordpress_plugins",
    name: "WordPress.org Plugin Gap Scanner",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official WordPress.org Plugins API v1.2",
    description: "Finds high-install SMB plugins (10k–5M+ installs) with poor ratings or unresolved support backlogs — prime replacement wedges",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems, reportIssue }) {
    const queries = ["invoice", "booking", "crm", "woocommerce", "shipping", "appointment"];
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

          // Flag high-install plugins with genuine dissatisfaction or unresolved support backlog
          if (installs < 10_000) continue;
          const hasPainSignal = rating < 88 || (threads >= 10 && unresolvedRatio > 0.45);
          if (!hasPainSignal) continue;

          seen.add(p.slug);
          const stars = (rating / 20).toFixed(1);
          items.push({
            source: "wordpress_plugins",
            externalId: p.slug,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction"],
            title: `[WP Plugin ${stars}★ | ${installs.toLocaleString()} installs] ${stripHtml(p.name)}`,
            body: `${stripHtml(p.short_description || "")}. Active installs: ${installs.toLocaleString()}, Rating: ${stars}/5 (${p.num_ratings ?? 0} reviews), Support threads resolved: ${resolved}/${threads} (${Math.round(unresolvedRatio * 100)}% unresolved), Last updated: ${p.last_updated || "unknown"}. Category: ${search}.`,
            url: `https://wordpress.org/plugins/${p.slug}/`,
            publishedAt: new Date().toISOString(),
            engagementScore: Math.log10(Math.max(10, installs)) * 12 + (100 - rating) * 0.9 + unresolvedRatio * 22,
            industryHint: search === "woocommerce" || search === "shipping" ? "E-Commerce & Retail" : "SMB & B2B Operations",
            metadata: { installs, rating, stars, threads, resolved, lastUpdated: p.last_updated, query: search, appName: stripHtml(p.name) },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    });

    return items.sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0)).slice(0, maxItems);
  },
};

/** Business plugins. Those marked free earn from payments or from separately sold extensions. */
const WORDPRESS_PLUGINS: Array<{ slug: string; name: string; industry: string; free?: true }> = [
  { slug: "wpforms-lite", name: "WPForms", industry: "SMB & B2B Operations" },
  { slug: "the-events-calendar", name: "The Events Calendar", industry: "Food, Hospitality & Local SMB" },
  { slug: "woocommerce", name: "WooCommerce", industry: "E-Commerce & Retail", free: true },
  { slug: "ameliabooking", name: "Amelia Booking", industry: "Food, Hospitality & Local SMB" },
  { slug: "event-tickets", name: "Event Tickets", industry: "Food, Hospitality & Local SMB" },
  { slug: "woocommerce-gateway-stripe", name: "WooCommerce Stripe", industry: "E-Commerce & Retail", free: true },
  { slug: "bookly-responsive-appointment-booking-tool", name: "Bookly", industry: "Food, Hospitality & Local SMB" },
  { slug: "mailpoet", name: "MailPoet", industry: "SMB & B2B Operations" },
  { slug: "woocommerce-payments", name: "WooPayments", industry: "E-Commerce & Retail", free: true },
  { slug: "booking", name: "Booking Calendar", industry: "Food, Hospitality & Local SMB" },
  { slug: "fluent-crm", name: "FluentCRM", industry: "SMB & B2B Operations" },
  { slug: "woocommerce-pdf-invoices-packing-slips", name: "WP PDF Invoices", industry: "Fintech, Tax & Accounting" },
];

export const wordpressSupportPainCollector: Collector = {
  descriptor: {
    id: "wordpress_support_pain",
    name: "WordPress.org: 1★ reviews of business plugins",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0, public WordPress.org review feeds",
    description: "Newest 1★ reviews of business plugins, 6 plugins per run (booking, events, forms, invoicing, payments, CRM)",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems, reportIssue, saveProducts }) {
    // WordPress.org answers 429 after about a dozen quick requests
    const plugins = (await stalestFirst(repo, WORDPRESS_PLUGINS.map((p) => ({ ...p, anchor: `wporg:${p.slug}` })))).slice(0, 6);
    const items: RawItemInput[] = [];

    await mapWithConcurrency(plugins, 2, async (p) => {
      try {
        const xml = await fetchText(`https://wordpress.org/support/plugin/${p.slug}/reviews/feed/?filter=1`, {
          userAgent: config.userAgent,
          timeoutMs: 10_000,
        });
        const facts = await fetchJson<{ rating?: number; ratings?: Record<string, number>; num_ratings?: number; active_installs?: number }>(
          `https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]=${p.slug}&request[fields][sections]=0`,
          { userAgent: config.userAgent },
        );
        await saveProducts([
          {
            anchor: p.anchor,
            marketplace: "wordpress.org",
            name: p.name,
            url: `https://wordpress.org/plugins/${p.slug}/`,
            priceFrom: null,
            currency: null,
            period: null,
            pricing: p.free ? "free" : "freemium",
            rating: facts.rating ? facts.rating / 20 : null,
            reviewCount: facts.num_ratings ?? 0,
            unhappyCount: [1, 2, 3].reduce((n, stars) => n + (facts.ratings?.[stars] ?? 0), 0),
            installs: facts.active_installs ?? null,
            observedOn: new Date().toISOString().slice(0, 10),
          },
        ]);
        for (const e of parseXmlFeed(xml).slice(0, maxItems)) {
          // The feed puts "Replies: 2 Rating: 1 star" in front of the review
          const text = stripHtml(e.summary || e.title).replace(/^Replies: \d+\s*(?:Rating: \d stars?)?\s*/i, "");
          if (text.length < 55) continue;
          items.push({
            source: "wordpress_support_pain",
            externalId: `${p.slug}:${e.id.slice(0, 120)}`,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction"],
            title: `[WordPress 1★ | ${p.name}] ${truncate(stripHtml(e.title).replace(/^\[[^\]]*\]\s*/, ""), 95)}`,
            body: truncate(text, 2400),
            url: e.link || `https://wordpress.org/support/plugin/${p.slug}/reviews/?filter=1`,
            author: e.author,
            publishedAt: e.publishedAt,
            engagementScore: 28,
            industryHint: p.industry,
            metadata: { anchor: p.anchor, speaker: "customer", appName: p.name, rating: 1 },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    });

    return items;
  },
};

const APP_STORE_APPS_PER_RUN = 12;

export const appleAppStoreReviewsCollector: Collector = {
  descriptor: {
    id: "apple_appstore_reviews",
    name: "App Store: 1–3★ reviews of paid business tools",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0, public App Store review feed",
    description: "Newest 1–3★ reviews of field service, booking, accounting, rental and e-commerce tools, up to 25 per app, 12 apps per run",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems, reportIssue, saveProducts }) {
    const candidates = config.appStoreIds.map((a) => ({ ...a, anchor: `appstore:${a.id}` }));
    const apps = (await stalestFirst(repo, candidates)).slice(0, APP_STORE_APPS_PER_RUN);
    const items: RawItemInput[] = [];

    try {
      const facts = await fetchJson<{ results?: Array<{ trackId: number; averageUserRating?: number; userRatingCount?: number }> }>(
        `https://itunes.apple.com/lookup?country=us&id=${apps.map((a) => a.id).join(",")}`,
        { userAgent: config.userAgent },
      );
      const found = new Set((facts.results ?? []).map((r) => String(r.trackId)));
      const unknown = apps.filter((a) => !found.has(a.id));
      if (unknown.length > 0) reportIssue(new Error(`Not in the US App Store: ${unknown.map((a) => `${a.name} (${a.id})`).join(", ")}`));
      await saveProducts(
        (facts.results ?? []).map((r) => ({
          anchor: `appstore:${r.trackId}`,
          marketplace: "App Store",
          name: apps.find((a) => a.id === String(r.trackId))?.name ?? String(r.trackId),
          url: `https://apps.apple.com/us/app/id${r.trackId}`,
          priceFrom: null,
          currency: null,
          period: null,
          // The apps are free to download; the account behind them is what costs money
          pricing: "unlisted" as const,
          rating: r.averageUserRating ?? null,
          reviewCount: r.userRatingCount ?? 0,
          unhappyCount: minUnhappyReviewers(r.averageUserRating ?? null, r.userRatingCount ?? 0),
          installs: null,
          observedOn: new Date().toISOString().slice(0, 10),
        })),
      );
    } catch (error) {
      reportIssue(error);
    }

    await mapWithConcurrency(apps, 3, async (app) => {
      try {
        const url = `https://itunes.apple.com/us/rss/customerreviews/id=${encodeURIComponent(app.id)}/sortBy=mostRecent/json`;
        const data = await fetchJson<{
          feed?: {
            entry?: Array<{
              id?: { label?: string };
              title?: { label?: string };
              content?: { label?: string };
              "im:rating"?: { label?: string };
              author?: { name?: { label?: string } };
              updated?: { label?: string };
            }>;
          };
        }>(url, { userAgent: config.userAgent, timeoutMs: 10_000 });

        const unhappy = (Array.isArray(data.feed?.entry) ? data.feed.entry : [])
          .map((e) => ({ ...e, rating: Number(e["im:rating"]?.label ?? 5), text: (e.content?.label ?? "").trim() }))
          .filter((e) => e.rating <= 3 && e.text.length >= 65);
        for (const e of unhappy.slice(0, maxItems)) {
          items.push({
            source: "apple_appstore_reviews",
            externalId: `ios-rev:${app.id}:${(e.id?.label ?? e.text).slice(-60)}`,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction"],
            title: `[App Store ${e.rating}★ | ${app.name}] ${truncate((e.title?.label ?? "").trim(), 90)}`,
            body: truncate(e.text, 2400),
            url: `https://apps.apple.com/us/app/id${app.id}?see-all=reviews`,
            author: e.author?.name?.label,
            publishedAt: e.updated?.label,
            engagementScore: (4 - e.rating) * 10 + Math.min(15, Math.floor(e.text.length / 40)),
            industryHint: app.category,
            metadata: { anchor: app.anchor, speaker: "customer", appName: app.name, rating: e.rating },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    });

    return items;
  },
};

export const firefoxAmoReviewsCollector: Collector = {
  descriptor: {
    id: "firefox_amo_reviews",
    name: "Firefox Add-ons (AMO) 1–2★ Extension Reviews",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official Mozilla Add-ons v5 public REST API",
    description:
      "Off by default: consumer extensions. Unauthenticated 1–2 star reviews on high-user productivity & workflow extensions (mirrors Chrome Web Store gaps)",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems, reportIssue }) {
    const addons = [
      { slug: "lastpass-password-manager", name: "LastPass" },
      { slug: "grammarly-1", name: "Grammarly" },
      { slug: "1password-x-password-manager", name: "1Password" },
      { slug: "bitwarden-password-manager", name: "Bitwarden" },
      { slug: "languagetool", name: "LanguageTool" },
      { slug: "notion-web-clipper", name: "Notion Web Clipper" },
      { slug: "zotero-connector", name: "Zotero" },
      { slug: "todoist-for-firefox", name: "Todoist" },
    ];
    const perAddon = Math.max(2, Math.ceil(maxItems / addons.length));
    const items: RawItemInput[] = [];

    await mapWithConcurrency(addons, 3, async (addon) => {
      try {
        const url = `https://addons.mozilla.org/api/v5/ratings/rating/?addon=${encodeURIComponent(addon.slug)}&score=1,2&filter=with_body&page_size=${perAddon * 2}`;
        const data = await fetchJson<{
          results?: Array<{
            id: number;
            score: number;
            body?: string;
            created?: string;
            user?: { name?: string };
          }>;
        }>(url, { userAgent: config.userAgent, timeoutMs: 10_000 });

        let kept = 0;
        for (const r of data.results ?? []) {
          if (kept >= perAddon) break;
          const body = stripHtml(r.body || "");
          if (body.length < 65) continue;
          if (!/\b(the|and|for|with|not|this|that|broken|work|update|does|can't|stopped|pay|extension|sync|login)\b/i.test(body)) {
            continue;
          }
          kept++;
          items.push({
            source: "firefox_amo_reviews",
            externalId: `amo:${r.id}`,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction"],
            title: `[Extension ${r.score}★ | ${addon.name}] ${truncate(body, 85)}`,
            body: truncate(`Browser extension "${addon.name}" (${r.score}/5 stars): ${body}`, 2000),
            url: `https://addons.mozilla.org/en-US/firefox/addon/${addon.slug}/reviews/`,
            author: r.user?.name,
            publishedAt: r.created,
            engagementScore: (4 - r.score) * 8 + Math.min(12, Math.floor(body.length / 50)),
            industryHint: "SMB & B2B Operations",
            metadata: { appName: addon.name, slug: addon.slug, score: r.score },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    });

    return items.slice(0, maxItems);
  },
};

export const steamFeaturedCollector: Collector = {
  descriptor: {
    id: "steam_featured",
    name: "Steam Top Sellers & Rising Titles (Opt-in)",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — Steam Store Featured Categories JSON API (opt-in for gaming/modding focus)",
    description: "Tracks Steam top sellers and new releases — disabled by default unless hunting gaming/modding ideas",
    enabledByDefault: false,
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
        body: `Trending on Steam (${g.bucket}) priced at ${price}. Consumer spending in gaming/utility category.`,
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
  appleAppStoreReviewsCollector,
  wordpressPluginsCollector,
  wordpressSupportPainCollector,
  firefoxAmoReviewsCollector,
  steamFeaturedCollector,
];
