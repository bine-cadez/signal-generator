import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import { createLlmClient } from "../src/llm/provider.js";
import { extractSignals } from "../src/pipeline/extractor.js";
import { synthesizeOpportunitiesDetailed } from "../src/pipeline/synthesizer.js";
import { triangulateSignals } from "../src/pipeline/triangulator.js";
import type { RawItemInput } from "../src/types.js";
import { classifyIndustry } from "../src/utils/text.js";

const AUTO = "Logistics, Mobility & Automotive";
const FOOD = "Food, Hospitality & Local SMB";
const HEALTH = "Healthcare & Biotech";

const NHTSA_TEXT =
  "SEATS. Ford Motor Company (Ford) is recalling certain 2024 Ford F-150 vehicles. The seat back recliner may not lock properly. Consequence: An unlocked seat back increases the risk of injury in a crash. Remedy: Dealers will replace the recliner, free of charge.";
const FDA_FOOD_TEXT =
  "[FDA Food/CPG Recall | Class II] Undeclared sesame. Firm: Sunrise Foods LLC. Reason: Product contains undeclared sesame. Product: Hummus 10 oz tubs. Distribution: Nationwide.";
const FDA_DRUG_TEXT =
  "[FDA Drug/Pharma Recall | Class II] CGMP deviations: failed dissolution specifications. Firm: Acme Pharma Inc. Product: Metformin HCl extended-release tablets 500 mg, Rx only.";

describe("Industry classification", () => {
  it("keeps NHTSA vehicle recalls in Automotive (bare 'recall' is not healthcare)", () => {
    expect(classifyIndustry(NHTSA_TEXT, AUTO).industry).toBe(AUTO);
    expect(classifyIndustry(NHTSA_TEXT).industry).toBe(AUTO);
    expect(classifyIndustry("Recall announced for SEATS on 2024 vehicles", AUTO).industry).toBe(AUTO);
    expect(classifyIndustry("Product recall announced today").industry).not.toBe(HEALTH);
  });

  it("keeps FDA food recalls in Food/SMB", () => {
    expect(classifyIndustry(FDA_FOOD_TEXT, FOOD).industry).toBe(FOOD);
    expect(classifyIndustry(FDA_FOOD_TEXT).industry).toBe(FOOD);
  });

  it("classifies drug recalls as Healthcare", () => {
    expect(classifyIndustry(FDA_DRUG_TEXT, HEALTH).industry).toBe(HEALTH);
    expect(classifyIndustry(FDA_DRUG_TEXT).industry).toBe(HEALTH);
  });

  it("respects a specific custom hint unless another vertical strongly matches", () => {
    expect(classifyIndustry("Workflow stuck after partial batch failure", "Automation & Ops").industry).toBe("Automation & Ops");
    expect(
      classifyIndustry("QuickBooks payroll tax and invoice reconciliation broke", "Automation & Ops").industry,
    ).toBe("Fintech, Tax & Accounting");
  });

  it("assigns the right industry end-to-end through heuristic extraction", async () => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems([
      {
        source: "nhtsa_recalls",
        externalId: "24V001:f-150",
        pillar: "9_complaints_civic",
        defaultVectors: ["pain_friction", "timing_trigger"],
        title: "[NHTSA Recall | Ford Motor Company F-150] SEATS",
        body: NHTSA_TEXT,
        url: "https://www.nhtsa.gov/recalls?nhtsaId=24V001",
        industryHint: AUTO,
      },
      {
        source: "openfda_recalls",
        externalId: "Food/CPG:F-1",
        pillar: "9_complaints_civic",
        defaultVectors: ["pain_friction", "timing_trigger"],
        title: "[FDA Food/CPG Recall | Class II] Undeclared sesame",
        body: FDA_FOOD_TEXT,
        url: "https://www.accessdata.fda.gov/1",
        industryHint: FOOD,
      },
      {
        source: "openfda_recalls",
        externalId: "Drug/Pharma:D-1",
        pillar: "9_complaints_civic",
        defaultVectors: ["pain_friction", "timing_trigger"],
        title: "[FDA Drug/Pharma Recall | Class II] CGMP deviations",
        body: FDA_DRUG_TEXT,
        url: "https://www.accessdata.fda.gov/2",
        industryHint: HEALTH,
      },
    ]);
    await extractSignals(repo, createLlmClient({ ...loadConfig(), llmProvider: "none" }));
    const bySource = new Map((await repo.listSignalAtoms({ limit: 10 })).map((a) => [a.summary, a.industry]));
    expect(bySource.get("SEATS")).toBe(AUTO);
    expect(bySource.get("Undeclared sesame")).toBe(FOOD);
    expect(bySource.get("CGMP deviations")).toBe(HEALTH);
  });
});

function npmItem(pkg: string, downloads: number, legacyTemplate: boolean): RawItemInput {
  return {
    source: "npm_velocity",
    externalId: `${pkg}:2026-12-06`,
    pillar: "3_dev_friction",
    defaultVectors: ["capability_enabler", "willingness_to_pay"],
    title: `[npm Velocity] ${pkg}: ${downloads.toLocaleString()} weekly downloads`,
    body: legacyTemplate
      ? `Package ${pkg} logged ${downloads.toLocaleString()} downloads between 2026-11-29 and 2026-12-06. High real-world developer adoption creates ecosystem tooling, hosting, observability, and template demand.`
      : `${pkg}: ${downloads.toLocaleString()} npm downloads (2026-11-29 to 2026-12-06).`,
    url: `https://www.npmjs.com/package/${pkg}`,
    engagementScore: Math.log10(downloads) * 10,
    industryHint: "AI, DevTools & Cloud Infra",
  };
}

const NPM_PACKAGES: Array<[string, number]> = [
  ["playwright", 194_276_687],
  ["hono", 122_985_234],
  ["@modelcontextprotocol/sdk", 99_231_733],
  ["drizzle-orm", 52_978_055],
  ["ai", 49_617_335],
  ["puppeteer", 16_621_098],
  ["supabase", 9_109_540],
  ["n8n", 132_330],
];

/** Unrelated background noise so the corpus resembles a real run. */
const BACKGROUND: RawItemInput[] = [
  {
    source: "reddit_arctic_shift",
    externalId: "bg1",
    pillar: "1_direct_pain",
    defaultVectors: ["pain_friction"],
    title: "Veteran's widow facing stalled VA short sale with United Wholesale Mortgage",
    body: "Buyer may walk in 7-10 days. How can we escalate the short sale approval?",
    url: "https://reddit.com/bg1",
    industryHint: "Fintech, Tax & Accounting",
  },
  {
    source: "lobsters",
    externalId: "bg2",
    pillar: "1_direct_pain",
    defaultVectors: ["capability_enabler"],
    title: "Embedded Rust from Scratch",
    body: "Writing a bare-metal embedded Rust firmware for an STM32 microcontroller.",
    url: "https://lobste.rs/bg2",
  },
  {
    source: "discourse_forums",
    externalId: "bg3",
    pillar: "1_direct_pain",
    defaultVectors: ["pain_friction"],
    title: "BA25 - Blender Artists's 25th Birthday!",
    body: "Celebrating 25 years of the Blender Artists community forum.",
    url: "https://blenderartists.org/bg3",
    industryHint: "3D & Creative",
  },
  {
    source: "github_signals",
    externalId: "bg4",
    pillar: "3_dev_friction",
    defaultVectors: ["capability_enabler", "timing_trigger"],
    title: "[Rising OSS ⭐900] erkamyaman/rust-anything",
    body: "Rewrite anything in Rust. Language: Rust. Topics: rust, cli",
    url: "https://github.com/erkamyaman/rust-anything",
    industryHint: "AI, DevTools & Cloud Infra",
  },
];

async function clusterSources(repo: SignalRepository) {
  return (await repo.listClusters(50, true)).map((c) => ({ cluster: c, atoms: c.atoms ?? [] }));
}

describe("Anti-boilerplate triangulation", () => {
  it.each([
    ["legacy template bodies already stored in SQLite", true],
    ["new package-specific bodies", false],
  ])("does not merge unrelated npm_velocity packages (%s)", async (_label, legacy) => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems([...NPM_PACKAGES.map(([p, d]) => npmItem(p, d, legacy as boolean)), ...BACKGROUND]);
    await extractSignals(repo, createLlmClient({ ...loadConfig(), llmProvider: "none" }));
    await triangulateSignals(repo);

    for (const { cluster, atoms } of await clusterSources(repo)) {
      const npmUrls = new Set(atoms.filter((a) => a.source === "npm_velocity").map((a) => a.sourceUrl));
      expect(npmUrls.size, `cluster "${cluster.title}" merged npm packages: ${[...npmUrls].join(", ")}`).toBeLessThan(2);
      expect(cluster.title.toLowerCase()).not.toMatch(/real-world|developer adoption|weekly downloads/);
    }
  });

  it("does not merge NIH precision-medicine grants with Grafana Labs job ads", async () => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    const nih = (id: string, title: string, body: string): RawItemInput => ({
      source: "nih_reporter",
      externalId: id,
      pillar: "11_science_patents",
      defaultVectors: ["capability_enabler"],
      title,
      body,
      url: `https://reporter.nih.gov/project-details/${id}`,
      industryHint: HEALTH,
    });
    const job = (id: string, title: string, company: string, src = "remoteok_jobs"): RawItemInput => ({
      source: src,
      externalId: id,
      pillar: "5_hiring_freelance",
      defaultVectors: ["willingness_to_pay"],
      title: `${title} @ ${company}`,
      body: `${company} is hiring: ${title}. Remote. Work on AI/ML features, cloud performance and labs projects. Salesforce experience a plus.`,
      url: `https://remoteok.com/${id}`,
      industryHint: "AI, DevTools & Cloud Infra",
      metadata: { company },
    });
    await repo.insertRawItems([
      nih("11685309", "FUNCTIONAL PRECISION MEDICINE AND RESPONSE ASSAYS", "Develop functional precision medicine assays measuring tumor response to therapy using machine learning on cloud labs data."),
      nih("11467593", "Partnering for Precision Medicine: A Collaborative Services Center for the All of Us Program", "Services center supporting precision medicine research participants, data performance and labs."),
      job("j1", "Staff AI Engineer - Grafana AI/ML | Germany | Remote", "Grafana Labs"),
      job("j2", "Staff AI Engineer - Grafana AI/ML | Spain | Remote", "Grafana Labs"),
      job("j3", "Staff AI Engineer - Grafana AI/ML | United Kingdom | Remote", "Grafana Labs"),
      job("j4", "Sales Manager (m/w/d) Cloud & DevOps – Remote", "Stackmeister Gmbh", "arbeitnow_jobs"),
      job("j5", "Account Executive (m/w/d) Cloud & DevOps – Remote", "Stackmeister Gmbh", "arbeitnow_jobs"),
      ...BACKGROUND,
    ]);
    await extractSignals(repo, createLlmClient({ ...loadConfig(), llmProvider: "none" }));
    await triangulateSignals(repo);

    for (const { cluster, atoms } of await clusterSources(repo)) {
      const hasNih = atoms.some((a) => a.source === "nih_reporter");
      const hasGrafana = atoms.some((a) => /grafana/i.test(a.summary));
      expect(hasNih && hasGrafana, `cluster "${cluster.title}" merged NIH + Grafana`).toBe(false);
      // A passing mention in job ads must not hijack the cluster title
      expect(cluster.title).not.toMatch(/Salesforce/);
    }
  });

  it("does not merge Blender forum posts with Rust repos", async () => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems(BACKGROUND);
    await extractSignals(repo, createLlmClient({ ...loadConfig(), llmProvider: "none" }));
    await triangulateSignals(repo);
    for (const { atoms } of await clusterSources(repo)) {
      const hasBlender = atoms.some((a) => /blender/i.test(a.summary));
      const hasRust = atoms.some((a) => /rust/i.test(a.summary));
      expect(hasBlender && hasRust).toBe(false);
    }
  });

  // This mix used to score 80+: variety of sources was mistaken for demand
  it("quarantines two complaints joined to a job ad and a regulation, and says what is missing", async () => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    const complaint = (externalId: string, title: string, body: string): RawItemInput => ({
      source: "reddit_arctic_shift",
      externalId,
      pillar: "1_direct_pain",
      defaultVectors: ["pain_friction"],
      title,
      body,
      url: `https://reddit.com/${externalId}`,
      industryHint: "Fintech, Tax & Accounting",
    });
    await repo.insertRawItems([
      complaint("q1", "QuickBooks raised prices again and invoice reconciliation is a nightmare", "Paying too much for QuickBooks and still doing manual invoice reconciliation in Excel every week."),
      complaint("q4", "Invoice reconciliation in QuickBooks is broken", "We cannot trust the invoice reconciliation in QuickBooks, so we repeat it in Excel every month."),
      {
        source: "ats_job_boards",
        externalId: "q2",
        pillar: "5_hiring_freelance",
        defaultVectors: ["willingness_to_pay"],
        title: "[Hiring | Ramp | $150k] QuickBooks Invoice Reconciliation Automation Specialist",
        body: "Automate SMB invoice reconciliation workflows and QuickBooks accounting integrations.",
        url: "https://jobs.example.com/q2",
        industryHint: "Fintech, Tax & Accounting",
      },
      {
        source: "federal_register",
        externalId: "q3",
        pillar: "6_regulatory_legal",
        defaultVectors: ["timing_trigger"],
        title: "[Rule | Treasury] Mandatory E-Invoicing Audit Trail for invoice reconciliation",
        body: "New rule requires automated digital invoice reconciliation audit trails for SMB accounting.",
        url: "https://federalregister.gov/q3",
        industryHint: "Legal, GovCon & Compliance",
      },
      ...BACKGROUND,
    ]);
    const config = { ...loadConfig(), llmProvider: "none" as const, serperApiKey: undefined };
    const llm = createLlmClient(config);
    await extractSignals(repo, llm);
    await triangulateSignals(repo);
    const result = await synthesizeOpportunitiesDetailed(config, repo, llm);
    expect(result.opportunities).toEqual([]);
    const [lead] = await repo.listOpportunities({ status: "quarantined" });
    expect((await clusterSources(repo))[0].atoms.map((a) => a.source).sort()).toEqual(["ats_job_boards", "federal_register", "reddit_arctic_shift", "reddit_arctic_shift"]);
    expect(lead.title).toMatch(/^QuickBooks: /);
    expect(lead.quarantineReason).toMatch(/^Not enough evidence: Only 2 of 3 different people/);
  });
});
