import type { RawItemInput } from "../types.js";
import { fetchJson, fetchText, parseXmlFeed } from "../utils/http.js";
import { truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const hfDailyPapersCollector: Collector = {
  descriptor: {
    id: "hf_daily_papers",
    name: "Hugging Face Curated Daily AI Papers",
    pillar: "11_science_patents",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official Hugging Face Daily Papers public JSON API",
    description:
      "Community-upvoted practical AI/multimodal/agent research papers — dramatically higher signal than raw arXiv firehoses",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const papers = await fetchJson<
      Array<{
        publishedAt?: string;
        title?: string;
        summary?: string;
        paper?: {
          id?: string;
          title?: string;
          summary?: string;
          upvotes?: number;
          publishedAt?: string;
          authors?: Array<{ name?: string }>;
        };
      }>
    >("https://huggingface.co/api/daily_papers", { userAgent: config.userAgent, timeoutMs: 10_000 });

    return (Array.isArray(papers) ? papers : [])
      .map((item) => {
        const p = item.paper ?? {};
        return {
          id: p.id || item.title || "",
          title: (p.title || item.title || "").replace(/\s+/g, " ").trim(),
          summary: (p.summary || item.summary || "").replace(/\s+/g, " ").trim(),
          upvotes: p.upvotes ?? 0,
          publishedAt: p.publishedAt || item.publishedAt,
          author: p.authors?.[0]?.name,
        };
      })
      .filter((p) => p.title && p.upvotes >= 8)
      .sort((a, b) => b.upvotes - a.upvotes)
      .slice(0, Math.min(maxItems, 15))
      .map((p) => ({
        source: "hf_daily_papers",
        externalId: p.id,
        pillar: "11_science_patents" as const,
        defaultVectors: ["capability_enabler" as const],
        title: `[HF Paper ⬆${p.upvotes}] ${truncate(p.title, 110)}`,
        body: truncate(p.summary || p.title, 2200),
        url: p.id ? `https://huggingface.co/papers/${encodeURIComponent(p.id)}` : "https://huggingface.co/papers",
        author: p.author,
        publishedAt: p.publishedAt,
        engagementScore: Math.min(75, p.upvotes * 1.4),
        industryHint: "AI, DevTools & Cloud Infra",
        metadata: { upvotes: p.upvotes, paperId: p.id },
      }));
  },
};

export const openAlexPapersCollector: Collector = {
  descriptor: {
    id: "openalex_papers",
    name: "OpenAlex High-Velocity Scientific Papers",
    pillar: "11_science_patents",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — open scholarly graph API (250M+ works)",
    description: "Fast-cited recent papers across AI, biotech, materials, robotics, and energy showing brand-new capability unlocks",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const sinceYear = new Date().getUTCFullYear() - 1;
    const url = `https://api.openalex.org/works?filter=from_publication_date:${sinceYear}-01-01,is_retracted:false&sort=cited_by_count:desc&per-page=${Math.min(maxItems, 15)}&mailto=signalradar@example.com`;
    const data = await fetchJson<{
      results?: Array<{
        id: string;
        display_name?: string;
        publication_date?: string;
        cited_by_count?: number;
        primary_topic?: { display_name?: string; field?: { display_name?: string } };
        doi?: string;
      }>;
    }>(url, { userAgent: config.userAgent });

    return (data.results ?? [])
      .filter((w) => w.display_name)
      .map((w) => {
        const field = w.primary_topic?.field?.display_name || "Science";
        const topic = w.primary_topic?.display_name || field;
        return {
          source: "openalex_papers",
          externalId: w.id,
          pillar: "11_science_patents" as const,
          defaultVectors: ["capability_enabler" as const],
          title: `[OpenAlex | ${w.cited_by_count ?? 0} cites | ${field}] ${w.display_name}`,
          body: `Rapidly cited research work in ${topic} (${field}) with ${w.cited_by_count ?? 0} citations since ${w.publication_date || sinceYear}. Signals technical capability approaching commercialization.`,
          url: w.doi || w.id,
          publishedAt: w.publication_date ? `${w.publication_date}T00:00:00Z` : undefined,
          engagementScore: Math.log10(Math.max(10, w.cited_by_count ?? 10)) * 14,
          metadata: { field, topic, citations: w.cited_by_count },
        };
      });
  },
};

export const arxivPreprintsCollector: Collector = {
  descriptor: {
    id: "arxiv_preprints",
    name: "arXiv Raw Preprint Stream (Opt-in)",
    pillar: "11_science_patents",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official arXiv Atom API (opt-in; hf_daily_papers is curated by default)",
    description: "Unfiltered newest cs.AI/cs.RO/q-bio preprints — disabled by default in favor of curated HF Daily Papers",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const url = `https://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.RO+OR+cat:q-bio.QM&sortBy=submittedDate&sortOrder=descending&max_results=${Math.min(maxItems, 15)}`;
    const xml = await fetchText(url, { userAgent: config.userAgent });
    const entries = parseXmlFeed(xml);

    return entries.map((e) => ({
      source: "arxiv_preprints",
      externalId: e.id,
      pillar: "11_science_patents" as const,
      defaultVectors: ["capability_enabler" as const],
      title: `[arXiv] ${e.title.replace(/\s+/g, " ")}`,
      body: truncate(e.summary.replace(/\s+/g, " "), 2200),
      url: e.link,
      author: e.author,
      publishedAt: e.publishedAt,
      engagementScore: 16,
      industryHint: "AI, DevTools & Cloud Infra",
    }));
  },
};

export const nihReporterCollector: Collector = {
  descriptor: {
    id: "nih_reporter",
    name: "NIH RePORTER Funded Biotech & Health Grants",
    pillar: "11_science_patents",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official NIH RePORTER JSON API v2",
    description: "Large non-dilutive health/biotech grants showing medical diagnostics, devices, and clinical workflows receiving major funding",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const yr = new Date().getUTCFullYear();
    const data = await fetchJson<{
      results?: Array<{
        appl_id?: number;
        project_num?: string;
        project_title?: string;
        abstract_text?: string;
        award_amount?: number;
        organization?: { org_name?: string; org_state?: string };
        project_start_date?: string;
      }>;
    }>("https://api.reporter.nih.gov/v2/projects/search", {
      method: "POST",
      userAgent: config.userAgent,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        criteria: { fiscal_years: [yr - 1, yr] },
        offset: 0,
        limit: Math.min(maxItems, 12),
        sort_field: "award_amount",
        sort_order: "desc",
      }),
    });

    return (data.results ?? [])
      .filter((p) => p.project_title)
      .map((p) => {
        const amt = p.award_amount ?? 0;
        const amtStr = amt >= 1_000_000 ? `$${(amt / 1_000_000).toFixed(1)}M` : `$${amt.toLocaleString()}`;
        return {
          source: "nih_reporter",
          externalId: String(p.appl_id || p.project_num),
          pillar: "11_science_patents" as const,
          defaultVectors: ["capability_enabler" as const, "willingness_to_pay" as const],
          title: `[NIH Grant ${amtStr}] ${p.project_title}`,
          body: truncate(
            `Institution: ${p.organization?.org_name || "Research Org"} (${p.organization?.org_state || "US"}). Award: ${amtStr}. ${p.abstract_text || ""}`,
            2200,
          ),
          url: p.appl_id
            ? `https://reporter.nih.gov/project-details/${p.appl_id}`
            : "https://reporter.nih.gov/",
          publishedAt: p.project_start_date,
          engagementScore: Math.log10(Math.max(10_000, amt)) * 6,
          industryHint: "Healthcare & Biotech",
          metadata: { amount: amt, org: p.organization?.org_name },
        };
      });
  },
};

export const nsfAwardsCollector: Collector = {
  descriptor: {
    id: "nsf_awards",
    name: "NSF Deep-Tech & SBIR Research Awards",
    pillar: "11_science_patents",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — official NSF Awards Public API",
    description: "Tracks National Science Foundation grants including SBIR/STTR commercialization awards across robotics, climate, manufacturing & AI",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const url = `https://api.nsf.gov/services/v1/awards.json?rpp=${Math.min(maxItems, 12)}&printFields=id,title,abstractText,estimatedTotalAmt,awardeeName,date`;
    const data = await fetchJson<{
      response?: {
        award?: Array<{
          id: string;
          title: string;
          abstractText?: string;
          estimatedTotalAmt?: string;
          awardeeName?: string;
          date?: string;
        }>;
      };
    }>(url, { userAgent: config.userAgent });

    return (data.response?.award ?? []).map((a) => {
      const amt = Number(a.estimatedTotalAmt ?? 0);
      return {
        source: "nsf_awards",
        externalId: a.id,
        pillar: "11_science_patents" as const,
        defaultVectors: ["capability_enabler" as const, "willingness_to_pay" as const],
        title: `[NSF Award${amt ? ` $${amt.toLocaleString()}` : ""}] ${a.title}`,
        body: truncate(`Awardee: ${a.awardeeName || "N/A"}. ${a.abstractText || a.title}`, 2200),
        url: `https://www.nsf.gov/awardsearch/showAward?AWD_ID=${a.id}`,
        engagementScore: Math.log10(Math.max(10_000, amt)) * 5,
        metadata: { amount: amt, awardee: a.awardeeName, date: a.date },
      };
    });
  },
};

export const pillar11Collectors: Collector[] = [
  hfDailyPapersCollector,
  openAlexPapersCollector,
  arxivPreprintsCollector,
  nihReporterCollector,
  nsfAwardsCollector,
];
