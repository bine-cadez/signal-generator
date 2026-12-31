import { afterEach, describe, expect, it, vi } from "vitest";
import { parseJiraIdea, readJiraMarkup } from "../src/collectors/idea-boards.js";
import { runCollectors } from "../src/collectors/index.js";
import { parseShopifyCards, parseShopifyPrice, parseShopifyReviews } from "../src/collectors/marketplaces.js";
import { apifyReviewItem, serpDate } from "../src/collectors/powerups.js";
import { rotate, stalestFirst } from "../src/collectors/rotate.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import { createStageLlmClients } from "../src/llm/provider.js";
import { extractSignals } from "../src/pipeline/extractor.js";
import { DAY, daysAgo, jsonResponse, marketProduct, memoryRepo, offlineConfig } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

const comment = (id: string, displayName: string, body: string, created = daysAgo(10)) => ({ id, created, body, author: { name: "x", displayName } });

const jiraIssue = (fields: Record<string, unknown> = {}) => ({
  key: "JSDCLOUD-7",
  fields: {
    summary: "Validate assets while importing",
    description:
      "{panel:title=Atlassian Update - May 2026|borderColor=#ccc}\r\nWe are *not* planning this.\r\n{panel}\r\nh3. Problem\r\nImports accept [wrong values|https://example.com] and *nobody* notices.",
    created: daysAgo(200),
    updated: daysAgo(5),
    votes: { votes: 131 },
    status: { name: "Gathering Interest" },
    reporter: { displayName: "Rita" },
    comment: {
      comments: [
        comment("1", "Ana", "+1"),
        comment("2", "Ben", "We check three thousand rows by hand after every import because of this gap."),
        comment("3", "Cleo", "I am the developer of Asset Guard, an app that validates each row of an import."),
        comment("4", "Dan [Atlassian]", "Thank you for the feedback, we will look at this request again next quarter."),
        comment("5", "Eve", "This old remark about failing asset imports was written long before the last year.", daysAgo(500)),
      ],
    },
    ...fields,
  },
});

const BOARD = { name: "n8n Community", baseUrl: "https://community.n8n.io", industry: "Automation & Ops", product: "n8n", ideas: "feature-requests/5" };

/** What the sites answer from now on. Every other address fails the test. */
function stubSites({ jira, forum }: { jira?: (query: { jql: string; startAt: number }) => Response; forum?: (path: string) => Response }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.host === "jira.atlassian.com") return jira?.({ jql: url.searchParams.get("jql")!, startAt: Number(url.searchParams.get("startAt")) }) ?? jsonResponse({ issues: [] });
      if (url.host === "community.n8n.io" && forum) return forum(url.pathname);
      throw new Error(`Unexpected request: ${url}`);
    }),
  );
}

/** Jira's search for open requests finds these; asked for single ones, it answers with `known`. */
const jiraWith = (open: unknown[], known: unknown[] = []) => ({
  jira: ({ jql, startAt }: { jql: string; startAt: number }) => jsonResponse({ issues: startAt > 0 ? [] : jql.startsWith("key in") ? known : open }),
});

async function collectIdeas(repo: SignalRepository, discourseForums: (typeof BOARD)[] = []) {
  const [result] = await runCollectors({ ...offlineConfig(), discourseForums }, repo, { collectorIds: ["idea_boards"] });
  return result;
}

const storedItems = async (repo: SignalRepository) => (await repo.getUnprocessedRawItems(50)).sort((a, b) => a.externalId.localeCompare(b.externalId));

describe("idea boards", () => {
  it("separates the vendor's announcement from the customer's text", () => {
    expect(readJiraMarkup(jiraIssue().fields.description)).toEqual({
      announcement: "Atlassian Update - May 2026: We are not planning this.",
      text: "Problem\nImports accept wrong values and nobody notices.",
    });
    expect(readJiraMarkup("{panel:title=Example}Rows are lost.{panel}")).toEqual({ announcement: null, text: "Rows are lost." });
  });

  it("falls back to the last staff comment and skips other projects", () => {
    expect(parseJiraIdea(jiraIssue({ description: "No panel here." }))?.vendorNote).toContain("we will look at this request again next quarter");
    expect(parseJiraIdea({ ...jiraIssue(), key: "OTHER-1" })).toBeNull();
  });

  it("stores the request with its votes, the comments that say something, and sales pitches as such", async () => {
    const repo = memoryRepo();
    stubSites(jiraWith([jiraIssue()]));
    expect(await collectIdeas(repo)).toMatchObject({ status: "ok", inserted: 3 });
    const items = await storedItems(repo);
    expect(items.map((i) => [i.externalId, i.metadata?.speaker])).toEqual([["JSDCLOUD-7", "customer"], ["JSDCLOUD-7:2", undefined], ["JSDCLOUD-7:3", "vendor"]]);
    expect(items[0].metadata).toMatchObject({ votes: 131, thread: "idea:JSDCLOUD-7", requestNote: expect.stringContaining('vendor status "Gathering Interest"') });
    expect(await collectIdeas(repo)).toMatchObject({ inserted: 0 });
  });

  // The page of a request changes when staff edit a label. Some are twenty years old.
  it("dates a request by the last thing a customer wrote there, and leaves out those where it is long ago", async () => {
    const text = "We still archive every single issue by hand, please add a way to do this in bulk.";
    const old = (key: string, lastCustomer: number) => ({
      ...jiraIssue({
        created: daysAgo(5_000),
        updated: daysAgo(1),
        comment: { comments: [comment("1", "Ana", text, daysAgo(lastCustomer)), comment("2", "Dan [Atlassian]", "Thank you, we have changed the labels of this request.", daysAgo(1))] },
      }),
      key,
    });
    const repo = memoryRepo();
    stubSites(jiraWith([old("JRACLOUD-1", 40), old("JRACLOUD-2", 300)]));
    await collectIdeas(repo);
    const items = await storedItems(repo);
    expect(items.map((i) => [i.externalId, i.publishedAt?.slice(0, 10)])).toEqual([["JRACLOUD-1", daysAgo(40).slice(0, 10)], ["JRACLOUD-1:1", daysAgo(40).slice(0, 10)]]);
    expect(items[0].metadata?.requestNote).toContain(`last customer comment ${daysAgo(40).slice(0, 10)}`);
  });

  it("does not take staff who write a request down for customers", async () => {
    const repo = memoryRepo();
    stubSites(jiraWith([jiraIssue({ reporter: { displayName: "Dan [Atlassian]" } })]));
    await collectIdeas(repo);
    expect((await storedItems(repo))[0].metadata).toMatchObject({ speaker: "observer", votes: 131, requestNote: expect.stringContaining("by staff or a partner of the vendor") });
  });

  it("knows which requests are settled, and that a plain no leaves the demand open", () => {
    const settled = (fields: Record<string, unknown>) => parseJiraIdea(jiraIssue(fields))?.settled;
    expect(settled({})).toBeNull();
    expect(settled({ status: { name: "Not Being Considered" } })).toBeNull();
    expect(settled({ resolution: { name: "Won't Do" } })).toBeNull();
    expect(settled({ resolution: { name: "Low Engagement" } })).toBeNull();
    expect(settled({ status: { name: "In Progress" } })).toBe('status "In Progress"');
    expect(settled({ resolution: { name: "Fixed" } })).toBe('closed as "Fixed"');
    expect(settled({ resolution: { name: "Duplicate" } })).toBe('closed as "Duplicate"');
  });

  it("brings stored requests up to date in every run, also when the search no longer finds them", async () => {
    const repo = memoryRepo();
    stubSites(jiraWith([jiraIssue()]));
    await collectIdeas(repo);
    const [{ id }] = await storedItems(repo);
    await extractSignals(repo, createStageLlmClients(offlineConfig()).extract);
    const evidence = async () => (await repo.getAtomsByRawItemIds([id]))[0].evidence;
    expect(await evidence()).toMatchObject({ votes: 131, settled: null });

    stubSites(jiraWith([], [jiraIssue({ votes: { votes: 180 }, status: { name: "In Progress" } })]));
    expect(await collectIdeas(repo)).toMatchObject({ status: "ok", inserted: 0 });
    expect(await evidence()).toMatchObject({ votes: 180, settled: 'status "In Progress"', requestNote: expect.stringContaining('vendor status "In Progress"') });
  });

  it("reads open requests on Discourse boards, and notices when they are done or gone", async () => {
    const topic = (id: number, fields: Record<string, unknown> = {}) => ({ id, title: `Idea ${id}`, slug: `idea-${id}`, vote_count: 20 - id, posts_count: 2, created_at: daysAgo(400), last_posted_at: daysAgo(5), ...fields });
    const post = (n: number, username: string, cooked: string, fields: Record<string, unknown> = {}) => ({ id: n, post_number: n, username, cooked, created_at: daysAgo(n === 1 ? 400 : 5), ...fields });
    const page = (id: number, fields: Record<string, unknown> = {}, reply: Record<string, unknown> = {}) =>
      jsonResponse({ ...topic(id, fields), post_stream: { posts: [post(1, "ana", "<p>Please let us export failed runs.</p>"), post(2, "ben", "<p>We copy the failed runs into a sheet by hand every single week.</p>", reply)] } });
    const list = jsonResponse.bind(null, { topic_list: { topics: [topic(1), topic(2), topic(3, { closed: true }), topic(4)] } });
    const board = (topics: Record<string, () => Response>) => ({ forum: (path: string) => (path.startsWith("/c/") ? list() : (topics[path]?.() ?? jsonResponse({}, 404))) });

    const repo = memoryRepo();
    // In the fourth one only staff wrote something lately
    stubSites(board({ "/t/1.json": () => page(1), "/t/2.json": () => page(2), "/t/4.json": () => page(4, {}, { staff: true }) }));
    await collectIdeas(repo, [BOARD]);
    const items = await storedItems(repo);
    expect(items.map((i) => i.externalId)).toEqual(["community.n8n.io:1", "community.n8n.io:1:2", "community.n8n.io:2", "community.n8n.io:2:2"]);
    const settled = async () => (await storedItems(repo)).filter((i) => i.metadata?.votes !== undefined).map((i) => i.metadata?.settled ?? null);

    // When the whole board cannot be read, that says nothing about its topics
    stubSites({ forum: () => jsonResponse({}, 403) });
    expect((await collectIdeas(repo, [BOARD])).status).toBe("error");
    expect(await settled()).toEqual([null, null]);

    stubSites(board({ "/t/1.json": () => page(1, { tags: [{ name: "launched" }] }) }));
    await collectIdeas(repo, [BOARD]);
    expect(await settled()).toEqual(['tagged "launched"', "removed from the board"]);
  });
});

describe("what a source reports", () => {
  it("fails with the reason when every request failed, and mentions single failures otherwise", async () => {
    stubSites({ jira: () => jsonResponse({}, 403) });
    expect(await collectIdeas(memoryRepo())).toMatchObject({ status: "error", fetched: 0, message: expect.stringMatching(/^9 requests failed, for example: HTTP 403 from https:\/\/jira\.atlassian\.com/) });

    stubSites({ jira: ({ startAt }) => (startAt === 100 ? jsonResponse({}, 403) : jsonResponse({ issues: startAt === 0 ? [jiraIssue()] : [] })) });
    expect(await collectIdeas(memoryRepo())).toMatchObject({ status: "ok", message: expect.stringMatching(/^HTTP 403/) });
  });

  it("fails when it only stored products and could not read what anybody says", async () => {
    const lookup = (url: string) => jsonResponse({ results: new URL(url).searchParams.get("id")!.split(",").map((id) => ({ trackId: Number(id) })) });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("/customerreviews/") ? jsonResponse({}, 403) : lookup(url))));
    const [result] = await runCollectors(offlineConfig(), memoryRepo(), { collectorIds: ["apple_appstore_reviews"] });
    expect(result).toMatchObject({ status: "error", inserted: 0, message: expect.stringMatching(/^12 requests failed, for example: HTTP 403/) });
    expect(result.fetched).toBe(12);
  });

  it("leaves out statements without a readable date, because nobody can say whether they are current", async () => {
    const review = (id: number, created?: string) => ({ id, score: 1, created, body: "The extension stopped working with the last update and support does not answer anybody." });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => jsonResponse({ results: url.includes("todoist") ? [review(1, daysAgo(3)), review(2), review(3, "soon")] : [] })));
    const [result] = await runCollectors(offlineConfig(), memoryRepo(), { collectorIds: ["firefox_amo_reviews"] });
    expect(result).toMatchObject({ status: "ok", inserted: 1, message: "2 of 3 items left out because they have no readable date" });
  });
});

describe("covering long lists", () => {
  it("reads another part every day until the list is through", () => {
    const list = ["a", "b", "c", "d", "e"];
    const days = [0, 1, 2].map((day) => rotate(list, 2, new Date(day * DAY)));
    expect(days).toEqual([["a", "b"], ["c", "d"], ["e", "a"]]);
    expect(rotate([], 2)).toEqual([]);
  });

  it("starts with products it has never seen, then the ones seen longest ago", async () => {
    const repo = memoryRepo();
    await repo.saveMarketProducts([marketProduct({ anchor: "new", observedOn: "2026-12-30" }), marketProduct({ anchor: "old", observedOn: "2026-11-01" })]);
    expect((await stalestFirst(repo, [{ anchor: "new" }, { anchor: "old" }, { anchor: "unseen" }])).map((p) => p.anchor)).toEqual(["unseen", "old", "new"]);
  });
});

describe("review data in other people's formats", () => {
  it("reads the dates that Google shows", () => {
    const now = new Date("2026-12-31T12:00:00Z");
    expect(serpDate("3 days ago", 365, now)).toBe("2026-12-28T12:00:00.000Z");
    expect(serpDate("Dec 12, 2026", 365, now)).toBe("2026-12-12T00:00:00.000Z");
    // Without a date the page may be as old as the search allows
    expect(serpDate(undefined, 30, now)).toBe("2026-12-01T12:00:00.000Z");
  });

  it("reads unhappy reviews from G2, Trustpilot and Shopify actors and leaves happy ones out", () => {
    const text = "The export to our accounting tool stops after a hundred rows every time.";
    expect(apifyReviewItem({ rating: 5, text }, "x")).toBeNull();
    expect(apifyReviewItem({ rating: 1, text: "Bad." }, "x")).toBeNull();
    const g2 = apifyReviewItem({ productName: "Ledger Pro", stars: "2.5", dislikes: text, likes: "The colours", reviewId: "g1", publishedDate: "2026-12-01" }, "x");
    expect(g2).toMatchObject({ externalId: "g1", body: text, publishedAt: "2026-12-01T00:00:00.000Z", metadata: { anchor: "reviews:ledger-pro", speaker: "customer", rating: 2.5 } });
    expect(apifyReviewItem({ appHandle: "ledger-sync", rating: 1, body: text }, "row-3")).toMatchObject({ externalId: "row-3", metadata: { anchor: "shopify:ledger-sync" } });
    expect(apifyReviewItem({ rating: 1, text, consumer: { displayName: "Ana" }, dates: { publishedDate: "2026-11-02T08:00:00Z" } }, "x")).toMatchObject({ author: "Ana", publishedAt: "2026-11-02T08:00:00.000Z" });
  });

  it("reads Shopify's app cards, prices and reviews", () => {
    const card = (handle: string, tail: string) => `<div data-controller="app-card" data-app-card-handle-value="${handle}" data-app-card-name-value="Stock &amp; Co">${tail}</div>`;
    expect(parseShopifyCards(card("stock", "<span>4.1 <i>out of 5 stars</i></span> <span>1,204 total reviews</span>") + card("new", "No reviews yet"))).toEqual([
      { handle: "stock", name: "Stock & Co", rating: 4.1, reviewCount: 1204 },
    ]);

    const plan = (text: string) => `<div class="app-details-pricing-plan-card">${text}</div>`;
    expect(parseShopifyPrice(plan("Pro $1,029 / month") + plan("Basic $19.99 / month 7-day free trial"))).toEqual({ priceFrom: 19.99, pricing: "paid" });
    expect(parseShopifyPrice(plan("Free plan available") + plan("Plus $9 / month"))).toEqual({ priceFrom: 9, pricing: "freemium" });
    expect(parseShopifyPrice("<p>Nothing here</p>")).toEqual({ priceFrom: null, pricing: "unlisted" });

    const { counts, reviews } = parseShopifyReviews(`
      <input name="ratings[]" value="5"> <svg>${"<path/>".repeat(300)}</svg> <span>(1.2K)</span>
      <input name="ratings[]" value="1"> <span>(34)</span>
      <div data-merchant-review="" data-review-content-id="77">
        <div aria-label="1 out of 5 stars"></div> <div>December 3, 2026</div>
        <p class="tw-break-words">Stock is wrong after each return.</p>
        <span title="Shop &amp; Sons">Shop</span>
        <div data-merchant-review-reply=""><p class="tw-break-words">Sorry about that!</p></div>
      </div>`);
    expect([counts.get(5), counts.get(1)]).toEqual([1200, 34]);
    expect(reviews).toEqual([
      { id: "77", stars: 1, text: "Stock is wrong after each return.", store: "Shop & Sons", publishedAt: "2026-12-03T00:00:00.000Z" },
    ]);
  });
});

describe("dates", () => {
  it("stores every date in one format, so that comparing them as text works", async () => {
    const repo = memoryRepo();
    const item = { source: "test", pillar: "1_direct_pain" as const, defaultVectors: [], title: "t", body: "b", url: "https://example.com" };
    await repo.insertRawItems([
      { ...item, externalId: "feed", publishedAt: "Tue, 01 Dec 2026 10:00:00 GMT" },
      { ...item, externalId: "day", publishedAt: "2026-12-01" },
    ]);
    const dates = Object.fromEntries((await repo.getUnprocessedRawItems(10)).map((i) => [i.externalId, i.publishedAt]));
    expect(dates).toEqual({ feed: "2026-12-01T10:00:00.000Z", day: "2026-12-01T00:00:00.000Z" });
  });

  it("repairs dates that older versions stored the way a feed sends them", async () => {
    const db = openDatabase(":memory:");
    const repo = new SignalRepository(createSqliteDriver(db));
    await repo.insertRawItems(["old", "new", "unreadable"].map((externalId) => ({ source: "wordpress_support_pain", externalId, pillar: "2_review_mining" as const, defaultVectors: [], title: "Export fails", body: "The export fails every single time.", url: "https://wordpress.org/support/topic/1/", publishedAt: daysAgo(1) })));
    await extractSignals(repo, createStageLlmClients(offlineConfig()).extract);
    // "Thu, ..." sorts after every year, so an old statement passed for a new one
    for (const table of ["raw_items", "signal_atoms"]) {
      db.exec(`UPDATE ${table} SET published_at = 'Thu, 13 Jun 2024 09:30:00 +0000' WHERE id = 1; UPDATE ${table} SET published_at = 'yesterday' WHERE id = 3`);
    }
    expect(await repo.convertFeedDates()).toBe(4);
    const atoms = (await repo.getAtomsByRawItemIds([1, 2, 3])).map((a) => a.publishedAt.slice(0, 10));
    expect(atoms).toEqual(["2024-06-13", daysAgo(1).slice(0, 10), "1970-01-01"]);
    expect(await repo.convertFeedDates()).toBe(0);
  });
});
