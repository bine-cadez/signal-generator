import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import { createLlmClient } from "../src/llm/provider.js";
import { extractSignals } from "../src/pipeline/extractor.js";
import { synthesizeOpportunities } from "../src/pipeline/synthesizer.js";
import { triangulateSignals } from "../src/pipeline/triangulator.js";
import { parseXmlFeed } from "../src/utils/http.js";

describe("Signal Radar core pipeline", () => {
  it("deduplicates raw items, extracts atoms, triangulates multi-pillar convergence, and builds dossiers at $0", async () => {
    const db = openDatabase(":memory:");
    const repo = new SignalRepository(createSqliteDriver(db));
    const config = { ...loadConfig(), llmProvider: "none" as const, serperApiKey: undefined };
    const llm = createLlmClient(config);

    // Seed converging signals across 4 independent pillars for SMB invoice/QuickBooks pain
    const inserted = await repo.insertRawItems([
      {
        source: "reddit_arctic_shift",
        externalId: "r1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "[r/accounting] QuickBooks raised prices again and invoice reconciliation is a nightmare",
        body: "We are paying way too much for QuickBooks and still doing manual invoice reconciliation in Excel every week.",
        url: "https://reddit.com/r/accounting/1",
        engagementScore: 45,
        industryHint: "Fintech, Tax & Accounting",
      },
      {
        source: "apple_appstore_reviews",
        externalId: "a1",
        pillar: "2_review_mining",
        defaultVectors: ["pain_friction", "willingness_to_pay"],
        title: "[App Store 1★ | QuickBooks Accounting] Broken invoice sync after pricing hike",
        body: "QuickBooks broke automatic invoice reconciliation and doubled our subscription cost. Looking for an alternative.",
        url: "https://apps.apple.com/us/app/id584606479",
        engagementScore: 40,
        industryHint: "Fintech, Tax & Accounting",
      },
      {
        source: "ats_job_boards",
        externalId: "j1",
        pillar: "5_hiring_freelance",
        defaultVectors: ["willingness_to_pay"],
        title: "[Hiring | Ramp | $130k-$165k] Accounting Automation & QuickBooks Reconciliation Specialist",
        body: "Hiring specialist to automate SMB invoice reconciliation workflows and ERP accounting integrations.",
        url: "https://jobs.ashbyhq.com/ramp/1",
        engagementScore: 30,
        industryHint: "Fintech, Tax & Accounting",
      },
      {
        source: "federal_register",
        externalId: "f1",
        pillar: "6_regulatory_legal",
        defaultVectors: ["timing_trigger", "willingness_to_pay"],
        title: "[Rule | Treasury] Mandatory E-Invoicing & Digital Tax Accounting Audit Trail Rule",
        body: "New federal compliance rule requires automated digital invoice audit trails for SMB accounting and tax filings.",
        url: "https://www.federalregister.gov/documents/1",
        engagementScore: 35,
        industryHint: "Fintech, Tax & Accounting",
      },
      // Duplicate check (should be ignored)
      {
        source: "reddit_arctic_shift",
        externalId: "r1",
        pillar: "1_direct_pain",
        defaultVectors: ["pain_friction"],
        title: "Duplicate should be ignored",
        body: "Duplicate",
        url: "https://reddit.com/r/accounting/1",
      },
    ]);

    expect(inserted).toBe(4);

    const extracted = await extractSignals(repo, llm);
    expect(extracted.processed).toBe(4);
    expect(extracted.extracted).toBe(4);
    expect(extracted.mode).toBe("heuristic");

    const clusters = await triangulateSignals(repo);
    expect(clusters.length).toBeGreaterThanOrEqual(1);
    const top = clusters[0];
    expect(top.pillarCount).toBeGreaterThanOrEqual(3);
    expect(top.vectorCount).toBeGreaterThanOrEqual(2);
    expect(top.triangulationScore).toBeGreaterThan(75);

    const dossiers = await synthesizeOpportunities(config, repo, llm);
    expect(dossiers.length).toBeGreaterThanOrEqual(1);
    expect(dossiers[0].synthesisMode).toBe("dossier_pack");
    expect(dossiers[0].convictionScore).toBeGreaterThanOrEqual(70);
    expect(dossiers[0].evidenceLinks.length).toBeGreaterThanOrEqual(3);
    expect(dossiers[0].promptPack).toContain("Dynamic Context Evidence Pack");
  });

  it("parses RSS 2.0 and Atom XML feeds cleanly", () => {
    const rss = `<rss><channel><item><title><![CDATA[Price Hike Alert &amp; Backlash]]></title><link>https://example.com/1</link><guid>g1</guid><description>Vendors hike pricing.</description><ht:approx_traffic>50,000+</ht:approx_traffic></item></channel></rss>`;
    const rssItems = parseXmlFeed(rss);
    expect(rssItems).toHaveLength(1);
    expect(rssItems[0].title).toBe("Price Hike Alert & Backlash");
    expect(rssItems[0].extra?.approxTraffic).toBe("50,000+");

    const atom = `<feed><entry><id>e1</id><title>New Launch</title><link rel="alternate" href="https://example.com/a"/><summary>Summary text</summary></entry></feed>`;
    const atomItems = parseXmlFeed(atom);
    expect(atomItems).toHaveLength(1);
    expect(atomItems[0].link).toBe("https://example.com/a");
  });
});
