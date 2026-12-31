import { afterEach, describe, expect, it, vi } from "vitest";
import { createLlmClient } from "../src/llm/provider.js";
import { extractSignals } from "../src/pipeline/extractor.js";
import { synthesizeOpportunities } from "../src/pipeline/synthesizer.js";
import { triangulateSignals } from "../src/pipeline/triangulator.js";
import { parseXmlFeed } from "../src/utils/http.js";
import { jsonResponse, marketProduct, memoryRepo, offlineConfig, plainReviews } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

describe("Signal Radar core pipeline", () => {
  it("turns reviews of a paid product into a lead with numbered evidence, without any model", async () => {
    const repo = memoryRepo();
    const config = { ...offlineConfig(), serperApiKey: undefined };
    const llm = createLlmClient(config);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}))); // the marketplace search finds nothing

    const items = plainReviews();
    expect(await repo.insertRawItems([...items, { ...items[0], title: "The same review again" }])).toBe(4);
    await repo.saveMarketProducts([marketProduct()]);

    const extracted = await extractSignals(repo, llm);
    expect(extracted).toMatchObject({ processed: 4, extracted: 4, mode: "heuristic" });

    const [theme] = await triangulateSignals(repo);
    expect(theme.atomCount).toBe(4);

    const [lead] = await synthesizeOpportunities(config, repo, llm);
    expect(lead).toMatchObject({ status: "active", synthesisMode: "dossier_pack", businessType: "Lead, no idea yet" });
    // Whether these people share a problem that an outsider can solve is left to the reader
    expect(lead.evidence).toMatchObject({ voices: 4, moneyLevel: 5, passed: false });
    expect(lead.evidence!.gates.filter((g) => !g.passed)).toEqual([expect.objectContaining({ id: "coherent", unchecked: true })]);
    expect(lead.evidenceLinks.filter((l) => l.title.startsWith("[E"))).toHaveLength(4);
    expect(lead.promptPack).toContain("# Evidence pack: ");
    expect(lead.promptPack).toContain("- Not checked: Grouped by similar wording");
  });

  it("parses RSS 2.0 and Atom XML feeds cleanly", () => {
    const rss = `<rss><channel><item><title><![CDATA[Price Hike Alert &amp; Backlash]]></title><link>https://example.com/1</link><guid>g1</guid><dc:creator><![CDATA[Kim L]]></dc:creator><description>Vendors hike pricing.</description><ht:approx_traffic>50,000+</ht:approx_traffic></item></channel></rss>`;
    const rssItems = parseXmlFeed(rss);
    expect(rssItems).toHaveLength(1);
    expect(rssItems[0]).toMatchObject({ title: "Price Hike Alert & Backlash", author: "Kim L" });
    expect(rssItems[0].extra?.approxTraffic).toBe("50,000+");

    const atom = `<feed><entry><id>e1</id><title>New Launch</title><link rel="alternate" href="https://example.com/a"/><summary>Summary text</summary></entry></feed>`;
    const atomItems = parseXmlFeed(atom);
    expect(atomItems).toHaveLength(1);
    expect(atomItems[0].link).toBe("https://example.com/a");
  });
});
