import { describe, expect, it } from "vitest";
import {
  assessEvidence,
  countPeople,
  countVoices,
  countVotes,
  describesWorkaround,
  gradeEvidence,
  isVerbatim,
  minUnhappyReviewers,
  openDemand,
  pageOf,
  productAnchor,
  productMoneyLevel,
  statesPayment,
} from "../src/pipeline/evidence.js";
import type { MarketProduct, RawItemRecord, SignalAtomRecord } from "../src/types.js";

const NOW = new Date("2026-12-31T00:00:00Z");
let nextId = 1;

function raw(fields: Partial<RawItemRecord>): RawItemRecord {
  const id = nextId++;
  return {
    id,
    source: "shopify_app_reviews",
    externalId: `x${id}`,
    pillar: "2_review_mining",
    defaultVectors: ["pain_friction"],
    title: "Review",
    body: "It stopped working after the update and support does not answer.",
    url: "https://apps.shopify.com/example/reviews",
    collectedAt: "2026-12-30T00:00:00Z",
    publishedAt: "2026-12-20T00:00:00Z",
    processed: false,
    ...fields,
  };
}

function atom(item: RawItemRecord, overrides: Partial<SignalAtomRecord> = {}): SignalAtomRecord {
  return {
    id: item.id,
    rawItemId: item.id,
    source: item.source,
    pillar: item.pillar,
    signalVector: "pain_friction",
    summary: item.title,
    quoteEvidence: item.body,
    personaIcp: "Merchant",
    industry: "E-Commerce & Retail",
    businessModelFit: "Plugin",
    incumbentOrTool: "None",
    keywords: ["sync"],
    urgencyScore: 3,
    confidence: 0.8,
    sourceUrl: item.url,
    publishedAt: item.publishedAt!,
    extractionMode: "llm",
    createdAt: item.collectedAt,
    evidence: gradeEvidence(item),
    ...overrides,
  };
}

const product = (fields: Partial<MarketProduct> = {}): MarketProduct => ({
  anchor: "shopify:example",
  marketplace: "Shopify App Store",
  name: "Example",
  url: "https://apps.shopify.com/example",
  priceFrom: 29,
  currency: "USD",
  period: "month",
  pricing: "paid",
  rating: 3.2,
  reviewCount: 100,
  unhappyCount: 40,
  installs: null,
  observedOn: "2026-12-30",
  ...fields,
});

describe("quotes", () => {
  it("accepts a quote only when it is in the source in one piece, whatever the punctuation", () => {
    const text = "We’ve been doing this by hand — every single Friday —\nfor two years. Then it broke…again.";
    expect(isVerbatim("we've been doing this by hand - every single friday", text)).toBe(true);
    expect(isVerbatim("Then it broke...again", text)).toBe(true);
    // Two pieces together can say something that the text does not
    expect(isVerbatim("We've been doing this ... for two years.", text)).toBe(false);
    expect(isVerbatim("been doing this by han", text)).toBe(false);
    expect(isVerbatim("We do this manually each week", text)).toBe(false);
    expect(isVerbatim("this", text)).toBe(false);
  });

  it("replaces an invented quote with a real sentence and marks the item as not verified", () => {
    const graded = gradeEvidence(raw({}), { quote: "We lose 500 dollars every week because of this", speaker: "customer" });
    expect(graded.verified).toBe(false);
    expect(graded.quote).toBe("It stopped working after the update and support does not answer.");
  });
});

describe("money statements", () => {
  it.each([
    "I was shocked to see that Loox charged me €362.31 for just one month.",
    "they were billing us for 6 months while the app didn't do anything!",
    "We pay $79 a month for this and it still breaks.",
    "I’d still be happy to pay for something that works.",
    "Our plan is 49 EUR per month and support never replies.",
    "I already uninstalled your app, so I need my money back!",
    "They charged me twice for a cancelled plan.",
    "It costs us 90 EUR a month.",
    "We bought the premium version last year and the export is still broken.",
    "We are paying customers and nobody answers us.",
    "It'd be one thing if we were free-tier users, but we were paying enterprise customers.",
  ])("counts: %s", (sentence) => expect(statesPayment(sentence)).toBe(true));

  it.each([
    "I wanted to know if this is a problem that people would pay for",
    "Do we have to pay for this?",
    "I don't want to pay for something this simple.",
    "We should pay close attention to the logs.",
    "I spend 5 hours a week on this.",
    "Pricing starts at $29 per month.",
    // Somebody else pays, or gets paid
    "I had to refund a customer $120 because of this bug.",
    "We can't refund an order partially from the admin.",
    "We have 300 paying customers who can't log in since the update.",
    "We are paying our customers back by hand because the refunds fail.",
    "It charged my customer twice for the same order.",
    "The plugin bills our clients in the wrong currency.",
    "We pay our employees every Friday and the payroll export is broken.",
    "I get paid weekly and the export breaks the hours.",
    // No payment for software
    "Our invoice total shows $0 instead of $1,250 after the import.",
    "I am paying the price for trusting this update.",
    "We bought a second office and cannot add it as a location.",
  ])("does not count: %s", (sentence) => expect(statesPayment(sentence)).toBe(false));

  it("recognises work done by hand", () => {
    expect(describesWorkaround("We copy and paste every order into a Google Sheet.")).toBe(true);
    expect(describesWorkaround("It takes 4 hours per week to reconcile.")).toBe(true);
    expect(describesWorkaround("The app is slow.")).toBe(false);
  });
});

describe("grading one item", () => {
  it("needs both the model's quote and the code's pattern for a money level", () => {
    const body = "The sync drops orders. We pay $79 a month for it.";
    expect(gradeEvidence(raw({ body }), { quote: "The sync drops orders.", moneyQuote: "We pay $79 a month for it." }).moneyLevel).toBe(4);
    // The model calls it a payment, but the sentence is about something else
    expect(gradeEvidence(raw({ body }), { quote: "The sync drops orders.", moneyQuote: "The sync drops orders." }).moneyLevel).toBe(1);
    // The model invented the payment
    expect(gradeEvidence(raw({ body }), { quote: "The sync drops orders.", moneyQuote: "We pay $500 a month for it." }).moneyLevel).toBe(1);
    // Half of a sentence can say the opposite of the whole
    const doubt = "The sync drops orders. I doubt that we would pay for it again.";
    expect(gradeEvidence(raw({ body: doubt }), { quote: "The sync drops orders.", moneyQuote: "we would pay for it again" }).moneyLevel).toBe(1);
  });

  it("gives vendors, news and launches no weight, and job ads only labour cost", () => {
    const pitch = { body: "We built a tool that fixes broken sync. I paid for ads.", metadata: { speaker: "vendor" } };
    expect(gradeEvidence(raw(pitch), { quote: "fixes broken sync", speaker: "customer" })).toMatchObject({ moneyLevel: 0, kind: "context" });
    expect(gradeEvidence(raw({ source: "federal_register" }))).toMatchObject({ moneyLevel: 0, kind: "context" });
    expect(gradeEvidence(raw({ source: "npm_velocity" }))).toMatchObject({ moneyLevel: 0, kind: "context" });
    expect(gradeEvidence(raw({ source: "ats_job_boards", title: "Bookkeeper, $150k", body: "We pay $150k." }))).toMatchObject({ moneyLevel: 2 });
  });

  it("treats a page found through a search engine as the site it is on", () => {
    const direct = gradeEvidence(raw({ source: "reddit_arctic_shift", url: "https://www.reddit.com/r/a/1", author: "Kim" }));
    const viaSearch = gradeEvidence(raw({ source: "serper_pain_dorks", url: "https://old.reddit.com/r/a/2", author: "kim" }));
    expect(viaSearch.origin).toBe("reddit.com");
    expect(viaSearch.voice).toBe(direct.voice);
  });

  it("takes submitted quotes without a name from one page for one person", () => {
    const voice = (url: string, author?: string) => gradeEvidence(raw({ source: "submitted_evidence", url, author })).voice;
    const thread = "https://www.reddit.com/r/jira/comments/abc/export/";
    expect(voice(`${thread}one/`)).toBe(voice(`${thread}two/?context=3`, "Anonymous"));
    expect(voice(`${thread}one/`)).not.toBe(voice("https://www.reddit.com/r/jira/comments/xyz/export/"));
    expect(voice(`${thread}one/`, "kim")).not.toBe(voice(`${thread}one/`, "lee"));
  });

  it("knows the links to one page", () => {
    expect(pageOf("https://old.reddit.com/r/jira/comments/abc/export/one/?context=3")).toBe(pageOf("https://www.reddit.com/comments/abc"));
    expect(pageOf("https://forum.example.com/t/export-broken/512/7")).toBe(pageOf("https://forum.example.com/t/512"));
    expect(pageOf("https://www.example.com/reviews/?page=2#r9")).toBe("example.com/reviews");
    expect(pageOf("https://news.ycombinator.com/item?id=42")).not.toBe(pageOf("https://news.ycombinator.com/item?id=43"));
  });
});

describe("product facts", () => {
  it("only counts paying customers when there is no free plan", () => {
    expect(productMoneyLevel(product())).toBe(5);
    expect(productMoneyLevel(product({ pricing: "freemium" }))).toBe(3);
    expect(productMoneyLevel(product({ reviewCount: 2 }))).toBe(3);
    expect(productMoneyLevel(product({ pricing: "unlisted", priceFrom: null }))).toBe(3);
    expect(productMoneyLevel(product({ pricing: "free", priceFrom: null }))).toBe(0);
    expect(productMoneyLevel(product({ pricing: "unknown", priceFrom: null }))).toBe(0);
  });

  it("derives the smallest possible number of unhappy reviewers from an average", () => {
    expect(minUnhappyReviewers(2.7, 60)).toBe(26);
    expect(minUnhappyReviewers(4.6, 500)).toBe(0);
    expect(minUnhappyReviewers(null, 10)).toBe(0);
  });
});

describe("theme assessment", () => {
  const reviews = (n: number, fields: Partial<RawItemRecord> = {}) =>
    Array.from({ length: n }, (_, i) => atom(raw({ author: `store ${i}`, metadata: { anchor: "shopify:example" }, ...fields })));
  const check = { solvable: true, stakes: "money" as const, reason: "Sell a separate sync.", search: "" };
  const jira = product({ anchor: "platform:jira", pricing: "freemium", reviewCount: 0, unhappyCount: 0 });
  const failed = (r: ReturnType<typeof assessEvidence>) => r.gates.filter((g) => !g.passed).map((g) => g.id);

  it("passes unhappy customers of a paid product", () => {
    const atoms = reviews(6);
    const result = assessEvidence({ atoms, products: [product()], check, now: NOW });
    expect(productAnchor(atoms)).toBe("shopify:example");
    expect(result).toMatchObject({ passed: true, moneyLevel: 5, voices: 6 });
    expect(result.score).toBeGreaterThanOrEqual(70);
  });

  it("counts one person once", () => {
    expect(countVoices(reviews(5, { author: "Same Store" }))).toBe(1);
    // A quote without a name may be by the person whose name came with another quote from that page
    const [url, page] = ["https://forum.example.com/t/export/7/2", { source: "submitted_evidence", metadata: {} }];
    const nameless = atom(raw({ ...page, url }));
    const kim = atom(raw({ ...page, url: "https://forum.example.com/t/export/7", author: "Kim" }));
    expect([countVoices([nameless]), countVoices([nameless, kim]), countVoices([nameless, kim, atom(raw({ ...page, url, author: "Lee" }))])]).toEqual([1, 1, 2]);
  });

  it("counts five votes on a request as one person, once per request", () => {
    const request = (votes: number, thread: string) =>
      atom(raw({ source: "idea_boards", url: "https://jira.atlassian.com/browse/X-1", metadata: { anchor: "platform:jira", thread, votes, speaker: "customer" } }));
    const comment = atom(raw({ source: "idea_boards", url: "https://jira.atlassian.com/browse/X-1", author: "kim", metadata: { anchor: "platform:jira", thread: "idea:X-1" } }));
    const atoms = [request(50, "idea:X-1"), request(50, "idea:X-1"), request(12, "idea:X-2"), comment];
    expect(countVotes(atoms)).toBe(62);
    expect(countPeople({ voices: 2, votes: 62 })).toBe(14);

    const result = assessEvidence({ atoms: [atoms[0]], products: [jira], check, now: NOW });
    expect(result).toMatchObject({ passed: true, voices: 1, votes: 50, moneyLevel: 3 });
    expect(result.gates[0].detail).toBe("1 different person, quotes checked against the source, and 50 votes");
    expect(result.share).toBeUndefined();
  });

  it("does not count votes when nobody has put the problem into words", () => {
    const unread = atom(raw({ source: "idea_boards", metadata: { votes: 500, thread: "idea:X-1" } }));
    unread.evidence!.verified = false;
    expect(assessEvidence({ atoms: [unread], products: [product()], now: NOW }).gates[0]).toMatchObject({ id: "voices", passed: false });
  });

  it("counts the votes on a request that staff wrote down, but not its writer", () => {
    const filed = atom(raw({ source: "idea_boards", metadata: { anchor: "platform:jira", votes: 120, speaker: "observer" } }));
    expect(filed.evidence).toMatchObject({ kind: "request", moneyLevel: 0 });
    const result = assessEvidence({ atoms: [filed], products: [jira], check, now: NOW });
    expect(result).toMatchObject({ passed: true, voices: 0, votes: 120 });
    expect(result.gates[0].detail).toBe("120 votes, but no customer has described it in a checked quote");
    // Without votes it is only somebody's opinion about others
    expect(gradeEvidence(raw({ metadata: { speaker: "observer" } })).kind).toBe("context");
  });

  it("counts neither the votes nor the replies once the vendor has settled a request", () => {
    const thread = { anchor: "platform:jira", thread: "idea:X-1" };
    const settled = atom(raw({ source: "idea_boards", metadata: { ...thread, votes: 300, speaker: "customer", settled: 'closed as "Fixed"' } }));
    const reply = atom(raw({ source: "idea_boards", author: "kim", metadata: thread }));
    const alone = assessEvidence({ atoms: [settled, reply], products: [jira], check, now: NOW });
    expect(alone).toMatchObject({ passed: false, voices: 0, votes: 0, newestAt: null });
    expect(alone.gates.find((g) => g.id === "open")?.detail).toBe('The vendor is building this, has shipped it or has closed the request (closed as "Fixed")');
    // What other people want may still be open
    const others = reviews(4);
    expect(openDemand([settled, reply, ...others])).toEqual(others);
    expect(assessEvidence({ atoms: [settled, reply, ...others], products: [product()], check, now: NOW })).toMatchObject({ passed: true, voices: 4, votes: 0 });
  });

  it("does not call a problem proven before a model has checked it", () => {
    const unscreened = assessEvidence({ atoms: reviews(6), products: [product()], now: NOW });
    expect(unscreened.passed).toBe(false);
    expect(unscreened.gates.filter((g) => !g.passed)).toEqual([expect.objectContaining({ id: "solvable", unchecked: true })]);
    // When something is missing anyway, there is nothing to check
    expect(failed(assessEvidence({ atoms: reviews(2), products: [product()], now: NOW }))).toEqual(["voices"]);

    const byWording = assessEvidence({ atoms: reviews(6), products: [product()], coherence: { score: 4, note: "Grouped by wording" }, check, now: NOW });
    expect(byWording.gates.filter((g) => !g.passed)).toEqual([{ id: "coherent", passed: false, detail: "Grouped by wording", unchecked: true }]);
  });

  it("says how many of the unhappy customers share the problem", () => {
    const result = assessEvidence({ atoms: reviews(4), products: [product()], unhappyRead: new Map([["shopify:example", 9]]), now: NOW });
    expect(result.share).toEqual({ product: "Example", people: 4, of: 9 });
  });

  it("rejects problems that only the vendor can solve", () => {
    const vendorOnly = { ...check, solvable: false, reason: "Only the maker can fix its crashes." };
    const result = assessEvidence({ atoms: reviews(6), products: [product()], check: vendorOnly, now: NOW });
    expect(result.passed).toBe(false);
    expect(result.gates.at(-1)).toMatchObject({ id: "solvable", passed: false, detail: "Only the vendor can solve this (Only the maker can fix its crashes)" });
  });

  // The old score gave this mix 80+ because it rewarded the number of different source types
  it("rejects one complaint joined to a job ad and a regulation", () => {
    const atoms = [
      atom(raw({ source: "reddit_arctic_shift", url: "https://reddit.com/1", body: "Paying too much for QuickBooks and still doing manual invoice reconciliation in Excel every week." })),
      atom(raw({ source: "ats_job_boards", title: "QuickBooks Reconciliation Specialist, $150k" })),
      atom(raw({ source: "federal_register", title: "Mandatory e-invoicing audit trail" })),
    ];
    const result = assessEvidence({ atoms, now: NOW });
    expect(result.passed).toBe(false);
    expect(failed(result)).toEqual(["voices", "money"]);
    expect(result.score).toBeLessThan(40);
  });

  it("rejects old complaints and excluded domains", () => {
    const given = { products: [product()], check, now: NOW };
    expect(failed(assessEvidence({ atoms: reviews(5, { publishedAt: "2025-01-01T00:00:00Z" }), ...given }))).toEqual(["recent"]);
    const betting = reviews(5, { title: "Sportsbook app", body: "The sportsbook crashed during the match and I lost my bet." });
    expect(failed(assessEvidence({ atoms: betting, excludedDomains: ["Sports betting / gambling"], ...given }))).toEqual(["allowed"]);
    expect(assessEvidence({ atoms: reviews(5), excludedDomains: ["Sports betting / gambling"], ...given }).passed).toBe(true);
  });
});
