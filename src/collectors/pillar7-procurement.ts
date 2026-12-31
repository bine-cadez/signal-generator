import type { RawItemInput } from "../types.js";
import { fetchJson } from "../utils/http.js";
import { truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const usaSpendingCollector: Collector = {
  descriptor: {
    id: "usaspending_awards",
    name: "USASpending Federal Contracts",
    pillar: "7_procurement_rfps",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official unauthenticated USASpending REST API v2",
    description: "Recent federal contract awards showing exact budgets paid to legacy vendors across IT, healthcare, logistics, and defense",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const startDate = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
    const endDate = new Date().toISOString().slice(0, 10);

    const data = await fetchJson<{
      results?: Array<{
        internal_id?: number;
        "Award ID"?: string;
        "Recipient Name"?: string;
        "Award Amount"?: number;
        Description?: string;
        "Awarding Agency"?: string;
        "Start Date"?: string;
        generated_internal_id?: string;
      }>;
    }>("https://api.usaspending.gov/api/v2/search/spending_by_award/", {
      method: "POST",
      userAgent: config.userAgent,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: ["Award ID", "Recipient Name", "Award Amount", "Description", "Awarding Agency", "Start Date"],
        filters: {
          award_type_codes: ["A", "B", "C", "D"],
          time_period: [{ start_date: startDate, end_date: endDate }],
          award_amounts: [{ lower_bound: 100000 }],
        },
        sort: "Award Amount",
        order: "desc",
        limit: Math.min(maxItems, 20),
      }),
    });

    return (data.results ?? [])
      .filter((r) => r.Description)
      .map((r) => {
        const amt = Number(r["Award Amount"] ?? 0);
        const amtStr = amt >= 1_000_000 ? `$${(amt / 1_000_000).toFixed(1)}M` : `$${Math.round(amt).toLocaleString()}`;
        const extId = String(r.generated_internal_id || r["Award ID"] || r.internal_id);
        return {
          source: "usaspending_awards",
          externalId: extId,
          pillar: "7_procurement_rfps" as const,
          defaultVectors: ["willingness_to_pay" as const],
          title: `[Gov Contract ${amtStr} | ${r["Awarding Agency"] || "US Gov"}] ${truncate(r.Description || "Award", 95)}`,
          body: `Recipient: ${r["Recipient Name"] || "Unknown"}. Agency: ${r["Awarding Agency"] || "Federal"}. Amount: ${amtStr}. Scope: ${r.Description}`,
          url: r.generated_internal_id
            ? `https://www.usaspending.gov/award/${encodeURIComponent(r.generated_internal_id)}`
            : "https://www.usaspending.gov/search",
          publishedAt: r["Start Date"] ? `${r["Start Date"]}T00:00:00Z` : undefined,
          engagementScore: Math.log10(Math.max(10_000, amt)) * 6,
          industryHint: "Legal, GovCon & Compliance",
          metadata: { amount: amt, recipient: r["Recipient Name"], agency: r["Awarding Agency"] },
        };
      });
  },
};

export const samGovRfpsCollector: Collector = {
  descriptor: {
    id: "sam_gov_rfps",
    name: "SAM.gov Live Federal RFPs & Sources Sought",
    pillar: "7_procurement_rfps",
    costTier: "free_key",
    requiredEnv: ["SAM_GOV_API_KEY"],
    estimatedCostNote: "$0 — instant free API key from SAM.gov account settings",
    description: "Live federal solicitations, RFIs, and Sources Sought notices — exact agency problem statements with budgets",
    enabledByDefault: false,
  },
  isConfigured: (cfg) => Boolean(cfg.samGovApiKey),
  async collect({ config, maxItems }) {
    const now = new Date();
    const past = new Date(Date.now() - 30 * 86400_000);
    const fmt = (d: Date) =>
      `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}/${d.getUTCFullYear()}`;
    const url = `https://api.sam.gov/prod/opportunities/v2/search?api_key=${encodeURIComponent(config.samGovApiKey!)}&postedFrom=${fmt(past)}&postedTo=${fmt(now)}&limit=${Math.min(maxItems, 20)}`;

    const data = await fetchJson<{
      opportunitiesData?: Array<{
        noticeId: string;
        title: string;
        type?: string;
        department?: string;
        naicsCode?: string;
        postedDate?: string;
        uiLink?: string;
      }>;
    }>(url, { userAgent: config.userAgent });

    return (data.opportunitiesData ?? []).map((o) => ({
      source: "sam_gov_rfps",
      externalId: o.noticeId,
      pillar: "7_procurement_rfps" as const,
      defaultVectors: ["willingness_to_pay" as const, "pain_friction" as const],
      title: `[SAM.gov ${o.type || "RFP"}] ${o.title}`,
      body: `Agency: ${o.department || "Federal"}. NAICS: ${o.naicsCode || "N/A"}. Solicitation: ${o.title}`,
      url: o.uiLink || `https://sam.gov/opp/${o.noticeId}/view`,
      publishedAt: o.postedDate,
      engagementScore: 28,
      industryHint: "Legal, GovCon & Compliance",
      metadata: { naicsCode: o.naicsCode, department: o.department, type: o.type },
    }));
  },
};

export const pillar7Collectors: Collector[] = [usaSpendingCollector, samGovRfpsCollector];
