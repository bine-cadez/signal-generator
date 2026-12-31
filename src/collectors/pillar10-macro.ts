import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, mapWithConcurrency } from "../utils/http.js";
import type { Collector } from "./types.js";

const FRED_SERIES: Array<{ id: string; label: string; industry: string; meaning: string }> = [
  {
    id: "BUSAPPWNSAUS",
    label: "US Weekly New Business Applications (IRS EINs)",
    industry: "SMB & B2B Operations",
    meaning: "Measures weekly surge of brand-new US businesses needing day-1 accounting, CRM, compliance, and ops tools",
  },
  {
    id: "ECOMPCTSA",
    label: "US E-Commerce Share of Total Retail Sales (%)",
    industry: "E-Commerce & Retail",
    meaning: "Structural shift of retail spend online driving merchant, logistics, and returns-automation demand",
  },
  {
    id: "CES0500000003",
    label: "US Private Sector Average Hourly Earnings ($/hr)",
    industry: "HR, Recruiting & Workplace Ops",
    meaning: "Rising labor cost directly raises ROI of workflow automation and AI agents across SMBs",
  },
  {
    id: "CES6562000001",
    label: "US Healthcare & Social Assistance Employment",
    industry: "Healthcare & Biotech",
    meaning: "Rapid healthcare headcount growth signals severe clinical admin, scheduling, and billing bottlenecks",
  },
  {
    id: "CES4349300001",
    label: "US Warehousing & Storage Employment",
    industry: "Logistics, Mobility & Automotive",
    meaning: "Tracks physical fulfillment & warehouse labor expansion driving supply-chain and robotics demand",
  },
  {
    id: "TLRESCONS",
    label: "US Total Residential Construction Spending",
    industry: "Real Estate, Construction & Trades",
    meaning: "Tracks construction & trades volume driving permitting, estimating, and contractor software demand",
  },
];

export const fredMacroCollector: Collector = {
  descriptor: {
    id: "fred_macro_csv",
    name: "FRED Macro, Wage & Business Formation Series",
    pillar: "10_macro_supply_chain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — direct public FRED CSV endpoints (no key needed; covers weekly EIN business formations + sector wages)",
    description: "Computes recent trend deltas on US new business formations (EINs), wage inflation, e-commerce share, healthcare, logistics & construction",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, reportIssue }) {
    const items: RawItemInput[] = [];

    await mapWithConcurrency(FRED_SERIES, 3, async (series) => {
      try {
        const csv = await fetchText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${series.id}`, {
          userAgent: config.userAgent,
          timeoutMs: 10_000,
        });
        const rows = csv
          .trim()
          .split(/\r?\n/)
          .slice(1)
          .map((line) => {
            const [date, valStr] = line.split(",");
            const val = Number(valStr);
            return { date, val };
          })
          .filter((r) => r.date && Number.isFinite(r.val));

        if (rows.length < 5) return;
        const latest = rows[rows.length - 1];
        const prev = rows[rows.length - 2];
        const yearAgoIdx = Math.max(0, rows.length - (series.id === "BUSAPPWNSAUS" ? 53 : 13));
        const yearAgo = rows[yearAgoIdx];

        const momPct = prev.val ? ((latest.val - prev.val) / Math.abs(prev.val)) * 100 : 0;
        const yoyPct = yearAgo.val ? ((latest.val - yearAgo.val) / Math.abs(yearAgo.val)) * 100 : 0;
        const direction = yoyPct >= 0 ? `+${yoyPct.toFixed(1)}%` : `${yoyPct.toFixed(1)}%`;

        items.push({
          source: "fred_macro_csv",
          externalId: `${series.id}:${latest.date}`,
          pillar: "10_macro_supply_chain",
          defaultVectors: ["timing_trigger", "willingness_to_pay"],
          title: `[FRED ${direction} YoY] ${series.label} (${latest.val.toLocaleString()} as of ${latest.date})`,
          body: `${series.label}: latest value ${latest.val.toLocaleString()} on ${latest.date} (period change ${momPct >= 0 ? "+" : ""}${momPct.toFixed(1)}%, YoY ${direction} vs ${yearAgo.val.toLocaleString()} on ${yearAgo.date}). ${series.meaning}.`,
          url: `https://fred.stlouisfed.org/series/${series.id}`,
          publishedAt: `${latest.date}T00:00:00Z`,
          engagementScore: Math.min(40, 15 + Math.abs(yoyPct) * 2),
          industryHint: series.industry,
          metadata: { seriesId: series.id, latest: latest.val, momPct, yoyPct, date: latest.date },
        });
      } catch (error) {
        reportIssue(error);
      }
    });

    return items;
  },
};

export const blsLaborCollector: Collector = {
  descriptor: {
    id: "bls_labor",
    name: "BLS Bureau of Labor Statistics (Employment & Inflation)",
    pillar: "10_macro_supply_chain",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official keyless BLS Public API v2",
    description: "Tracks official US CPI inflation and sector employment metrics showing where labor pressure drives automation",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, reportIssue }) {
    const series = [
      { id: "CUUR0000SA0", label: "US Consumer Price Index (All Urban Consumers)", industry: "Cross-Industry / General" },
      { id: "CES6054000001", label: "US Professional & Technical Services Employment", industry: "SMB & B2B Operations" },
      { id: "CES7072200001", label: "US Food Services & Drinking Places Employment", industry: "Food, Hospitality & Local SMB" },
    ];
    const items: RawItemInput[] = [];

    for (const s of series) {
      try {
        const res = await fetchJson<{
          Results?: {
            series?: Array<{
              seriesID: string;
              data?: Array<{ year: string; period: string; periodName: string; value: string }>;
            }>;
          };
        }>(`https://api.bls.gov/publicAPI/v2/timeseries/data/${s.id}`, { userAgent: config.userAgent });
        const pts = res.Results?.series?.[0]?.data ?? [];
        if (pts.length < 2) continue;
        const latest = pts[0];
        const prev = pts[1];
        const curVal = Number(latest.value);
        const prevVal = Number(prev.value);
        const diffPct = prevVal ? ((curVal - prevVal) / prevVal) * 100 : 0;

        items.push({
          source: "bls_labor",
          externalId: `${s.id}:${latest.year}-${latest.period}`,
          pillar: "10_macro_supply_chain",
          defaultVectors: ["timing_trigger"],
          title: `[BLS ${diffPct >= 0 ? "+" : ""}${diffPct.toFixed(2)}%] ${s.label} (${latest.periodName} ${latest.year})`,
          body: `BLS series ${s.id} (${s.label}) reported ${latest.value} for ${latest.periodName} ${latest.year} vs ${prev.value} in ${prev.periodName} ${prev.year}.`,
          url: `https://data.bls.gov/timeseries/${s.id}`,
          engagementScore: 16,
          industryHint: s.industry,
          metadata: { seriesId: s.id, latest: curVal, prev: prevVal, diffPct },
        });
      } catch (error) {
        reportIssue(error);
      }
    }

    return items;
  },
};

export const pillar10Collectors: Collector[] = [fredMacroCollector, blsLaborCollector];
