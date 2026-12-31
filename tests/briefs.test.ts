import { afterEach, describe, expect, it, vi } from "vitest";
import { extractSignals } from "../src/pipeline/extractor.js";
import { createStageLlmClients } from "../src/llm/provider.js";
import { CONVICTION_FLOOR, limitScorecard, scorecardToConviction, synthesizeOpportunitiesDetailed } from "../src/pipeline/synthesizer.js";
import { triangulateSignals } from "../src/pipeline/triangulator.js";
import type { SignalRepository } from "../src/db/repository.js";
import type { RawItemInput } from "../src/types.js";
import { critique, daysAgo, jsonResponse, llmConfig, marketProduct, memoryRepo, offlineConfig, repoWithTheme, reviews, stubLlm, writeBriefs } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

/** Six more people with the problem of repoWithTheme(). */
async function addPeople(repo: SignalRepository) {
  await repo.insertRawItems(reviews(12).slice(6).map((r, i) => ({ ...r, externalId: `new-${i}` })));
  stubLlm();
  const { extract, synth } = createStageLlmClients(llmConfig());
  await extractSignals(repo, extract);
  await triangulateSignals(repo, { llm: extract, screenLlm: synth });
}

describe("writing briefs", () => {
  it("shows a brief that cites enough people and survives the critic", async () => {
    const repo = await repoWithTheme();
    const llm = stubLlm();
    const { result, brief } = await writeBriefs(repo);
    expect(result).toMatchObject({ mode: "llm", llmCount: 1, failedCount: 0, quarantinedCount: 0 });
    expect(brief).toMatchObject({ status: "active", synthesisMode: "llm", title: "Complete timesheet export for Jira payroll" });
    expect(brief.convictionScore).toBeGreaterThanOrEqual(CONVICTION_FLOOR);
    expect(brief.whyNowTrigger).toBe("No dated trigger in the evidence.");
    expect(brief.saturationCheck).toContain("it checks the export for missing days");
    expect(brief.evidenceLinks[0].title).toMatch(/^\[E1\] /);
    expect(llm.calls.map((c) => c.stage)).toEqual(["write", "attack"]);
    // The critic judges the evidence, not only the pitch
    expect(llm.calls[1].user).toContain("The export of timesheets skips weekend entries");
  });

  it("calls no model for a theme without enough evidence", async () => {
    const repo = await repoWithTheme(reviews(2));
    const llm = stubLlm();
    const { result, brief } = await writeBriefs(repo);
    expect(llm.calls).toHaveLength(0);
    expect(result.quarantinedCount).toBe(1);
    expect(brief).toMatchObject({ status: "quarantined", synthesisMode: "dossier_pack", proposedWedgeMvp: "Not written: this is a lead, not a product idea." });
    expect(brief.quarantineReason).toBe("Not enough evidence: Only 2 of 3 different people with a checked quote.");
  });

  // A bad idea says nothing about the problem. A problem that the evidence does not show is not proven either.
  it.each([
    ["the critic finds a fatal flaw", { attack: () => critique({ tarpitVerdict: "FAIL", quarantineReason: "Jira already ships this." }) }, "Critic: Jira already ships this.", null],
    ["the scores are too low", { attack: () => critique({ scorecard: { painSeverity: 2, wtpProof: 2, timingCatalyst: 1, soloFit: 3, distributionClarity: 2, antiTarpit: 1 } }) }, "Scores 19, below the floor of 40. The vendor could fix its export, but has not for a year.", null],
    ["the writer sees no shared problem", { write: () => ({ noIdeaKind: "no_shared_problem", noIdeaReason: "Each of them means another report." }) }, "No business idea in this evidence: Each of them means another report.", "coherent"],
    ["the writer finds that only the vendor can help", { write: () => ({ noIdeaKind: "only_vendor", noIdeaReason: "They share bad support." }) }, "No business idea in this evidence: They share bad support.", "solvable"],
    ["the brief cites too few people", { write: () => ({ title: "T", oneLiner: "O", problemThesis: "P", citations: { sharedProblem: ["E1", "E77"] } }) }, "The problem in this brief is backed by 1 of the 3 different people required.", "coherent"],
    ["the evidence is about something else", { attack: () => critique({ isCoherentEvidence: "false", tarpitCheck: "It is about payroll laws." }) }, "Critic: the evidence does not describe this problem. It is about payroll laws.", "coherent"],
  ])("quarantines with the reason when %s", async (_name, replies, reason, objection) => {
    const repo = await repoWithTheme();
    stubLlm(replies);
    const { brief } = await writeBriefs(repo);
    expect(brief.status).toBe("quarantined");
    expect(brief.quarantineReason).toBe(reason);
    expect(brief.evidence!.passed).toBe(objection === null);
    expect(brief.evidence!.objection?.gate ?? null).toBe(objection);
    // Looking at the same evidence again does not change that
    stubLlm();
    expect((await writeBriefs(repo)).brief.evidence!.passed).toBe(objection === null);
  });

  it.each([
    ["is down", () => { throw new Error("down"); }],
    ["gives no verdict", () => critique({ tarpitVerdict: "maybe" })],
    ["leaves out a score", () => critique({ scorecard: { painSeverity: 9, wtpProof: 9, timingCatalyst: 8, soloFit: 9, distributionClarity: 8 } })],
  ])("never shows a brief when the critic %s, and asks again next time", async (_name, attack) => {
    const repo = await repoWithTheme();
    stubLlm({ attack });
    const { brief, result } = await writeBriefs(repo);
    expect(result).toMatchObject({ llmCount: 0, failedCount: 1 });
    expect(brief).toMatchObject({ status: "quarantined", businessType: "Lead, no idea yet" });
    expect(brief.quarantineReason).toMatch(/^Enough evidence, but no brief yet: /);
    stubLlm();
    expect((await writeBriefs(repo)).brief).toMatchObject({ status: "active", title: "Complete timesheet export for Jira payroll" });
  });

  it("keeps a finished idea when its new version fails", async () => {
    const repo = await repoWithTheme();
    stubLlm();
    await writeBriefs(repo);
    await addPeople(repo);
    stubLlm({ attack: () => { throw new Error("down"); } });
    const { brief, result } = await writeBriefs(repo);
    expect(result).toMatchObject({ llmCount: 0, failedCount: 1 });
    expect(brief).toMatchObject({ status: "active", title: "Complete timesheet export for Jira payroll", quarantineReason: null });
    expect(brief.evidence!.voices).toBe(12);
    // So the next run writes it
    stubLlm();
    expect((await writeBriefs(repo)).result.llmCount).toBe(1);
  });

  it("leaves an idea visible that the founder restored", async () => {
    const repo = await repoWithTheme();
    stubLlm({ write: () => ({ noIdeaKind: "no_shared_problem", noIdeaReason: "Two different problems." }) });
    const { brief } = await writeBriefs(repo);
    await repo.updateOpportunityStatus(brief.id, "active");
    expect((await writeBriefs(repo)).brief.status).toBe("active");
  });

  it("retires ideas from before evidence was checked, but not again after the founder restored one", async () => {
    const repo = await repoWithTheme();
    stubLlm();
    const { brief } = await writeBriefs(repo);
    await repo.saveOpportunities([{ ...brief, opportunityKey: "cluster-1", evidence: null }]);
    expect(await repo.quarantineUngradedBriefs("Old.")).toBe(1);
    const [old] = await repo.listOpportunities({ status: "quarantined" });
    await repo.updateOpportunityStatus(old.id, "active");
    expect(await repo.quarantineUngradedBriefs("Old.")).toBe(0);
  });

  it("hides an idea while its evidence falls short, and brings it back", async () => {
    const repo = await repoWithTheme(reviews(3));
    stubLlm();
    await writeBriefs(repo);
    const [theme] = await repo.listClusters(1);
    await repo.replaceClusters([{ ...theme, atomIds: theme.atomIds.slice(1) }]);
    expect((await writeBriefs(repo)).brief).toMatchObject({ status: "quarantined", quarantineReason: "Not enough evidence: Only 2 of 3 different people with a checked quote." });
    await repo.replaceClusters([theme]);
    expect((await writeBriefs(repo)).brief).toMatchObject({ status: "active", quarantineReason: null });
  });

  it("reports a failed writer and keeps the evidence as a lead", async () => {
    const repo = await repoWithTheme();
    stubLlm({ write: () => { throw new Error("down"); } });
    const { result, brief } = await writeBriefs(repo);
    expect(result).toMatchObject({ mode: "dossier_pack", llmCount: 0, failedCount: 1 });
    expect(result.warnings[0]).toMatch(/^No brief for "/);
    expect(brief).toMatchObject({ status: "quarantined", businessType: "Lead, no idea yet" });
    expect(brief.quarantineReason).toMatch(/^Enough evidence, but no brief yet: .*The next run tries again\.$/);
  });

  it("stops at the cost limit and says so", async () => {
    const repo = await repoWithTheme();
    stubLlm();
    const { result, budget, brief } = await writeBriefs(repo, {}, { MAX_LLM_COST_PER_RUN_USD: "0.005" });
    expect(budget.used).toBe(1);
    expect(result).toMatchObject({ llmCount: 0, failedCount: 0, overBudgetCount: 1, warnings: [expect.stringContaining("MAX_LLM_COST_PER_RUN_USD")] });
    expect(brief.status).toBe("quarantined");
    expect(brief.quarantineReason).toMatch(/^Enough evidence, but no brief yet: LLM cost budget exhausted/);
  });

  it("writes a brief once and again only when the evidence has clearly grown", async () => {
    const repo = await repoWithTheme();
    const llm = stubLlm();
    await writeBriefs(repo);
    const again = await writeBriefs(repo);
    expect(again.result).toMatchObject({ cachedCount: 1, llmCount: 0 });
    expect(again.brief.runsSeen).toBe(2);
    expect(llm.calls).toHaveLength(2);

    await addPeople(repo);
    const grown = await writeBriefs(repo);
    expect(grown.result.llmCount).toBe(1);
    expect(grown.all).toHaveLength(1);
  });

  it("keeps what the founder shortlisted or dismissed", async () => {
    const repo = await repoWithTheme();
    stubLlm();
    const { brief } = await writeBriefs(repo);
    await repo.updateOpportunityStatus(brief.id, "shortlisted");
    expect((await writeBriefs(repo)).brief.status).toBe("shortlisted");
    await repo.updateOpportunityStatus(brief.id, "dismissed", "Not for me");
    expect((await writeBriefs(repo)).brief.status).toBe("dismissed");
  });

  it("spends at most four briefs per run on one marketplace and goes on with the rest next time", async () => {
    const repo = memoryRepo();
    const platform = (id: string, name: string) => marketProduct({ anchor: `platform:${id}`, marketplace: "platform", name, reviewCount: 0, unhappyCount: 0 });
    await repo.saveMarketProducts([platform("jira", "Jira"), platform("n8n", "n8n")]);
    const request = (id: string, anchor: string) => ({
      ...reviews(1)[0],
      source: "idea_boards",
      externalId: id,
      body: `We pay for this tool and still copy report ${id} by hand every week.`,
      metadata: { anchor, thread: `idea:${id}`, votes: 200, speaker: "customer" },
    });
    await repo.insertRawItems([...["A", "B", "C", "D", "E"].map((id) => request(id, "platform:jira")), request("Z", "platform:n8n")]);
    const { extract, synth } = createStageLlmClients(llmConfig());
    stubLlm({ group: () => ({ problems: [] }) });
    await extractSignals(repo, extract);
    await triangulateSignals(repo, { llm: extract, screenLlm: synth });

    const llm = stubLlm();
    const { result, all } = await writeBriefs(repo);
    expect(result.briefsByMarket).toEqual({ atlassian: 4, "platform:n8n": 1 });
    expect(all.filter((o) => /already looked at enough problems in this market/.test(o.quarantineReason ?? ""))).toHaveLength(1);
    // A durable run writes in several steps, which share the limit
    await writeBriefs(repo, { briefsByMarket: result.briefsByMarket });
    expect(llm.count("write")).toBe(5);
    await writeBriefs(repo);
    expect(llm.count("write")).toBe(6);
  });

  it("stores each brief at once, so a repeated step does not pay for it again", async () => {
    const repo = memoryRepo();
    await repo.saveMarketProducts([marketProduct(), marketProduct({ anchor: "wporg:forms", name: "Forms" })]);
    const other = reviews(6, { body: "Every form loses its uploads after an update.", metadata: { anchor: "wporg:forms", speaker: "customer", appName: "Forms" } });
    await repo.insertRawItems([...reviews(6), ...other.map((r, i) => ({ ...r, externalId: `form-${i}`, publishedAt: daysAgo(i) }))]);
    const byProblem = (user: string) =>
      ["export", "form loses"].map((word) => ({ problem: `Trouble with the ${word}`, ids: user.split("\n").filter((l) => new RegExp(word, "i").test(l)).map((l) => Number(l.split(" ")[0])) }));
    stubLlm({ group: (user) => ({ problems: byProblem(user) }) });
    const { extract, synth } = createStageLlmClients(llmConfig());
    await extractSignals(repo, extract);
    await triangulateSignals(repo, { llm: extract, screenLlm: synth });

    const llm = stubLlm();
    const save = repo.saveOpportunities.bind(repo);
    vi.spyOn(repo, "saveOpportunities").mockImplementationOnce(() => Promise.reject(new Error("database is locked"))).mockImplementation(save);
    await expect(writeBriefs(repo)).rejects.toThrow("database is locked");
    expect(await repo.listOpportunities({ status: "all" })).toHaveLength(1);
    const { result, all } = await writeBriefs(repo);
    expect(result).toMatchObject({ llmCount: 1, cachedCount: 1 });
    expect(all).toHaveLength(2);
    expect(llm.count("write")).toBe(3);
  });

  it("offers a lead instead of an idea when no model is configured", async () => {
    const repo = await repoWithTheme();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 404)));
    const config = offlineConfig();
    const { synth } = createStageLlmClients(config);
    const { opportunities, mode } = await synthesizeOpportunitiesDetailed(config, repo, synth);
    expect(mode).toBe("dossier_pack");
    expect(opportunities[0]).toMatchObject({ status: "active", businessType: "Lead, no idea yet", scorecard: null });
    expect(opportunities[0].promptPack).toContain("# Evidence pack: ");
    expect(opportunities[0].convictionScore).toBe(opportunities[0].evidence!.score);
  });
});

describe("competing products", () => {
  const search = (paymentAmount: number) => (url: string) => {
    if (url.includes("/addons?")) return jsonResponse({ _embedded: { addons: [{ key: "rival" }] } });
    if (url.endsWith("/addons/rival/pricing/cloud/live")) {
      const price = (unitCount: number, monthsValid: number, amount: number) => ({ unitCount, monthsValid, amount });
      return jsonResponse({ items: [price(10, 1, paymentAmount), price(10, 12, paymentAmount * 10), price(100, 12, paymentAmount * 150)] });
    }
    if (url.endsWith("/addons/rival")) {
      return jsonResponse({ name: "Rival Export", tagLine: "Exports every hour", _links: { alternate: { href: "/apps/9/rival" } }, _embedded: { reviews: { averageStars: 4.5, count: 60 }, distribution: { totalInstalls: 2000 } } });
    }
    return undefined;
  };

  it("lets a paid rival that the critic confirms count as proof that people pay", async () => {
    const repo = await repoWithTheme(reviews(6), marketProduct({ pricing: "freemium" }));
    const llm = stubLlm({ attack: () => critique({ sameJob: ["M1", "M9"], tarpitCheck: "A rival exists." }) }, search(12));
    const { brief } = await writeBriefs(repo);
    expect(llm.calls[0].user).toContain('[M1] Rival Export (atlassian): from 12 USD per month for the smallest team, 1,800 USD per year for 100 users, no free plan; 4.5 stars from 60 reviews; 2,000 installs\n     In their words: "Exports every hour"');
    expect(brief.evidence?.moneyLevel).toBe(5);
    expect(brief.scorecard?.wtpProof).toBe(9);
    expect(brief.namedCompetitors?.[0]).toBe("Rival Export");
    expect(brief.willingnessToPayProof).toContain("Rival Export");

    // A run in which nothing changes keeps what the critic found out
    const again = (await writeBriefs(repo)).brief;
    expect(again.runsSeen).toBe(2);
    expect(again.evidence).toEqual(brief.evidence);
    expect(again.convictionScore).toBe(brief.convictionScore);
  });

  it("does not trust a word match that the critic did not confirm", async () => {
    const repo = await repoWithTheme(reviews(6), marketProduct({ pricing: "freemium" }));
    stubLlm({ attack: () => critique({ sameJob: [], tarpitVerdict: "pass" }) }, search(12));
    const { brief } = await writeBriefs(repo);
    expect(brief.evidence?.moneyLevel).toBe(3);
    expect(brief.scorecard?.wtpProof).toBe(6);
    expect(brief.namedCompetitors).not.toContain("Rival Export");
  });
});

describe("scoring", () => {
  const perfect = { painSeverity: 10, wtpProof: 10, timingCatalyst: 10, soloFit: 10, distributionClarity: 10, antiTarpit: 10 };

  it("lets evidence limit what the critic may award", () => {
    expect(limitScorecard(perfect, { voices: 3, votes: 0, moneyLevel: 3 }, false)).toEqual({ ...perfect, painSeverity: 7, wtpProof: 6, timingCatalyst: 4 });
    expect(limitScorecard(perfect, { voices: 1, votes: 100, moneyLevel: 5 }, true)).toEqual(perfect);
    expect(limitScorecard({ painSeverity: Number.NaN }, { voices: 9, votes: 0, moneyLevel: 5 }, true).painSeverity).toBe(0);
  });

  it("weighs pain and payment most", () => {
    const none = { painSeverity: 0, wtpProof: 0, timingCatalyst: 0, soloFit: 0, distributionClarity: 0, antiTarpit: 0 };
    expect(scorecardToConviction(perfect)).toBe(100);
    expect(scorecardToConviction({ ...none, painSeverity: 10 })).toBeGreaterThan(scorecardToConviction({ ...none, soloFit: 10 }));
  });
});
