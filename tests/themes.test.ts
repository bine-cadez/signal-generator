import { afterEach, describe, expect, it, vi } from "vitest";
import type { KnownProblem, SignalRepository } from "../src/db/repository.js";
import { createStageLlmClients } from "../src/llm/provider.js";
import { extractSignals } from "../src/pipeline/extractor.js";
import { identifyProblems, problemKey } from "../src/pipeline/identity.js";
import { listProvenProblems } from "../src/pipeline/problems.js";
import { triangulateSignals, type TriangulateOptions } from "../src/pipeline/triangulator.js";
import type { RawItemInput } from "../src/types.js";
import { DAY, daysAgo, llmConfig, marketProduct, memoryRepo, repoWithTheme, reviews, stubLlm, writeBriefs } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

async function readyRepo(items: RawItemInput[]): Promise<SignalRepository> {
  const repo = memoryRepo();
  await repo.saveMarketProducts([marketProduct(), marketProduct({ anchor: "platform:jira", name: "Jira", marketplace: "platform", reviewCount: 0, unhappyCount: 0 })]);
  await read(repo, items);
  return repo;
}

async function read(repo: SignalRepository, items: RawItemInput[]) {
  await repo.insertRawItems(items);
  stubLlm();
  await extractSignals(repo, createStageLlmClients(llmConfig()).extract);
}

async function group(repo: SignalRepository, options: TriangulateOptions = {}) {
  const { extract, synth } = createStageLlmClients(llmConfig());
  await triangulateSignals(repo, { llm: extract, screenLlm: synth, ...options });
  return repo.listClusters(50, true);
}

const idsIn = (user: string) => [...user.matchAll(/^(\d+) \|/gm)].map((m) => Number(m[1]));

const request = (votes: number, fields: Partial<RawItemInput> = {}): RawItemInput => ({
  source: "idea_boards",
  externalId: "JRACLOUD-1",
  pillar: "1_direct_pain",
  defaultVectors: ["pain_friction"],
  title: `[Jira request, ${votes} votes] Bulk archive issues`,
  body: "We cannot archive more than one issue at a time in Jira.",
  url: "https://jira.atlassian.com/browse/JRACLOUD-1",
  author: "Kim",
  publishedAt: daysAgo(2),
  metadata: { anchor: "platform:jira", thread: "idea:JRACLOUD-1", votes, speaker: "customer", requestNote: "open since 2024-10" },
  ...fields,
});

describe("grouping by problem", () => {
  it("makes one theme from people with the same problem and leaves the others out", async () => {
    const repo = await readyRepo([...reviews(4), ...reviews(1, { externalId: "other", author: "Lee", body: "The dark mode is missing and the colours hurt my eyes." })]);
    const odd = (await repo.listSignalAtoms({ limit: 20 })).find((a) => /dark mode/.test(a.quoteEvidence))!;
    stubLlm({ group: (user) => ({ problems: [{ problem: "The timesheet export leaves out weekend entries.", ids: idsIn(user).filter((id) => id !== odd.id) }] }) });

    const themes = await group(repo);
    expect(themes).toHaveLength(1);
    expect(themes[0]).toMatchObject({ title: "Timesheets for Jira: The timesheet export leaves out weekend entries", atomCount: 4 });
  });

  it("ignores invented ids, ids used twice and groups of one person", async () => {
    const repo = await readyRepo([...reviews(3), ...reviews(3, { author: "Same Person" }).map((r, i) => ({ ...r, externalId: `same-${i}` }))]);
    const atoms = await repo.listSignalAtoms({ limit: 20 });
    const samePerson = atoms.filter((a) => a.evidence!.voice === atoms.find((x) => atoms.filter((y) => y.evidence!.voice === x.evidence!.voice).length === 3)!.evidence!.voice).map((a) => a.id);
    const others = atoms.map((a) => a.id).filter((id) => !samePerson.includes(id));
    stubLlm({
      group: () => ({
        problems: [
          { problem: "Export misses weekends", ids: [...others, others[0], 99_999] },
          { problem: "The same problem again", ids: others },
          { problem: "One person complaining three times", ids: samePerson },
        ],
      }),
    });
    const themes = await group(repo);
    expect(themes.map((t) => [t.title, t.atomCount])).toEqual([["Timesheets for Jira: Export misses weekends", 3]]);
  });

  it("lets a request with votes stand alone, but not a single complaint", async () => {
    const repo = await readyRepo([request(298), ...reviews(1)]);
    stubLlm({ group: () => ({ problems: [] }) });
    const themes = await group(repo);
    expect(themes).toHaveLength(1);
    expect(themes[0].atoms![0].evidence).toMatchObject({ votes: 298, thread: "idea:JRACLOUD-1", requestNote: "open since 2024-10" });
  });

  it("shows a thread to the model as one line and adds only its own sales pitches as context", async () => {
    const thread = { anchor: "platform:jira", thread: "idea:JRACLOUD-1" };
    const repo = await readyRepo([
      request(298),
      request(0, { externalId: "JRACLOUD-1:2", author: "Lee", body: "I have to archive two hundred issues by hand every month.", metadata: thread }),
      request(0, { externalId: "JRACLOUD-1:3", author: "Vendor", body: "Disclosure: I work for ArchiveCo. Our app archives by JQL.", metadata: { ...thread, speaker: "vendor" } }),
      request(0, { externalId: "JRACLOUD-2:1", author: "Seller", body: "Disclosure: I work for BoardCo. Our app adds boards to Jira.", metadata: { ...thread, thread: "idea:JRACLOUD-2", speaker: "vendor" } }),
    ]);
    const { calls } = stubLlm({ group: () => ({ problems: [] }) });
    const [theme] = await group(repo);
    const lines = calls.find((c) => c.stage === "group")!.user.split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("(298 votes, 2 people)");
    expect(theme.atoms!.map((a) => a.evidence!.kind).sort()).toEqual(["complaint", "context", "request"]);
    expect(theme.atoms!.find((a) => a.evidence!.kind === "context")!.summary).toContain("ArchiveCo");
  });

  it("keeps room for other markets when one idea board is very busy", async () => {
    const busy = Array.from({ length: 23 }, (_, i) =>
      request(500 - i, { externalId: `JRACLOUD-${i}`, metadata: { anchor: i % 2 ? "platform:jira" : "platform:confluence", thread: `idea:JRACLOUD-${i}`, votes: 500 - i, speaker: "customer" } }),
    );
    const small = request(30, { externalId: "n8n-1", metadata: { anchor: "platform:n8n", thread: "idea:n8n-1", votes: 30, speaker: "customer" } });
    const repo = await readyRepo([...busy, small]);
    stubLlm({ group: () => ({ problems: [] }) });
    const threads = (await group(repo)).map((t) => t.atoms![0].evidence!.thread);
    expect(threads.filter((t) => t!.startsWith("idea:JRACLOUD"))).toHaveLength(20);
    expect(threads).toContain("idea:n8n-1");
  });

  it("falls back to similar wording when the model fails, and says so", async () => {
    const repo = await readyRepo(reviews(6));
    stubLlm({ group: () => { throw new Error("upstream down"); } });
    const warnings: string[] = [];
    const themes = await group(repo, { onWarning: (m) => warnings.push(m) });
    expect(warnings[0]).toContain("6 of 6 statements were grouped by similar wording only");
    expect(themes[0]?.coherenceNote).toMatch(/no model has checked/);
  });

  it("says when there are more statements than one run can group", async () => {
    const repo = await readyRepo(reviews(6));
    stubLlm();
    const warnings: string[] = [];
    const [theme] = await group(repo, { maxStatements: 4, onWarning: (m) => warnings.push(m) });
    expect(theme.atomCount).toBe(4);
    expect(warnings).toEqual([expect.stringMatching(/^Only the newest 4 statements were grouped/)]);
  });
});

/** Six people with one problem, for which a brief exists. */
async function repoWithKnownProblem() {
  const repo = await repoWithTheme();
  stubLlm();
  await writeBriefs(repo);
  return repo;
}

const later = (count: number) => reviews(6 + count).slice(6).map((r, i) => ({ ...r, externalId: `later-${i}`, publishedAt: daysAgo(1) }));

describe("problems from earlier runs", () => {
  const NAME = "Timesheets for Jira: The timesheet export leaves out weekend entries";

  it("keep their people and their name, and new people are added to them", async () => {
    const repo = await repoWithKnownProblem();
    await read(repo, later(2));
    const { calls } = stubLlm({ group: (user) => ({ problems: [{ problem: "Payroll is wrong because of the export", ids: idsIn(user) }] }) });
    const themes = await group(repo);
    expect(calls[0].user).toContain(`(known problem, 6 people) ${NAME}`);
    expect(themes.map((t) => [t.title, t.atomCount])).toEqual([[NAME, 8]]);
    // The same problem, so its idea stays with it
    const { all, result } = await writeBriefs(repo);
    expect(all).toHaveLength(1);
    expect(result).toMatchObject({ cachedCount: 1, llmCount: 0 });
  });

  it("stay together when the model does not see them as a group any more", async () => {
    const repo = await repoWithKnownProblem();
    await read(repo, later(1));
    stubLlm({ group: () => ({ problems: [] }) });
    expect((await group(repo)).map((t) => [t.title, t.atomCount])).toEqual([[NAME, 6]]);
  });

  it("are checked again even when they are not among the best themes", async () => {
    const repo = await repoWithKnownProblem();
    const crowd = reviews(30, { body: "The calendar shows every entry in the wrong time zone." });
    await read(repo, crowd.map((r, i) => ({ ...r, externalId: `zone-${i}`, author: `Traveller ${i}`, publishedAt: daysAgo(1 + i) })));
    stubLlm({ group: (user) => ({ problems: [{ problem: "Entries are shown in the wrong time zone", ids: idsIn(user.split("\n").filter((l) => !l.includes("known problem")).join("\n")) }] }) });
    expect((await group(repo, { maxClusters: 1 })).map((t) => t.title)).toEqual(["Timesheets for Jira: Entries are shown in the wrong time zone", NAME]);
  });

  it("are checked once more and hidden when nobody has written about them for a year", async () => {
    const repo = await repoWithKnownProblem();
    const now = new Date(Date.now() + 500 * DAY);
    expect((await group(repo, { now })).map((t) => t.title)).toEqual([NAME]);
    const { brief } = await writeBriefs(repo, { now });
    expect(brief).toMatchObject({ status: "quarantined", quarantineReason: expect.stringMatching(/^Not enough evidence: Newest statement is from [\d-]+, more than 180 days ago\.$/) });
    expect(await listProvenProblems(repo)).toEqual([]);
    // Now there is nothing left to check
    expect(await group(repo, { now })).toEqual([]);
  });

  it("take no place once they are dismissed, but still collect what people say about them", async () => {
    const repo = await repoWithKnownProblem();
    const [idea] = await repo.listOpportunities({ status: "all" });
    await repo.updateOpportunityStatus(idea.id, "dismissed", "Not for me");
    await read(repo, later(1));
    stubLlm();
    expect(await group(repo)).toEqual([]);
    expect((await repo.getOpportunityById(idea.id))!.rawItemIds).toHaveLength(7);
  });
});

describe("screening", () => {
  it("ranks problems last that only the vendor can solve, and asks only once per theme", async () => {
    const repo = await readyRepo([
      ...reviews(6),
      ...reviews(4, { body: "The app crashes every time I open the calendar on my phone." }).map((r, i) => ({ ...r, externalId: `crash-${i}`, author: `Phone ${i}` })),
    ]);
    const crash = new Set((await repo.listSignalAtoms({ limit: 20 })).filter((a) => /crashes/.test(a.quoteEvidence)).map((a) => a.id));
    const llm = stubLlm({
      group: (user) => ({
        problems: [
          { problem: "The app crashes in the calendar", ids: idsIn(user).filter((id) => crash.has(id)) },
          { problem: "The export leaves out weekends", ids: idsIn(user).filter((id) => !crash.has(id)) },
        ],
      }),
      screen: (user) => ({
        checks: [...user.matchAll(/^(\d+)\. (.*)$/gm)].map((m) => ({
          id: Number(m[1]),
          solvableBy: /crash/.test(m[2]) ? "vendor" : "outsider",
          stakes: "money",
          reason: "reason",
          search: "timesheet export",
        })),
      }),
    });
    const themes = await group(repo);
    expect(themes.map((t) => [t.title, t.check?.solvable])).toEqual([
      ["Timesheets for Jira: The export leaves out weekends", true],
      ["Timesheets for Jira: The app crashes in the calendar", false],
    ]);
    expect(themes[0].check).toMatchObject({ stakes: "money", search: "timesheet export" });

    await group(repo);
    expect(llm.count("screen")).toBe(1);
  });

  it("does not take an unscreened theme for a proven problem, and says why it was not screened", async () => {
    const repo = await readyRepo(reviews(6));
    const warnings: string[] = [];
    const onWarning = (m: string) => warnings.push(m);
    stubLlm({ screen: () => ({ checks: [] }) });
    expect((await group(repo, { onWarning }))[0].check).toBeUndefined();
    stubLlm({ screen: () => { throw new Error("upstream down"); } });
    await group(repo, { onWarning });
    expect(warnings).toEqual([
      "1 of 1 themes were not screened for problems that only the vendor can solve: the model left them out",
      expect.stringMatching(/^1 of 1 themes were not screened .*: .*upstream down/),
    ]);
  });
});

describe("which stored problem a group is", () => {
  const stored = (hash: string, statements: number[], fields: Partial<KnownProblem> = {}): KnownProblem => ({
    opportunityKey: problemKey(hash),
    name: hash,
    statements,
    keep: false,
    incoherent: false,
    listed: false,
    dismissed: false,
    ...fields,
  });
  const identify = (groups: number[][], problems: KnownProblem[]) => identifyProblems(groups.map((statements) => ({ statements })), problems);

  it("is the one that shares the most statements, and each belongs to one group only", () => {
    const known = [stored("a", [1, 2, 3, 4]), stored("b", [1, 2])];
    expect(identify([[1, 2, 3, 4, 5, 6]], [known[0]])).toEqual(["a"]);
    expect(identify([[3, 4, 5], [1, 2]], known)).toEqual(["a", "b"]);
    expect(identify([[1, 2, 3, 4, 5, 6]], [stored("small", [1, 2]), stored("big", [1, 2, 3, 4, 5, 7])])).toEqual(["big"]);
    const [first, second] = identify([[1, 2, 7], [3, 4, 8]], [known[0]]);
    expect([first, second].filter((hash) => hash === "a")).toHaveLength(1);
    expect(first).not.toBe(second);
  });

  it("is a new one when they share a single statement of several", () => {
    expect(identify([[1, 7, 8]], [stored("a", [1, 2])])).not.toEqual(["a"]);
    expect(identify([[1, 7, 8]], [stored("a", [1])])).toEqual(["a"]);
  });

  it("follows the group that was built around an established problem, whatever it shares with others", () => {
    const [kept, other] = [stored("kept", [1, 2, 3], { keep: true }), stored("other", [1, 2, 3])];
    expect(identifyProblems([{ statements: [1, 2, 3, 4], known: kept }], [kept, other])).toEqual(["kept"]);
    // Statements that left an established problem do not take its identity with them
    expect(identify([[1, 2, 3]], [kept])).not.toEqual(["kept"]);
  });

  it("keeps the judgement that statements do not belong together for exactly these statements", () => {
    const mixed = stored("mixed", [1, 2, 3], { incoherent: true });
    expect(identify([[3, 2, 1]], [mixed])).toEqual(["mixed"]);
    expect(identify([[1, 2, 3, 4]], [mixed])).not.toEqual(["mixed"]);
  });

  it("gets the same new key in every run, and never one that is taken", () => {
    const [hash] = identify([[9, 8, 7]], []);
    expect(identify([[7, 8, 9]], [])).toEqual([hash]);
    expect(identify([[7, 8, 9], [9, 8, 7]], [stored(hash, [100, 101])])).toEqual([`${hash}-2`, `${hash}-3`]);
  });
});
