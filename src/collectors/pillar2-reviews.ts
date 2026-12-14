import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, mapWithConcurrency, parseXmlFeed } from "../utils/http.js";
import { stripHtml, truncate } from "../utils/text.js";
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
  async collect({ config, maxItems }) {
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
            defaultVectors: ["pain_friction", "willingness_to_pay"],
            title: `[WP Plugin ${stars}★ | ${installs.toLocaleString()} installs] ${stripHtml(p.name)}`,
            body: `${stripHtml(p.short_description || "")}. Active installs: ${installs.toLocaleString()}, Rating: ${stars}/5 (${p.num_ratings ?? 0} reviews), Support threads resolved: ${resolved}/${threads} (${Math.round(unresolvedRatio * 100)}% unresolved), Last updated: ${p.last_updated || "unknown"}. Category: ${search}.`,
            url: `https://wordpress.org/plugins/${p.slug}/`,
            publishedAt: new Date().toISOString(),
            engagementScore: Math.log10(Math.max(10, installs)) * 12 + (100 - rating) * 0.9 + unresolvedRatio * 22,
            industryHint: search === "woocommerce" || search === "shipping" ? "E-Commerce & Retail" : "SMB & B2B Operations",
            metadata: { installs, rating, stars, threads, resolved, lastUpdated: p.last_updated, query: search, appName: stripHtml(p.name) },
          });
        }
      } catch {
        // Resilient per query
      }
    });

    return items.sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0)).slice(0, maxItems);
  },
};

export const wordpressSupportPainCollector: Collector = {
  descriptor: {
    id: "wordpress_support_pain",
    name: "WordPress.org SMB Plugin 1–2★ Reviews & Support RSS",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public WordPress.org plugin review & support RSS feeds",
    description:
      "Mines verbatim merchant complaints on high-install SMB plugins (WooCommerce, invoicing, bookings, forms, CRM, Stripe)",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const plugins = [
      { slug: "woocommerce", name: "WooCommerce", industry: "E-Commerce & Retail" },
      { slug: "woocommerce-pdf-invoices-packing-slips", name: "WP PDF Invoices", industry: "Fintech, Tax & Accounting" },
      { slug: "bookly-responsive-appointment-booking-tool", name: "Bookly Booking", industry: "Food, Hospitality & Local SMB" },
      { slug: "wpforms-lite", name: "WPForms", industry: "SMB & B2B Operations" },
      { slug: "woocommerce-gateway-stripe", name: "WooCommerce Stripe", industry: "E-Commerce & Retail" },
      { slug: "fluent-crm", name: "FluentCRM", industry: "SMB & B2B Operations" },
    ];
    const perPlugin = Math.max(3, Math.ceil(maxItems / plugins.length));
    const items: RawItemInput[] = [];

    await mapWithConcurrency(plugins, 2, async (p) => {
      try {
        const xml = await fetchText(`https://wordpress.org/support/plugin/${p.slug}/reviews/feed/?filter=1`, {
          userAgent: config.userAgent,
          timeoutMs: 10_000,
        });
        const entries = parseXmlFeed(xml);
        for (const e of entries.slice(0, perPlugin)) {
          const cleanBody = stripHtml(e.summary || e.title);
          if (cleanBody.length < 55) continue;
          items.push({
            source: "wordpress_support_pain",
            externalId: `${p.slug}:${e.id.slice(0, 120)}`,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction", "willingness_to_pay"],
            title: `[WP 1★ Review | ${p.name}] ${truncate(stripHtml(e.title), 95)}`,
            body: truncate(cleanBody, 2200),
            url: e.link || `https://wordpress.org/support/plugin/${p.slug}/reviews/?filter=1`,
            author: e.author,
            publishedAt: e.publishedAt,
            engagementScore: 28,
            industryHint: p.industry,
            metadata: { appName: p.name, slug: p.slug, rating: 1 },
          });
        }
      } catch {
        // Resilient per plugin feed
      }
    });

    return items.slice(0, maxItems);
  },
};

export const appleAppStoreReviewsCollector: Collector = {
  descriptor: {
    id: "apple_appstore_reviews",
    name: "Apple App Store 1–3★ B2B/SMB Review Miner",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official public iTunes RSS Customer Reviews JSON feed",
    description:
      "Pulls verbatim 1–3 star complaints on paid SMB/B2B incumbents (QuickBooks, Shopify, Square, Jobber, Housecall Pro, Notion, Jira, HubSpot)",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const apps = config.appStoreIds;
    const perApp = Math.max(3, Math.ceil(maxItems / Math.max(1, apps.length)));
    const items: RawItemInput[] = [];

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

        const entries = Array.isArray(data.feed?.entry) ? data.feed!.entry! : [];
        let kept = 0;
        for (const e of entries) {
          if (kept >= perApp) break;
          const rating = Number(e["im:rating"]?.label ?? 5);
          const body = (e.content?.label || "").trim();
          const title = (e.title?.label || "").trim();
          if (!Number.isFinite(rating) || rating > 3) continue;
          if (body.length < 65) continue;

          kept++;
          const reviewId = e.id?.label || `${app.id}:${kept}:${title.slice(0, 24)}`;
          items.push({
            source: "apple_appstore_reviews",
            externalId: `ios-rev:${app.id}:${reviewId.slice(-60)}`,
            pillar: "2_review_mining",
            defaultVectors: ["pain_friction", "willingness_to_pay"],
            title: `[App Store ${rating}★ | ${app.name}] ${truncate(title || body, 90)}`,
            body: truncate(`App: ${app.name} (${rating}/5 stars). Review: ${body}`, 2200),
            url: `https://apps.apple.com/us/app/id${app.id}`,
            author: e.author?.name?.label,
            publishedAt: e.updated?.label,
            engagementScore: (4 - rating) * 10 + Math.min(15, Math.floor(body.length / 40)),
            industryHint: app.category,
            metadata: { appId: app.id, appName: app.name, rating, category: app.category },
          });
        }
      } catch {
        // Resilient per app
      }
    });

    return items.sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0)).slice(0, maxItems);
  },
};

export const atlassianMarketplaceReviewsCollector: Collector = {
  descriptor: {
    id: "atlassian_marketplace_reviews",
    name: "Atlassian Marketplace Low-Star Enterprise Reviews",
    pillar: "2_review_mining",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official Atlassian Marketplace public REST JSON API",
    description:
      "Mines 1–3 star reviews on popular paid Jira & Confluence apps where teams already allocate software budgets",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const items: RawItemInput[] = [];
    try {
      const catalog = await fetchJson<{
        _embedded?: { addons?: Array<{ key?: string; name?: string; _links?: { alternate?: { href?: string } } }> };
      }>("https://marketplace.atlassian.com/rest/2/addons?hosting=cloud&filter=popular&limit=8", {
        userAgent: config.userAgent,
        headers: { Accept: "application/json" },
        timeoutMs: 10_000,
      });

      const products = (catalog._embedded?.addons ?? []).filter((p) => p.key).slice(0, 6);
      await mapWithConcurrency(products, 2, async (prod) => {
        const key = prod.key!;
        const pname = prod.name || key;
        try {
          const revData = await fetchJson<{
            _embedded?: {
              reviews?: Array<{
                id?: string;
                stars?: number;
                review?: string;
                date?: string;
                helpfulVotes?: number;
                _links?: { alternate?: { href?: string } };
                _embedded?: { author?: { name?: string } };
              }>;
            };
          }>(`https://marketplace.atlassian.com/rest/2/addons/${encodeURIComponent(key)}/reviews?limit=15`, {
            userAgent: config.userAgent,
            headers: { Accept: "application/json" },
            timeoutMs: 10_000,
          });

          for (const r of revData._embedded?.reviews ?? []) {
            const stars = Number(r.stars ?? 4);
            const text = stripHtml(r.review || "");
            if (stars > 3 || text.length < 45) continue;
            const altHref = r._links?.alternate?.href || prod._links?.alternate?.href;
            items.push({
              source: "atlassian_marketplace_reviews",
              externalId: `atl:${key}:${r.id || text.slice(0, 40)}`,
              pillar: "2_review_mining",
              defaultVectors: ["pain_friction", "willingness_to_pay"],
              title: `[Atlassian ${stars}★ | ${truncate(pname, 45)}] ${truncate(text, 85)}`,
              body: truncate(`Atlassian Marketplace app "${pname}" (${stars}★): ${text}`, 2200),
              url: altHref ? `https://marketplace.atlassian.com${altHref}` : `https://marketplace.atlassian.com/search?query=${encodeURIComponent(pname)}`,
              author: r._embedded?.author?.name,
              publishedAt: r.date,
              engagementScore: (5 - stars) * 9 + (r.helpfulVotes ?? 0) * 3,
              industryHint: "AI, DevTools & Cloud Infra",
              metadata: { appName: pname, addonKey: key, stars },
            });
          }
        } catch {
          // Ignore single addon review fetch error
        }
      });
    } catch {
      // Fail softly
    }

    return items.slice(0, maxItems);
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
      "Unauthenticated 1–2 star reviews on high-user productivity & workflow extensions (mirrors Chrome Web Store gaps)",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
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
            defaultVectors: ["pain_friction", "willingness_to_pay"],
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
      } catch {
        // Resilient per addon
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
  atlassianMarketplaceReviewsCollector,
  firefoxAmoReviewsCollector,
  steamFeaturedCollector,
];
