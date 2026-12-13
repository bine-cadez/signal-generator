import type { RawItemInput } from "../types.js";
import { fetchJson, mapWithConcurrency } from "../utils/http.js";
import { stripHtml, truncate } from "../utils/text.js";
import type { Collector } from "./types.js";

export const atsJobBoardsCollector: Collector = {
  descriptor: {
    id: "ats_job_boards",
    name: "Greenhouse, Lever & Ashby Public Job Boards",
    pillar: "5_hiring_freelance",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — unauthenticated public JSON endpoints (with Ashby compensation bands)",
    description: "Extracts company job specs & salary budgets showing internal bottlenecks and manual workflows companies pay $100k+ to solve",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect({ config, repo, maxItems }) {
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
          for (const j of (data.jobs ?? []).slice(0, perCompany)) {
            const dept = j.departments?.[0]?.name || "General";
            items.push({
              source: "ats_job_boards",
              externalId: `gh:${c.slug}:${j.id}`,
              pillar: "5_hiring_freelance",
              defaultVectors: ["willingness_to_pay"],
              title: `[Hiring | ${c.name}] ${j.title} (${dept})`,
              body: `${c.name} is hiring "${j.title}" in ${dept} (${j.location?.name || "Global"}). Active headcount budget proves organizational spend in this function.`,
              url: j.absolute_url,
              publishedAt: j.updated_at,
              engagementScore: 18,
              metadata: { ats: "greenhouse", company: c.name, department: dept, location: j.location?.name },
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
          for (const j of (data.jobs ?? []).slice(0, perCompany)) {
            const comp = j.compensation?.compensationTierSummary;
            items.push({
              source: "ats_job_boards",
              externalId: `ashby:${c.slug}:${j.id}`,
              pillar: "5_hiring_freelance",
              defaultVectors: ["willingness_to_pay", "pain_friction"],
              title: `[Hiring | ${c.name}${comp ? ` | ${comp}` : ""}] ${j.title}`,
              body: truncate(
                `${j.department || ""} / ${j.team || ""}. ${comp ? `Compensation: ${comp}. ` : ""}${j.descriptionPlain || j.title}`,
                2000,
              ),
              url: j.jobUrl,
              publishedAt: j.publishedAt,
              engagementScore: comp ? 28 : 20,
              metadata: { ats: "ashby", company: c.name, compensation: comp, department: j.department },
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
          for (const j of (data ?? []).slice(0, perCompany)) {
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
              engagementScore: 18,
              metadata: { ats: "lever", company: c.name, department: j.categories?.department },
            });
          }
        }
      } catch {
        // Ignore single board failure
      }
    });

    return items.slice(0, maxItems);
  },
};

export const remoteOkJobsCollector: Collector = {
  descriptor: {
    id: "remoteok_jobs",
    name: "RemoteOK Global Hiring & Salary Feed",
    pillar: "5_hiring_freelance",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public RemoteOK JSON API",
    description: "Broad remote roles across ops, sales, finance, support, healthcare & engineering with public salary ranges",
    enabledByDefault: true,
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

    const jobs = raw.filter((j) => j.id && j.position).slice(0, maxItems);
    return jobs.map((j) => {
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
        body: truncate(`${stripHtml(j.description || j.position || "")} | Tags: ${(j.tags ?? []).join(", ")}`, 2200),
        url: j.url || `https://remoteok.com/remote-jobs/${j.slug || j.id}`,
        publishedAt: j.date,
        engagementScore: salary ? 24 : 14,
        metadata: { company: j.company, tags: j.tags, salaryMin: j.salary_min, salaryMax: j.salary_max },
      };
    });
  },
};

export const arbeitnowJobsCollector: Collector = {
  descriptor: {
    id: "arbeitnow_jobs",
    name: "Arbeitnow Cross-Industry Jobs (EU/Global)",
    pillar: "5_hiring_freelance",
    costTier: "free_no_key",
    estimatedCostNote: "$0 — public Arbeitnow JSON API",
    description: "Captures non-US / European operations, hardware, logistics, finance, and SMB hiring trends",
    enabledByDefault: true,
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

    return (res.data ?? []).slice(0, maxItems).map((j) => ({
      source: "arbeitnow_jobs",
      externalId: j.slug,
      pillar: "5_hiring_freelance" as const,
      defaultVectors: ["willingness_to_pay" as const],
      title: `[Arbeitnow] ${j.title} @ ${j.company_name}`,
      body: truncate(`${stripHtml(j.description)} | Location: ${j.location || "EU"} | Tags: ${(j.tags ?? []).join(", ")}`, 2000),
      url: j.url,
      publishedAt: j.created_at ? new Date(j.created_at * 1000).toISOString() : undefined,
      engagementScore: 14,
      metadata: { company: j.company_name, location: j.location, tags: j.tags },
    }));
  },
};

export const pillar5Collectors: Collector[] = [
  atsJobBoardsCollector,
  remoteOkJobsCollector,
  arbeitnowJobsCollector,
];
