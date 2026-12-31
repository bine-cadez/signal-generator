import type { RawItemInput } from "../types.js";
import { fetchJson } from "../utils/http.js";
import { truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const cfpbComplaintsCollector: Collector = {
  descriptor: {
    id: "cfpb_complaints",
    name: "CFPB Consumer Financial Complaints",
    pillar: "9_complaints_civic",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official unauthenticated CFPB Elasticsearch JSON API (no_aggs fast mode)",
    description: "Real consumer narratives detailing banking, credit, mortgage, fintech, loan, and debt-collection breakdowns",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    // `no_aggs=true` skips heavy Elasticsearch facet aggregations that cause CFPB timeouts.
    // Filter to payments/money-transfer/banking/mortgage (avoiding credit-bureau dispute noise).
    // Note: CFPB API v1 may omit free-text `complaint_what_happened` narratives; when omitted,
    // aggregate the latest structured complaints by (product, issue, sub_issue) into spike patterns.
    const sampleSize = Math.min(Math.max(maxItems * 4, 40), 80);
    const url =
      `https://www.consumerfinance.gov/data-research/consumer-complaints/search/api/v1/` +
      `?size=${sampleSize}&no_aggs=true&sort=created_date_desc` +
      `&product=${encodeURIComponent("Money transfer, virtual currency, or money service")}` +
      `&product=${encodeURIComponent("Checking or savings account")}` +
      `&product=${encodeURIComponent("Mortgage")}` +
      `&product=${encodeURIComponent("Prepaid card")}`;
    const data = await fetchJson<{
      hits?: {
        hits?: Array<{
          _id: string;
          _source?: {
            complaint_id?: string;
            product?: string;
            sub_product?: string;
            issue?: string;
            sub_issue?: string;
            company?: string;
            company_response?: string;
            complaint_what_happened?: string;
            date_received?: string;
            state?: string;
          };
        }>;
      };
    }>(url, { userAgent: config.userAgent, timeoutMs: 25_000, retries: 2, retryBaseMs: 800 });

    const hits = (data.hits?.hits ?? []).filter((h) => Boolean(h._source));
    const withNarratives = hits.filter((h) => (h._source?.complaint_what_happened || "").length >= 120);

    if (withNarratives.length >= 3) {
      return withNarratives.slice(0, maxItems).map((h) => {
        const s = h._source!;
        return {
          source: "cfpb_complaints",
          externalId: String(s.complaint_id || h._id),
          pillar: "9_complaints_civic" as const,
          defaultVectors: ["pain_friction" as const],
          title: `[CFPB | ${s.product || "Finance"}] ${s.issue || "Consumer complaint"} (${s.company || "Financial Institution"})`,
          body: truncate(
            `Product: ${s.product} / ${s.sub_product || ""}. Issue: ${s.issue} / ${s.sub_issue || ""}. Company: ${s.company}. Narrative: ${s.complaint_what_happened}`,
            2500,
          ),
          url: `https://www.consumerfinance.gov/data-research/consumer-complaints/search/detail/${s.complaint_id || h._id}`,
          publishedAt: s.date_received,
          engagementScore: 24,
          industryHint: "Fintech, Tax & Accounting",
          metadata: { company: s.company, product: s.product, issue: s.issue, state: s.state },
        };
      });
    }

    // Aggregate structured complaints by (product, issue, sub_issue) so each item represents
    // a concrete recurring financial-ops breakdown across real institutions.
    type Bucket = {
      product: string;
      subProduct: string;
      issue: string;
      subIssue: string;
      count: number;
      companies: Set<string>;
      states: Set<string>;
      latestDate?: string;
      sampleId: string;
    };
    const buckets = new Map<string, Bucket>();
    for (const h of hits) {
      const s = h._source!;
      const product = (s.product || "Financial Services").trim();
      const subProduct = (s.sub_product || "").trim();
      const issue = (s.issue || "Service breakdown").trim();
      const subIssue = (s.sub_issue || "").trim();
      const key = `${product}::${issue}::${subIssue}`.toLowerCase();
      const existing = buckets.get(key);
      if (existing) {
        existing.count += 1;
        if (s.company) existing.companies.add(s.company);
        if (s.state) existing.states.add(s.state);
      } else {
        buckets.set(key, {
          product,
          subProduct,
          issue,
          subIssue,
          count: 1,
          companies: new Set(s.company ? [s.company] : []),
          states: new Set(s.state ? [s.state] : []),
          latestDate: s.date_received,
          sampleId: String(s.complaint_id || h._id),
        });
      }
    }

    return [...buckets.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, maxItems)
      .map((b) => {
        const companyList = [...b.companies].slice(0, 5).join(", ");
        const stateList = [...b.states].slice(0, 8).join(", ");
        const detail = b.subIssue ? `${b.issue} — ${b.subIssue}` : b.issue;
        const dateTag = (b.latestDate || "").slice(0, 10) || "recent";
        return {
          source: "cfpb_complaints",
          externalId: `cfpb:${dateTag}:${b.sampleId}`,
          pillar: "9_complaints_civic" as const,
          defaultVectors: ["pain_friction" as const],
          title: `[CFPB Spike ×${b.count} | ${b.product}] ${detail}`,
          body: truncate(
            `CFPB regulatory complaint cluster (${b.count} recent filings in sample). Product: ${b.product}${b.subProduct ? ` (${b.subProduct})` : ""}. Failure mode: ${detail}. Affected institutions (${b.companies.size}): ${companyList || "multiple"}. States: ${stateList || "US-wide"}. Signals operational, fraud-detection, reconciliation, or compliance friction in financial workflows.`,
            2000,
          ),
          url: `https://www.consumerfinance.gov/data-research/consumer-complaints/search/detail/${b.sampleId}`,
          publishedAt: b.latestDate,
          engagementScore: Math.min(60, 18 + b.count * 4),
          industryHint: "Fintech, Tax & Accounting",
          metadata: {
            product: b.product,
            issue: b.issue,
            subIssue: b.subIssue,
            complaintCount: b.count,
            companies: [...b.companies].slice(0, 6),
          },
        };
      });
  },
};

export const openFdaRecallsCollector: Collector = {
  descriptor: {
    id: "openfda_recalls",
    name: "openFDA Drug & Food Enforcement Recalls",
    pillar: "9_complaints_civic",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official openFDA public JSON API",
    description: "Tracks pharmaceutical, medical, and food recalls — signals healthcare QA, supply-chain traceability, and compliance pain",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const half = Math.max(4, Math.ceil(maxItems / 2));
    type FdaRow = Record<string, string | undefined>;
    const [drugs, foods] = await Promise.all([
      fetchJson<{ results?: FdaRow[] }>(
        `https://api.fda.gov/drug/enforcement.json?sort=report_date:desc&limit=${half}`,
        { userAgent: config.userAgent },
      ).catch((): { results: FdaRow[] } => ({ results: [] })),
      fetchJson<{ results?: FdaRow[] }>(
        `https://api.fda.gov/food/enforcement.json?sort=report_date:desc&limit=${half}`,
        { userAgent: config.userAgent },
      ).catch((): { results: FdaRow[] } => ({ results: [] })),
    ]);

    const all: Array<FdaRow & { domain: string }> = [
      ...(drugs.results ?? []).map((r) => ({ ...r, domain: "Drug/Pharma" })),
      ...(foods.results ?? []).map((r) => ({ ...r, domain: "Food/CPG" })),
    ];

    return all.slice(0, maxItems).map((r, i) => {
      const id = r.recall_number || r.event_id || `fda-${i}`;
      return {
        source: "openfda_recalls",
        externalId: `${r.domain}:${id}`,
        pillar: "9_complaints_civic" as const,
        defaultVectors: ["pain_friction" as const, "timing_trigger" as const],
        title: `[FDA ${r.domain} Recall | ${r.classification || "Enforcement"}] ${truncate(r.reason_for_recall || r.product_description || "Recall", 90)}`,
        body: truncate(
          `Firm: ${r.recalling_firm || "Unknown"}. Reason: ${r.reason_for_recall || ""}. Product: ${r.product_description || ""}. Distribution: ${r.distribution_pattern || ""}.`,
          2200,
        ),
        url: "https://www.accessdata.fda.gov/scripts/ires/index.cfm",
        publishedAt: formatFdaDate(r.report_date),
        engagementScore: r.classification === "Class I" ? 32 : 20,
        industryHint: r.domain === "Drug/Pharma" ? "Healthcare & Biotech" : "Food, Hospitality & Local SMB",
        metadata: { firm: r.recalling_firm, classification: r.classification, domain: r.domain },
      };
    });
  },
};

export const nhtsaRecallsCollector: Collector = {
  descriptor: {
    id: "nhtsa_recalls",
    name: "NHTSA Automotive & Fleet Safety Recalls",
    pillar: "9_complaints_civic",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official NHTSA public REST API",
    description: "Vehicle defect and recall patterns across major commercial/consumer models — signals auto-tech, EV & fleet maintenance gaps",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems, reportIssue }) {
    const vehicles = [
      { make: "ford", model: "f-150", year: "2024" },
      { make: "tesla", model: "model y", year: "2024" },
      { make: "toyota", model: "camry", year: "2024" },
    ];
    const items: RawItemInput[] = [];

    for (const v of vehicles) {
      try {
        const url = `https://api.nhtsa.gov/recalls/recallsByVehicle?make=${encodeURIComponent(v.make)}&model=${encodeURIComponent(v.model)}&modelYear=${v.year}`;
        const data = await fetchJson<{
          results?: Array<{
            NHTSACampaignNumber: string;
            Manufacturer: string;
            Component: string;
            Summary: string;
            Consequence?: string;
            Remedy?: string;
            ReportReceivedDate?: string;
          }>;
        }>(url, { userAgent: config.userAgent });

        for (const r of (data.results ?? []).slice(0, 5)) {
          items.push({
            source: "nhtsa_recalls",
            externalId: `${r.NHTSACampaignNumber}:${v.model}`,
            pillar: "9_complaints_civic",
            defaultVectors: ["pain_friction", "timing_trigger"],
            title: `[NHTSA Recall | ${r.Manufacturer} ${v.model.toUpperCase()}] ${truncate(r.Component || "Defect", 85)}`,
            body: truncate(`${r.Summary} Consequence: ${r.Consequence || ""}. Remedy: ${r.Remedy || ""}`, 2200),
            url: `https://www.nhtsa.gov/recalls?nhtsaId=${encodeURIComponent(r.NHTSACampaignNumber)}`,
            engagementScore: 20,
            industryHint: "Logistics, Mobility & Automotive",
            metadata: { campaign: r.NHTSACampaignNumber, component: r.Component, manufacturer: r.Manufacturer },
          });
        }
      } catch (error) {
        reportIssue(error);
      }
    }

    return items.slice(0, maxItems);
  },
};

export const socrataPermitsCollector: Collector = {
  descriptor: {
    id: "socrata_permits",
    name: "Municipal Socrata Commercial Permits & Bottlenecks",
    pillar: "9_complaints_civic",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — open municipal Socrata SODA JSON API (SF Commercial/Cancelled Permits)",
    description: "Tracks high-value commercial permits, EV/solar installs, and stalled/cancelled permitting bottlenecks",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const limit = Math.min(maxItems, 15);
    const url = `https://data.sfgov.org/resource/i98e-djp9.json?$limit=${limit * 2}&$order=filed_date+DESC`;
    const rows = await fetchJson<
      Array<{
        permit_number: string;
        permit_type_definition?: string;
        description?: string;
        estimated_cost?: string;
        status?: string;
        filed_date?: string;
        existing_use?: string;
        proposed_use?: string;
        neighborhoods_analysis_boundaries?: string;
      }>
    >(url, { userAgent: config.userAgent });

    return rows
      .filter((r) => {
        if (!r.description) return false;
        const cost = Number(r.estimated_cost ?? 0);
        const isStalled = /cancel|expir|revok|disapprov|nov#/i.test(`${r.status || ""} ${r.description}`);
        const isHighValue = cost >= 40_000 || /\b(solar|ev charger|adu|commercial|seismic|office|restaurant)\b/i.test(r.description);
        return isStalled || isHighValue;
      })
      .slice(0, limit)
      .map((r) => {
        const cost = Number(r.estimated_cost ?? 0);
        const isStalled = /cancel|expir|revok|disapprov|nov#/i.test(`${r.status || ""} ${r.description}`);
        return {
          source: "socrata_permits",
          externalId: r.permit_number,
          pillar: "9_complaints_civic" as const,
          defaultVectors: isStalled ? ["pain_friction" as const, "willingness_to_pay" as const] : ["willingness_to_pay" as const],
          title: `[Building Permit${cost ? ` $${cost.toLocaleString()}` : ""} | ${r.status || "Filed"}] ${truncate(r.description || "Permit", 90)}`,
          body: `Type: ${r.permit_type_definition || "Construction"}. Use: ${r.existing_use || ""} -> ${r.proposed_use || ""}. Neighborhood: ${r.neighborhoods_analysis_boundaries || "SF"}. Cost est: $${cost.toLocaleString()}. Details: ${r.description}`,
          url: `https://data.sfgov.org/Housing-and-Buildings/Building-Permits/i98e-djp9`,
          publishedAt: r.filed_date,
          engagementScore: Math.log10(Math.max(1000, cost)) * 5 + (isStalled ? 8 : 0),
          industryHint: "Real Estate, Construction & Trades",
          metadata: { status: r.status, estimatedCost: cost, permitType: r.permit_type_definition },
        };
      });
  },
};

function formatFdaDate(raw?: string): string | undefined {
  if (!raw || raw.length !== 8) return undefined;
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T00:00:00Z`;
}

export const pillar9Collectors: Collector[] = [
  cfpbComplaintsCollector,
  openFdaRecallsCollector,
  nhtsaRecallsCollector,
  socrataPermitsCollector,
];
