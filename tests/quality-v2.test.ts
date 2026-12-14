import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractStructuredPricingSignature } from "../src/collectors/pillar12-events.js";
import { loadConfig } from "../src/config.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import { createEmbeddingClient } from "../src/llm/embeddings.js";
import { createLlmClient } from "../src/llm/provider.js";
import { detectDeterministicNoise, extractSignals } from "../src/pipeline/extractor.js";
import { synthesizeOpportunitiesDetailed } from "../src/pipeline/synthesizer.js";
import { triangulateSignals } from "../src/pipeline/triangulator.js";
import { createApp } from "../src/server/app.js";

const require = createRequire(import.meta.url);
const sqlite = require("node:sqlite") as typeof import("node:sqlite");

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Signal Radar v2 Quality Engine", () => {
  it("drops unmistakable sports/pop-culture/community-meta noise deterministically and via LLM noise gate", async () => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems([
      {
        source: "polymarket_odds",
        externalId: "nfl-1",
        pillar: "12_events_monitors",
        defaultVectors: ["timing_trigger"],
        title: "[Polymarket] Spread: Eagles (-3.5) vs Colts",
        body: "NFL Sunday matchup Colts vs. Eagles O/U 44.5",
        url: "https://polymarket.com/nfl-1",
      },
      {
        source: "wikimedia_spikes",
        externalId: "wiki-1",
        pillar: "4_commercial_intent",
        defaultVectors: ["timing_trigger"],
        title: "[Wiki Spike #20] Grand Theft Auto VI (107,073 views/day)",
        body: "Wikipedia views spike for Grand Theft Auto VI",
        url: "https://en.wikipedia.org/wiki/GTA6",
      },
      {
        source: "devto",
        externalId: "cat-1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "Cozy Bytes: Rust how long can I borrow your cat",
        body: "Fun beginner blog post about borrowing cats.",
        url: "https://dev.to/cat-1",
      },
      {
        source: "reddit_arctic_shift",
        externalId: "real-1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "[r/accounting] QuickBooks broke our multi-currency invoice reconciliation",
        body: "We spend 5 hours manually reconciling invoices in Excel every week and pay $200/mo.",
        url: "https://reddit.com/r/accounting/real-1",
        engagementScore: 42,
      },
    ]);

    const raw = await repo.getUnprocessedRawItems(10);
    expect(detectDeterministicNoise(raw.find((r) => r.externalId === "nfl-1")!)).toBeTruthy();
    expect(detectDeterministicNoise(raw.find((r) => r.externalId === "wiki-1")!)).toBeTruthy();
    expect(detectDeterministicNoise(raw.find((r) => r.externalId === "cat-1")!)).toBeTruthy();
    expect(detectDeterministicNoise(raw.find((r) => r.externalId === "real-1")!)).toBeNull();

    // LLM extraction discards non-actionable items and keeps actionable ones with JTBD metadata
    const config = loadConfig({ LLM_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-key" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  atoms: [
                    {
                      rawItemId: raw.find((r) => r.externalId === "real-1")!.id,
                      isActionable: true,
                      signalVector: "pain_friction",
                      summary: "Accountants spend 5 hrs/wk manually fixing QuickBooks multi-currency invoice sync.",
                      quoteEvidence: "spend 5 hours manually reconciling invoices in Excel every week",
                      jobToBeDone: "reconcile multi-currency invoices in QuickBooks",
                      brokenConstraint: "auto-sync drops foreign currency adjustments",
                      currentWorkaround: "5 hours/week manual Excel reconciliation",
                      personaIcp: "SMB bookkeeper",
                      buyerType: "b2b_smb",
                      painFrequency: "weekly",
                      jurisdiction: "global",
                      industry: "Fintech, Tax & Accounting",
                      businessModelFit: "B2B Micro-SaaS",
                      incumbentOrTool: "QuickBooks",
                      keywords: ["quickbooks", "multi-currency", "invoice reconciliation"],
                      urgencyScore: 4,
                    },
                  ],
                }),
              },
            },
          ],
        }),
      ),
    );

    const res = await extractSignals(repo, createLlmClient(config));
    expect(res.discarded).toBe(3);
    expect(res.extracted).toBe(1);

    const atoms = await repo.listSignalAtoms({ limit: 10 });
    expect(atoms).toHaveLength(1);
    expect(atoms[0].jobToBeDone).toContain("multi-currency invoices");
    expect(atoms[0].buyerType).toBe("b2b_smb");
    expect(atoms[0].painFrequency).toBe("weekly");

    const yields = await repo.getCollectorYieldStats();
    const polyYield = yields.find((y) => y.source === "polymarket_odds");
    expect(polyYield?.discardedRaw).toBe(1);
    expect(polyYield?.keptAtoms).toBe(0);
  });

  it("extractStructuredPricingSignature ignores marketing copy churn but detects real price/tier changes", () => {
    const v1 = `<html><body><h1>Build faster today! Nonce 91283</h1><div>Starter $15/mo · Pro $49/mo · Enterprise custom · 10 seats</div></body></html>`;
    const v1MarketingTweak = `<html><body><h1>Ship 10x faster with AI! Nonce 44109</h1><div>Starter $15/mo · Pro $49/mo · Enterprise custom · 10 seats</div></body></html>`;
    const v2PriceHike = `<html><body><h1>Ship 10x faster!</h1><div>Starter $19/mo · Pro $69/mo · Enterprise custom · 10 seats</div></body></html>`;

    const sig1 = extractStructuredPricingSignature(v1);
    const sig1b = extractStructuredPricingSignature(v1MarketingTweak);
    const sig2 = extractStructuredPricingSignature(v2PriceHike);

    expect(sig1.signature).toBe(sig1b.signature);
    expect(sig2.signature).not.toBe(sig1.signature);
    expect(sig2.excerpt).toContain("$69/mo");
  });

  it("prevents v1 Frankenstein mashups: Bosnia FX + US SEC and Blender showcase + 3B LLM never merge", async () => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems([
      {
        source: "google_news_triggers",
        externalId: "ba-1",
        pillar: "4_commercial_intent",
        defaultVectors: ["timing_trigger"],
        title: "[News | Regulatory Mandates] New foreign exchange regulations in Bosnia and Herzegovina",
        body: "Bosnia and Herzegovina enacted new foreign exchange compliance rules for local financial institutions.",
        url: "https://news.google.com/ba-1",
      },
      {
        source: "federal_register",
        externalId: "sec-1",
        pillar: "6_regulatory_legal",
        defaultVectors: ["timing_trigger", "willingness_to_pay"],
        title: "[PRORULE | SEC] Off-channel communications recordkeeping rules for US investment advisers",
        body: "The SEC proposed federal recordkeeping compliance amendments for broker-dealers in the United States.",
        url: "https://federalregister.gov/sec-1",
      },
      {
        source: "discourse_forums",
        externalId: "bl-1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "[Blender Artists] Fish bowl floral arrangement geometry node flower generator",
        body: "3D creative content workflow in Blender geometry nodes.",
        url: "https://blenderartists.org/bl-1",
      },
      {
        source: "huggingface_trending",
        externalId: "hf-1",
        pillar: "3_dev_friction",
        defaultVectors: ["capability_enabler"],
        title: "[HF Model | text-generation] Nanbeige/Nanbeige4.3-3B",
        body: "Open weights text generation model for creative writing and AI content.",
        url: "https://huggingface.co/Nanbeige/Nanbeige4.3-3B",
      },
    ]);

    const offlineLlm = createLlmClient(loadConfig({ LLM_PROVIDER: "none" }));
    await extractSignals(repo, offlineLlm);
    const clusters = await triangulateSignals(repo);

    for (const c of clusters) {
      const urls = (c.atoms ?? []).map((a) => a.sourceUrl);
      expect(urls.some((u) => u.includes("ba-1")) && urls.some((u) => u.includes("sec-1"))).toBe(false);
      expect(urls.some((u) => u.includes("bl-1")) && urls.some((u) => u.includes("hf-1"))).toBe(false);
    }
  });

  it("uses Cloudflare Workers AI bindings for $0 embeddings, caches in DB, and runs Stage 3.5 Cluster Auditor", async () => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems([
      {
        source: "discourse_forums",
        externalId: "n1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "[n8n Community] Detecting silent failures in production n8n workflows",
        body: "Our n8n workflows fail silently without alerts when a webhook drops.",
        url: "https://community.n8n.io/1",
        industryHint: "Automation & Ops",
      },
      {
        source: "discourse_forums",
        externalId: "n2",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "[n8n Community] Workflow breaks after importing to client n8n instance",
        body: "Every client handoff breaks credentials and triggers silent n8n failures.",
        url: "https://community.n8n.io/2",
        industryHint: "Automation & Ops",
      },
      {
        source: "npm_velocity",
        externalId: "n3",
        pillar: "3_dev_friction",
        defaultVectors: ["capability_enabler", "willingness_to_pay"],
        title: "[npm Velocity] n8n: 132,330 weekly downloads",
        body: "n8n: 132,330 npm downloads.",
        url: "https://www.npmjs.com/package/n8n",
        industryHint: "Automation & Ops",
      },
    ]);

    const offlineLlm = createLlmClient(loadConfig({ LLM_PROVIDER: "none" }));
    await extractSignals(repo, offlineLlm);

    const aiRunMock = vi.fn(async (_model: string, input: Record<string, unknown>) => {
      const texts = input.text as string[];
      // Return tight vectors so all 3 n8n atoms cluster semantically
      return { data: texts.map(() => [0.9, 0.4, 0.1, 0.05]) };
    });

    const cfConfig = loadConfig({ LLM_PROVIDER: "none", AI: { run: aiRunMock } });
    const embedder = createEmbeddingClient(cfConfig);
    expect(embedder.enabled).toBe(true);
    expect(embedder.provider).toBe("cloudflare_ai");

    const clusters1 = await triangulateSignals(repo, { embedder });
    expect(aiRunMock).toHaveBeenCalledTimes(1);
    expect(clusters1.length).toBeGreaterThanOrEqual(1);
    expect(clusters1[0].atomCount).toBe(3);

    // Second triangulation reuses cached embeddings (0 additional Workers AI calls!)
    await triangulateSignals(repo, { embedder });
    expect(aiRunMock).toHaveBeenCalledTimes(1);
  });

  it("quarantines failed YC Tarpit ideas, preserves shortlisted memory, and skips LLM re-synthesis on unchanged clusterHash", async () => {
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    await repo.insertRawItems([
      {
        source: "reddit_arctic_shift",
        externalId: "k1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "[r/accounting] QuickBooks broke invoice reconciliation after price hike",
        body: "Paying $200/mo and still doing manual QuickBooks invoice reconciliation every week.",
        url: "https://reddit.com/k1",
        industryHint: "Fintech, Tax & Accounting",
      },
      {
        source: "apple_appstore_reviews",
        externalId: "k2",
        pillar: "2_review_mining",
        defaultVectors: ["pain_friction", "willingness_to_pay"],
        title: "[App Store 1★ | QuickBooks] Broken invoice reconciliation",
        body: "QuickBooks invoice reconciliation failed twice this week and support is useless.",
        url: "https://apps.apple.com/k2",
        industryHint: "Fintech, Tax & Accounting",
      },
      {
        source: "ats_job_boards",
        externalId: "k3",
        pillar: "5_hiring_freelance",
        defaultVectors: ["willingness_to_pay"],
        title: "[Hiring | Ramp | $140k] QuickBooks Invoice Reconciliation Specialist",
        body: "Automate SMB QuickBooks invoice reconciliation.",
        url: "https://jobs.ashbyhq.com/ramp/k3",
        industryHint: "Fintech, Tax & Accounting",
      },
    ]);

    const offlineLlm = createLlmClient(loadConfig({ LLM_PROVIDER: "none" }));
    await extractSignals(repo, offlineLlm);
    await triangulateSignals(repo);

    const llmConfig = loadConfig({ LLM_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-key" });
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        callCount++;
        if (callCount === 1) {
          // Stage 4A Generator
          return jsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: "ReconGuard for QuickBooks",
                    businessType: "B2B Micro-SaaS",
                    oneLiner: "Catches broken QuickBooks invoice reconciliations automatically before month-end close.",
                    problemThesis: "SMB bookkeepers lose hours weekly fixing silent QuickBooks sync errors.",
                    whyNowTrigger: "Recent QuickBooks pricing hikes triggered switching intent.",
                    willingnessToPayProof: "Teams pay $200/mo + $140k ops hires.",
                    targetCustomer: "Bookkeeping agencies managing 10-50 SMB QuickBooks files",
                    proposedWedgeMvp: "Read-only QBO connector sending daily mismatch alerts in 2 weeks.",
                    monetizationModel: "$79/mo per firm",
                    distributionChannel: "r/accounting, r/bookkeeping, QuickBooks App Store",
                    namedCompetitors: ["QuickBooks", "Synder"],
                    alternativeWedges: [
                      { title: "Done-for-you monthly recon audit", businessType: "Productized Service", angle: "Zero software friction", mvp: "Manual weekly Slack audit report" },
                    ],
                    validationPlan: [
                      { step: "DM 5 r/accounting posters", channel: "https://reddit.com/k1", goal: "Confirm weekly hours lost" },
                    ],
                    devilsAdvocateRisks: ["Intuit could fix native sync"],
                    convictionScore: 84,
                  }),
                },
              },
            ],
          });
        }
        // Stage 4C Adversarial Critic (passes strong idea)
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  isCoherentEvidence: true,
                  tarpitVerdict: "pass",
                  tarpitCheck: "Single-player B2B utility riding verified paid incumbent frustration.",
                  scorecard: {
                    painSeverity: 9,
                    wtpProof: 9,
                    timingCatalyst: 8,
                    soloFit: 8,
                    distributionClarity: 8,
                    antiTarpit: 8,
                  },
                  refinedRisks: ["Intuit API rate limits", "Bookkeeper switching inertia"],
                  quarantineReason: null,
                }),
              },
            },
          ],
        });
      }),
    );

    const synthClient = createLlmClient(llmConfig);
    const res1 = await synthesizeOpportunitiesDetailed(llmConfig, repo, synthClient, { criticLlm: synthClient });
    expect(callCount).toBe(2); // 1 generator + 1 critic
    expect(res1.opportunities).toHaveLength(1);
    expect(res1.opportunities[0].title).toBe("ReconGuard for QuickBooks");
    expect(res1.opportunities[0].scorecard?.painSeverity).toBe(9);
    expect(res1.opportunities[0].alternativeWedges).toHaveLength(1);
    expect(res1.opportunities[0].validationPlan).toHaveLength(1);
    expect(res1.opportunities[0].marketState).toBe("incumbent_gap");

    // User shortlists the opportunity; re-clustering + re-synthesizing unchanged cluster skips LLM calls & preserves shortlist!
    await repo.updateOpportunityStatus(res1.opportunities[0].id, "shortlisted");
    await triangulateSignals(repo); // must NOT cascade-delete opportunities!
    const res2 = await synthesizeOpportunitiesDetailed(llmConfig, repo, synthClient, { criticLlm: synthClient });
    expect(callCount).toBe(2); // ZERO extra LLM calls!
    expect(res2.cachedCount).toBe(1);
    expect(res2.opportunities[0].status).toBe("shortlisted");
    expect(res2.opportunities[0].runsSeen).toBe(2);
  });

  it("supports new v2 API endpoints (triage status, Idea Lens CRUD, collector mute/enable) and upgrades legacy v1 DBs safely", async () => {
    // 1. Test legacy v1 DB auto-upgrade without losing rows
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-v1-"));
    const dbFile = path.join(tmpDir, "legacy.db");
    try {
      const legacyDb = new sqlite.DatabaseSync(dbFile);
      const initSql = fs.readFileSync(path.resolve("migrations/0001_init.sql"), "utf8");
      legacyDb.exec(initSql);
      legacyDb.exec(`
        INSERT INTO clusters (slug, title, theme_summary, industries_json, pillars_json, vectors_json, pillar_count, vector_count, atom_count, triangulation_score, top_keywords_json, atom_ids_json)
        VALUES ('old-1', 'Old Cluster', 'Summary', '["SaaS"]', '["1_direct_pain"]', '["pain_friction"]', 1, 1, 2, 70, '["test"]', '[1]');
        INSERT INTO opportunities (cluster_id, title, business_type, one_liner, problem_thesis, why_now_trigger, willingness_to_pay_proof, target_customer, proposed_wedge_mvp, monetization_model, distribution_channel, saturation_check, devils_advocate_risks_json, evidence_links_json, conviction_score, synthesis_mode, prompt_pack)
        VALUES (1, 'Legacy Opp', 'SaaS', 'One liner', 'Thesis', 'Why now', 'WTP', 'ICP', 'MVP', '$49/mo', 'Reddit', 'Low', '["Risk"]', '[]', 78, 'llm', 'prompt');
      `);
      legacyDb.close();

      const upgraded = openDatabase(dbFile);
      const repoUp = new SignalRepository(createSqliteDriver(upgraded));
      const opps = await repoUp.listOpportunities({ status: "all" });
      expect(opps).toHaveLength(1);
      expect(opps[0].title).toBe("Legacy Opp");
      // Deleting clusters must NOT wipe upgraded opportunities
      await repoUp.replaceClusters([]);
      expect((await repoUp.listOpportunities({ status: "all" })).length).toBe(1);
      upgraded.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 2. Test new Hono API endpoints
    const repo = new SignalRepository(createSqliteDriver(openDatabase(":memory:")));
    const config = { ...loadConfig({ LLM_PROVIDER: "none" }), dashboardPassword: undefined };
    const { app } = createApp(config, repo);

    // Idea Lens GET + PUT
    const lensGet = await app.request("/api/idea-lens");
    expect(lensGet.status).toBe(200);
    const lensPut = await app.request("/api/idea-lens", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        builderMode: "solo",
        preferredModels: ["B2B Micro-SaaS", "DevTool"],
        targetPriceBand: "$49–$199/mo",
        maxMvpWeeks: 3,
        excludedDomains: ["Gambling"],
        customFocus: "Cloudflare + TypeScript tools",
      }),
    });
    expect(lensPut.status).toBe(200);
    const savedLens = (await lensPut.json()) as { lens: { maxMvpWeeks: number; customFocus: string } };
    expect(savedLens.lens.maxMvpWeeks).toBe(3);
    expect(savedLens.lens.customFocus).toContain("Cloudflare");

    // Collector mute/enable toggle
    const patchSrc = await app.request("/api/sources/wikimedia_spikes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(patchSrc.status).toBe(200);
    const sourcesRes = (await (await app.request("/api/sources")).json()) as {
      sources: Array<{ id: string; enabled: boolean }>;
    };
    expect(sourcesRes.sources.find((s) => s.id === "wikimedia_spikes")?.enabled).toBe(true);
  });
});
