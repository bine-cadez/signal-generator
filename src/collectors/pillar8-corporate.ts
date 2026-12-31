import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, parseXmlFeed } from "../utils/http.js";
import { stripHtml, truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const secEdgarFormDCollector: Collector = {
  descriptor: {
    id: "sec_edgar_form_d",
    name: "SEC EDGAR Form D (Stealth Private Raises)",
    pillar: "8_corporate_capital",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official SEC EDGAR EFTS JSON + Atom fallback (compliant User-Agent)",
    description: "Catches newly funded startups filing Regulation D private placements months before press coverage",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    // SEC requires a descriptive User-Agent with contact email (no generic defaults)
    const secUa = /@/.test(config.userAgent) ? config.userAgent : "SignalRadar/2.0 (contact@signalradar.local)";
    const startdt = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);

    try {
      const url = `https://efts.sec.gov/LATEST/search-index?forms=D&dateRange=custom&startdt=${startdt}`;
      const data = await fetchJson<{
        hits?: {
          hits?: Array<{
            _id: string;
            _source?: {
              display_names?: string[];
              form?: string;
              file_date?: string;
              adsh?: string;
              ciks?: string[];
              biz_locations?: string[];
              inc_states?: string[];
              sics?: string[];
            };
          }>;
        };
      }>(url, {
        userAgent: secUa,
        headers: {
          Accept: "application/json",
          "Accept-Encoding": "gzip, deflate",
        },
        timeoutMs: 12_000,
      });

      const hits = (data.hits?.hits ?? []).slice(0, maxItems);
      if (hits.length > 0) {
        return hits.map((h) => {
          const s = h._source ?? {};
          const name = s.display_names?.[0] || "Private Issuer";
          const loc = s.biz_locations?.[0] || s.inc_states?.[0] || "US";
          const cik = s.ciks?.[0]?.replace(/^0+/, "") || "";
          const adshNoDash = (s.adsh || "").replace(/-/g, "");
          const filingUrl =
            cik && adshNoDash
              ? `https://www.sec.gov/Archives/edgar/data/${cik}/${adshNoDash}/`
              : "https://www.sec.gov/edgar/search/#/category=custom&forms=D";

          return {
            source: "sec_edgar_form_d",
            externalId: h._id,
            pillar: "8_corporate_capital" as const,
            defaultVectors: ["timing_trigger" as const, "willingness_to_pay" as const],
            title: `[SEC Form D Raise] ${name} (${loc})`,
            body: `Private capital raise filed via SEC Form D by ${name} in ${loc} on ${s.file_date || "recent"}. SIC codes: ${(s.sics ?? []).join(", ") || "Private"}.`,
            url: filingUrl,
            publishedAt: s.file_date ? `${s.file_date}T00:00:00Z` : undefined,
            engagementScore: 20,
            metadata: { form: s.form, location: loc, ciks: s.ciks, sics: s.sics },
          };
        });
      }
    } catch {
      // Fall back to SEC's official Atom current-filings feed (works cleanly when EFTS blocks datacenter IPs)
    }

    const atomUrl = `https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=D&company=&dateb=&owner=include&start=0&count=${Math.min(maxItems, 30)}&output=atom`;
    const xml = await fetchText(atomUrl, {
      userAgent: secUa,
      headers: { Accept: "application/atom+xml, application/xml, text/xml" },
      timeoutMs: 12_000,
    });
    const entries = parseXmlFeed(xml);

    return entries.slice(0, maxItems).map((e) => ({
      source: "sec_edgar_form_d",
      externalId: e.id.slice(0, 120),
      pillar: "8_corporate_capital" as const,
      defaultVectors: ["timing_trigger" as const, "willingness_to_pay" as const],
      title: `[SEC Form D Raise] ${truncate(e.title.replace(/^D\s*-\s*/i, ""), 100)}`,
      body: truncate(stripHtml(e.summary || e.title), 1600),
      url: e.link || "https://www.sec.gov/edgar/search/#/category=custom&forms=D",
      publishedAt: e.publishedAt,
      engagementScore: 20,
      metadata: { form: "D", feed: "edgar_atom" },
    }));
  },
};

export const ycDirectoryCollector: Collector = {
  descriptor: {
    id: "yc_directory",
    name: "Y Combinator Recent Batches (yc-oss JSON)",
    pillar: "8_corporate_capital",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — daily-updated open JSON mirror of YC startup directory",
    description: "Tracks the newest YC startup batches to detect overcrowded clone spaces to avoid",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const meta = await fetchJson<{
      batches?: Record<string, { api?: string; count?: number }>;
    }>("https://yc-oss.github.io/api/meta.json", { userAgent: config.userAgent });

    const batchEntries = Object.entries(meta.batches ?? {});
    const latestBatchApi =
      batchEntries.find(([k]) => /2026|2025/.test(k))?.[1]?.api ||
      batchEntries[0]?.[1]?.api ||
      "https://yc-oss.github.io/api/companies/top.json";

    const companies = await fetchJson<
      Array<{
        id?: number;
        name: string;
        slug?: string;
        one_liner?: string;
        long_description?: string;
        batch?: string;
        industry?: string;
        subindustry?: string;
        tags?: string[];
        url?: string;
      }>
    >(latestBatchApi, { userAgent: config.userAgent });

    return companies.slice(0, maxItems).map((c) => ({
      source: "yc_directory",
      externalId: String(c.id || c.slug || c.name),
      pillar: "8_corporate_capital" as const,
      defaultVectors: ["market_saturation" as const],
      title: `[YC ${c.batch || "Startup"}] ${c.name}: ${c.one_liner || c.industry || ""}`,
      body: truncate(
        `${c.one_liner || ""}. ${c.long_description || ""} Industry: ${c.industry || ""} / ${c.subindustry || ""}. Tags: ${(c.tags ?? []).join(", ")}.`,
        2200,
      ),
      url: c.url || `https://www.ycombinator.com/companies/${c.slug || ""}`,
      engagementScore: 18,
      industryHint: c.industry || undefined,
      metadata: { batch: c.batch, industry: c.industry, tags: c.tags },
    }));
  },
};

export const pillar8Collectors: Collector[] = [secEdgarFormDCollector, ycDirectoryCollector];
