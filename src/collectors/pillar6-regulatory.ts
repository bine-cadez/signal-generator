import type { RawItemInput } from "../types.js";
import { fetchJson } from "../utils/http.js";
import { truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const federalRegisterCollector: Collector = {
  descriptor: {
    id: "federal_register",
    name: "US Federal Register (Rules & Proposed Rules)",
    pillar: "6_regulatory_legal",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official unauthenticated Federal Register JSON API",
    description: "Daily US agency rules & proposed mandates (EPA, SEC, HHS/CMS, FAA, FTC, FinCEN) creating forced compliance markets",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const url = `https://www.federalregister.gov/api/v1/documents.json?per_page=${Math.min(maxItems, 25)}&order=newest&conditions[type][]=RULE&conditions[type][]=PRORULE`;
    const data = await fetchJson<{
      results?: Array<{
        document_number: string;
        type: string;
        title: string;
        abstract?: string;
        html_url: string;
        publication_date?: string;
        agencies?: Array<{ name?: string }>;
        action?: string;
        dates?: string;
      }>;
    }>(url, { userAgent: config.userAgent });

    return (data.results ?? []).map((doc) => {
      const agency = doc.agencies?.map((a) => a.name).filter(Boolean).join(", ") || "US Federal Agency";
      return {
        source: "federal_register",
        externalId: doc.document_number,
        pillar: "6_regulatory_legal" as const,
        defaultVectors: ["timing_trigger" as const, "willingness_to_pay" as const],
        title: `[${doc.type} | ${truncate(agency, 40)}] ${doc.title}`,
        body: truncate(
          `${doc.abstract || doc.title}. Action: ${doc.action || "Rulemaking"}. Effective/Dates: ${doc.dates || "See notice"}. Agency: ${agency}.`,
          2500,
        ),
        url: doc.html_url,
        publishedAt: doc.publication_date ? `${doc.publication_date}T00:00:00Z` : undefined,
        engagementScore: doc.type === "Rule" ? 30 : 22,
        industryHint: "Legal, GovCon & Compliance",
        metadata: { type: doc.type, agency, dates: doc.dates },
      };
    });
  },
};

export const regulationsGovCollector: Collector = {
  descriptor: {
    id: "regulations_gov",
    name: "Regulations.gov Public Compliance Comments",
    pillar: "6_regulatory_legal",
    costTier: "free_key",
    requiredEnv: ["REGULATIONS_GOV_API_KEY"],
    estimatedCostNote: "$0 — instant free API key from api.data.gov",
    description: "Public comment dockets where businesses detail exact operational compliance burdens on proposed federal rules",
    enabledByDefault: false,
  },
  isConfigured: (cfg) => Boolean(cfg.regulationsGovApiKey),
  async collect({ config, maxItems }) {
    const url = `https://api.data.gov/regulations/v4/comments?sort=-postedDate&page[size]=${Math.min(maxItems, 20)}`;
    const data = await fetchJson<{
      data?: Array<{
        id: string;
        attributes?: {
          title?: string;
          agencyId?: string;
          docketId?: string;
          postedDate?: string;
          highlightedContent?: string;
        };
      }>;
    }>(url, {
      userAgent: config.userAgent,
      headers: { "X-Api-Key": config.regulationsGovApiKey! },
    });

    return (data.data ?? []).map((c) => ({
      source: "regulations_gov",
      externalId: c.id,
      pillar: "6_regulatory_legal" as const,
      defaultVectors: ["pain_friction" as const, "timing_trigger" as const],
      title: `[Reg Comment | ${c.attributes?.agencyId || "US"}] ${c.attributes?.title || c.id}`,
      body: c.attributes?.highlightedContent || c.attributes?.title || "Regulatory public comment",
      url: `https://www.regulations.gov/comment/${c.id}`,
      publishedAt: c.attributes?.postedDate,
      engagementScore: 24,
      industryHint: "Legal, GovCon & Compliance",
      metadata: { docketId: c.attributes?.docketId, agencyId: c.attributes?.agencyId },
    }));
  },
};

export const pillar6Collectors: Collector[] = [federalRegisterCollector, regulationsGovCollector];
