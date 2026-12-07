import type { RawItemInput } from "../types.js";
import { fetchJson } from "../utils/http.js";
import { truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const secEdgarFormDCollector: Collector = {
  descriptor: {
    id: "sec_edgar_form_d",
    name: "SEC EDGAR Form D (Stealth Private Raises)",
    pillar: "8_corporate_capital",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official SEC EDGAR EFTS JSON API (compliant User-Agent only)",
    description: "Catches newly funded startups filing Regulation D private placements months before press coverage",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const startdt = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);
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
    }>(url, { userAgent: config.userAgent });

    const hits = (data.hits?.hits ?? []).slice(0, maxItems);
    return hits.map((h) => {
      const s = h._source ?? {};
      const name = s.display_names?.[0] || "Private Issuer";
      const loc = s.biz_locations?.[0] || s.inc_states?.[0] || "US";
      const cik = s.ciks?.[0]?.replace(/^0+/, "") || "";
      const adshNoDash = (s.adsh || "").replace(/-/g, "");
      const url =
        cik && adshNoDash
          ? `https://www.sec.gov/Archives/edgar/data/${cik}/${adshNoDash}/`
          : "https://www.sec.gov/edgar/search/#/category=custom&forms=D";

      return {
        source: "sec_edgar_form_d",
        externalId: h._id,
        pillar: "8_corporate_capital" as const,
        defaultVectors: ["timing_trigger" as const, "willingness_to_pay" as const],
        title: `[SEC Form D Raise] ${name} (${loc})`,
        body: `Private capital raise filed via SEC Form D by ${name} in ${loc} on ${s.file_date || "recent"}. SIC codes: ${(s.sics ?? []).join(", ") || "Private"}. Early indicator of capital flowing into this niche.`,
        url,
        publishedAt: s.file_date ? `${s.file_date}T00:00:00Z` : undefined,
        engagementScore: 20,
        metadata: { form: s.form, location: loc, ciks: s.ciks, sics: s.sics },
      };
    });
  },
};

export const ycDirectoryCollector: Collector = {
  descriptor: {
    id: "yc_directory",
    name: "Y Combinator Recent Batches (yc-oss JSON)",
    pillar: "8_corporate_capital",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — daily-updated open JSON mirror of YC startup directory",
    description: "Tracks the newest YC startup batches to identify venture theses and detect overcrowded spaces to avoid",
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
      defaultVectors: ["market_saturation" as const, "timing_trigger" as const],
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
