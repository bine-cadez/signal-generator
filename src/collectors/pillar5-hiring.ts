import type { RawItemInput } from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { stripHtml, truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

/**
 * "Software-shaped work" cues: repetitive operational workflows companies pay salaries for that
 * can be automated into vertical B2B SaaS or micro-tools.
 */
const SOFTWARE_SHAPED_WORK_RE =
  /\b(reconcil\w*|spreadsheet|excel|manual\w*|data entry|compliance|audit|onboarding|billing ops|invoic\w*|crm hygiene|revops|revenue operations|payroll|bookkeep\w*|reporting|procurement|quoting|estimat\w*|scheduling|dispatch|claims|underwriting|tax|workflow automation|erp|netsuite|quickbooks|salesforce admin|hubspot admin|customer operations|trust & safety|fraud ops)\b/i;

function softwareShapedScore(text: string): number {
  const hits = new Set((text.toLowerCase().match(new RegExp(SOFTWARE_SHAPED_WORK_RE.source, "gi")) ?? []).map((m) => m.toLowerCase()));
  return hits.size;
}

export const atsJobBoardsCollector: Collector = {
  descriptor: {
    id: "ats_job_boards",
    name: "Greenhouse, Lever & Ashby Software-Shaped Ops Jobs",
    pillar: "5_hiring_freelance",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated public JSON endpoints (prioritizes manual/repeatable ops roles)",
    description:
      "Extracts ops, compliance, billing, and automation job specs with salary bands showing manual workflows companies pay $100k+ to handle",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems, reportIssue }) {
    const customTargets = (await repo.listWatchTargets("ats_company")).map((t) => {
      const [ats, slug] = t.target.split(":");
      return {
        ats: (ats as "greenhouse" | "lever" | "ashby") || "greenhouse",
        slug: slug || t.target,
        name: t.label,
      };
    });
    const companies = [...config.atsCompanies, ...customTargets];
    const perCompany = Math.max(3, Math.ceil(maxItems / companies.length));
    const items: RawItemInput[] = [];

    await mapWithConcurrency(companies, 3, async (c) => {
      try {
        if (c.ats === "greenhouse") {
          const data = await fetchJson<{
            jobs?: Array<{
              id: number;
              title: string;
              absolute_url: string;
              updated_at?: string;
              location?: { name?: string };
              departments?: Array<{ name?: string }>;
            }>;
          }>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(c.slug)}/jobs`, {
            userAgent: config.userAgent,
          });
          const ranked = (data.jobs ?? [])
            .map((j) => ({ j, opsScore: softwareShapedScore(`${j.title} ${j.departments?.[0]?.name || ""}`) }))
            .filter((x) => x.opsScore > 0)
            .sort((a, b) => b.opsScore - a.opsScore);
          const selected = (ranked.length > 0 ? ranked.map((x) => x.j) : (data.jobs ?? [])).slice(0, perCompany);

          for (const j of selected) {
            const dept = j.departments?.[0]?.name || "General";
            const opsHits = softwareShapedScore(`${j.title} ${dept}`);
            items.push({
              source: "ats_job_boards",
              externalId: `gh:${c.slug}:${j.id}`,
              pillar: "5_hiring_freelance",
              defaultVectors: ["willingness_to_pay"],
              title: `[Hiring | ${c.name}] ${j.title} (${dept})`,
              body: `${c.name} is hiring "${j.title}" in ${dept} (${j.location?.name || "Global"}). Active headcount budget proves organizational spend on this operational workflow.`,
              url: j.absolute_url,
              publishedAt: j.updated_at,
              engagementScore: 16 + opsHits * 6,
              metadata: { ats: "greenhouse", company: c.name, department: dept, location: j.location?.name, opsHits },
            });
          }
        } else if (c.ats === "ashby") {
          const data = await fetchJson<{
            jobs?: Array<{
              id: string;
              title: string;
              jobUrl: string;
              department?: string;
              team?: string;
              location?: string;
              publishedAt?: string;
              compensation?: { compensationTierSummary?: string };
              descriptionPlain?: string;
            }>;
          }>(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(c.slug)}?includeCompensation=true`, {
            userAgent: config.userAgent,
          });
          const ranked = (data.jobs ?? [])
            .map((j) => ({
              j,
              opsScore: softwareShapedScore(`${j.title} ${j.department || ""} ${j.team || ""} ${truncate(j.descriptionPlain || "", 1200)}`),
            }))
            .sort((a, b) => b.opsScore - a.opsScore);

          for (const { j, opsScore } of ranked.slice(0, perCompany)) {
            const comp = j.compensation?.compensationTierSummary;
            items.push({
              source: "ats_job_boards",
              externalId: `ashby:${c.slug}:${j.id}`,
              pillar: "5_hiring_freelance",
              defaultVectors: opsScore >= 2 ? ["willingness_to_pay", "pain_friction"] : ["willingness_to_pay"],
              title: `[Hiring | ${c.name}${comp ? ` | ${comp}` : ""}] ${j.title}`,
              body: truncate(
                `${j.department || ""} / ${j.team || ""}. ${comp ? `Compensation: ${comp}. ` : ""}${j.descriptionPlain || j.title}`,
                2000,
              ),
              url: j.jobUrl,
              publishedAt: j.publishedAt,
              engagementScore: (comp ? 24 : 16) + opsScore * 4,
              metadata: { ats: "ashby", company: c.name, compensation: comp, department: j.department, opsHits: opsScore },
            });
          }
        } else if (c.ats === "lever") {
          const data = await fetchJson<
            Array<{
              id: string;
              text: string;
              hostedUrl: string;
              createdAt?: number;
              categories?: { team?: string; department?: string; location?: string };
              descriptionPlain?: string;
            }>
          >(`https://api.lever.co/v0/postings/${encodeURIComponent(c.slug)}?mode=json`, {
            userAgent: config.userAgent,
          });
          const ranked = (data ?? [])
            .map((j) => ({
              j,
              opsScore: softwareShapedScore(`${j.text} ${j.categories?.department || ""} ${truncate(j.descriptionPlain || "", 1200)}`),
            }))
            .sort((a, b) => b.opsScore - a.opsScore);

          for (const { j, opsScore } of ranked.slice(0, perCompany)) {
            items.push({
              source: "ats_job_boards",
              externalId: `lever:${c.slug}:${j.id}`,
              pillar: "5_hiring_freelance",
              defaultVectors: ["willingness_to_pay"],
              title: `[Hiring | ${c.name}] ${j.text}`,
              body: truncate(
                `${j.categories?.department || ""} / ${j.categories?.team || ""}. ${j.descriptionPlain || j.text}`,
                2000,
              ),
              url: j.hostedUrl,
              publishedAt: j.createdAt ? new Date(j.createdAt).toISOString() : undefined,
              engagementScore: 16 + opsScore * 4,
              metadata: { ats: "lever", company: c.name, department: j.categories?.department, opsHits: opsScore },
            });
          }
        }
      } catch (error) {
        reportIssue(error);
      }
    });

    return items.sort((a, b) => (b.engagementScore ?? 0) - (a.engagementScore ?? 0)).slice(0, maxItems);
  },
};

export const remoteOkJobsCollector: Collector = {
  descriptor: {
    id: "remoteok_jobs",
    name: "RemoteOK Ops & Automation Hiring Feed",
    pillar: "5_hiring_freelance",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public RemoteOK JSON API (prioritizes repeatable ops & automation spend)",
    description: "Filters remote roles with salary bands toward ops, finance, compliance, RevOps & workflow automation work",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const raw = await fetchJson<
      Array<{
        id?: string;
        slug?: string;
        company?: string;
        position?: string;
        description?: string;
        tags?: string[];
        salary_min?: number;
        salary_max?: number;
        url?: string;
        date?: string;
      }>
    >("https://remoteok.com/api", { userAgent: config.userAgent });

    const ranked = raw
      .filter((j) => j.id && j.position)
      .map((j) => {
        const cleanDesc = stripHtml(j.description || j.position || "");
        const opsScore = softwareShapedScore(`${j.position} ${(j.tags ?? []).join(" ")} ${cleanDesc.slice(0, 1200)}`);
        return { j, cleanDesc, opsScore };
      })
      .filter((x) => x.opsScore >= 1)
      .sort((a, b) => b.opsScore - a.opsScore);

    return ranked.slice(0, maxItems).map(({ j, cleanDesc, opsScore }) => {
      const salary =
        j.salary_min || j.salary_max
          ? `$${(j.salary_min ?? 0).toLocaleString()}–$${(j.salary_max ?? 0).toLocaleString()}`
          : "";
      return {
        source: "remoteok_jobs",
        externalId: String(j.id),
        pillar: "5_hiring_freelance" as const,
        defaultVectors: ["willingness_to_pay" as const],
        title: `[RemoteOK${salary ? ` ${salary}` : ""}] ${j.position} @ ${j.company || "Company"}`,
        body: truncate(`${cleanDesc} | Tags: ${(j.tags ?? []).join(", ")}`, 2200),
        url: j.url || `https://remoteok.com/remote-jobs/${j.slug || j.id}`,
        publishedAt: j.date,
        engagementScore: (salary ? 22 : 14) + opsScore * 4,
        metadata: { company: j.company, tags: j.tags, salaryMin: j.salary_min, salaryMax: j.salary_max, opsHits: opsScore },
      };
    });
  },
};

export const arbeitnowJobsCollector: Collector = {
  descriptor: {
    id: "arbeitnow_jobs",
    name: "Arbeitnow Ops & Compliance Jobs (EU/Global)",
    pillar: "5_hiring_freelance",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public Arbeitnow JSON API (filtered to software-shaped operational work)",
    description: "Captures European ops, compliance, finance, logistics & SMB roles showing automatable human bottlenecks",
    enabledByDefault: false,
  },
  isConfigured: () => true,
  async collect({ config, maxItems }) {
    const res = await fetchJson<{
      data?: Array<{
        slug: string;
        company_name: string;
        title: string;
        description: string;
        tags?: string[];
        location?: string;
        url: string;
        created_at?: number;
      }>;
    }>("https://www.arbeitnow.com/api/job-board-api", { userAgent: config.userAgent });

    const ranked = (res.data ?? [])
      .map((j) => {
        const cleanDesc = stripHtml(j.description);
        const opsScore = softwareShapedScore(`${j.title} ${(j.tags ?? []).join(" ")} ${cleanDesc.slice(0, 1200)}`);
        return { j, cleanDesc, opsScore };
      })
      .filter((x) => x.opsScore >= 1)
      .sort((a, b) => b.opsScore - a.opsScore);

    return ranked.slice(0, maxItems).map(({ j, cleanDesc, opsScore }) => ({
      source: "arbeitnow_jobs",
      externalId: j.slug,
      pillar: "5_hiring_freelance" as const,
      defaultVectors: ["willingness_to_pay" as const],
      title: `[Arbeitnow] ${j.title} @ ${j.company_name}`,
      body: truncate(`${cleanDesc} | Location: ${j.location || "EU"} | Tags: ${(j.tags ?? []).join(", ")}`, 2000),
      url: j.url,
      publishedAt: j.created_at ? new Date(j.created_at * 1000).toISOString() : undefined,
      engagementScore: 14 + opsScore * 4,
      metadata: { company: j.company_name, location: j.location, tags: j.tags, opsHits: opsScore },
    }));
  },
};

export const pillar5Collectors: Collector[] = [
  atsJobBoardsCollector,
  remoteOkJobsCollector,
  arbeitnowJobsCollector,
];
