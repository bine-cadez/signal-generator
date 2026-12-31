import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import type { EvidenceAssessment, IdeaLens, OpportunityDossier, SignalAtomRecord, StageResult, StageResultInput } from "../types.js";
import { fetchJson, fetchText, HttpError, isTimeoutError, mapWithConcurrency } from "../utils/http.js";
import { checkPublicHttpUrl } from "../utils/net.js";
import { sha256, stripHtml, truncate } from "../utils/text.js";
import {
  assessEvidence,
  authorName,
  FRICTION_FACTOR,
  isVerbatim,
  marketOf,
  MAX_EVIDENCE_AGE_DAYS,
  normalizeForMatch,
  openDemand,
  pageOf,
  productAnchors,
  THEME_WINDOW_DAYS,
} from "./evidence.js";
import { atomFromLlm } from "./extractor.js";
import { problemHash } from "./identity.js";

/**
 * What the research pipeline works on (docs/PIPELINE.md): problems whose demand is proven, whatever
 * became of the radar's own idea for them.
 */
export interface Problem {
  opportunity: OpportunityDossier;
  atoms: SignalAtomRecord[];
  results: StageResult[];
}

/** One busy marketplace must not fill the whole selection. */
const MAX_SHARE_PER_MARKET = 0.4;
const DAY_MS = 86_400_000;

/** The theme's own name. Once a brief is written, the title names the idea instead. */
export function problemName(o: OpportunityDossier): string {
  return o.evidence?.problem ?? o.title;
}

/** Shortlisted first, then ideas that survived the critic, then problems without an idea, then killed ideas. */
function rank(o: OpportunityDossier): number {
  if (o.status === "shortlisted") return 0;
  if (o.status === "active") return 1;
  return o.synthesisMode === "llm" ? 3 : 2;
}

const priority = ({ score, stakes }: EvidenceAssessment) => score * (stakes === "friction" ? FRICTION_FACTOR : 1);

export async function listProvenProblems(repo: SignalRepository, now = new Date()): Promise<OpportunityDossier[]> {
  const oldest = new Date(now.getTime() - MAX_EVIDENCE_AGE_DAYS * DAY_MS).toISOString().slice(0, 10);
  return (await repo.listOpportunities({ status: "all", proven: true, newestSince: oldest, limit: 100 }))
    .filter((o) => o.status !== "dismissed")
    .sort((a, b) => rank(a) - rank(b) || priority(b.evidence!) - priority(a.evidence!));
}

/** The best proven problems, spread over several markets. */
export async function selectProblems(repo: SignalRepository, limit: number, now = new Date()): Promise<OpportunityDossier[]> {
  const all = await listProvenProblems(repo, now);
  const maxPerMarket = Math.max(1, Math.ceil(limit * MAX_SHARE_PER_MARKET));
  const perMarket = new Map<string, number>();
  const spread = all.filter((o) => {
    const anchor = o.evidence?.products[0]?.anchor;
    if (!anchor) return true;
    const n = (perMarket.get(marketOf(anchor)) ?? 0) + 1;
    perMarket.set(marketOf(anchor), n);
    return n <= maxPerMarket;
  });
  const rest = all.filter((o) => !spread.includes(o));
  return [...spread, ...rest].slice(0, limit);
}

/** Problems that miss exactly one check that more research could settle. */
export async function listNearMisses(repo: SignalRepository, limit: number): Promise<Array<{ opportunity: OpportunityDossier; missing: string }>> {
  const quarantined = await repo.listOpportunities({ status: "quarantined", proven: false, limit: 100 });
  return quarantined
    .flatMap((opportunity) => {
      const failed = opportunity.evidence?.gates.filter((g) => !g.passed) ?? [];
      return failed.length === 1 && ["voices", "money", "recent"].includes(failed[0].id) ? [{ opportunity, missing: failed[0].detail }] : [];
    })
    .slice(0, limit);
}

export async function loadProblems(repo: SignalRepository, opportunities: OpportunityDossier[]): Promise<Problem[]> {
  return mapWithConcurrency(opportunities, 4, async (opportunity) => ({
    opportunity,
    atoms: await repo.getAtomsByRawItemIds(opportunity.rawItemIds ?? []),
    results: opportunity.opportunityKey ? await repo.listStageResults(opportunity.opportunityKey) : [],
  }));
}

/** Keep what a stage found. A kill hides the problem for good; winning the ranking puts it on the shortlist. */
export async function recordStageResult(
  repo: SignalRepository,
  problemId: number,
  result: StageResultInput,
): Promise<OpportunityDossier | null> {
  const opportunity = await repo.getOpportunityById(problemId);
  if (!opportunity?.opportunityKey) return null;
  await repo.addStageResult(opportunity.opportunityKey, result);
  if (result.verdict === "kill") {
    return repo.updateOpportunityStatus(problemId, "dismissed", truncate(`${result.stage}: ${result.summary}`, 160));
  }
  if (result.verdict === "advance" && result.stage === "ranking") return repo.updateOpportunityStatus(problemId, "shortlisted");
  return opportunity;
}

// ---------------------------------------------------------------------------
// Evidence found by research agents
// ---------------------------------------------------------------------------

export interface SubmittedQuote {
  /** Null for a problem the radar does not know. */
  problemId?: number | null;
  url: string;
  quote: string;
  moneyQuote?: string | null;
  workaroundQuote?: string | null;
  summary?: string | null;
  product?: string | null;
  author?: string | null;
  /** YYYY-MM-DD, as shown on the page. */
  publishedAt: string;
  speaker: "customer" | "vendor" | "unknown";
}

export interface QuoteResult {
  url: string;
  status: "stored" | "duplicate" | "rejected";
  detail: string;
}

export interface SubmissionReport {
  results: QuoteResult[];
  /** The evidence of every problem that gained a quote. */
  problems: Array<{ problemId: number; people: number; votes: number; score: number; passed: boolean }>;
}

const REVIEW_HOSTS = /(?:^|\.)(?:g2|capterra|trustpilot|trustradius|getapp|softwareadvice)\.com$|^(?:apps\.apple|play\.google|apps\.shopify)\.com$/;

/** A problem that quotes were handed in for, and what it has already. */
interface Target {
  opportunity: OpportunityDossier;
  quotes: string[];
  /** Pages with a statement that counts. */
  pages: Set<string>;
  added: number[];
}

/**
 * Store quotes that a research agent found, but only those that are really there: each one is looked up
 * word for word on its page, or in Google's index of that site when the page cannot be read.
 */
export async function submitEvidence(
  config: AppConfig,
  repo: SignalRepository,
  quotes: SubmittedQuote[],
  now = new Date(),
): Promise<SubmissionReport> {
  const targets = new Map<number, Target>();
  await mapWithConcurrency([...new Set(quotes.map((q) => q.problemId ?? 0))], 4, async (id) => {
    const opportunity = id ? await repo.getOpportunityById(id) : null;
    if (!opportunity?.evidence) return;
    const statements = openDemand(await repo.getAtomsByRawItemIds(opportunity.rawItemIds ?? []));
    targets.set(id, {
      opportunity,
      quotes: statements.map((a) => a.evidence!.quote),
      pages: new Set(statements.map((a) => pageOf(a.sourceUrl))),
      added: [],
    });
  });
  const reader = createQuoteReader(config);

  const store = async (q: SubmittedQuote): Promise<QuoteResult> => {
    const result = (status: QuoteResult["status"], detail: string): QuoteResult => ({ url: q.url, status, detail });
    if (q.speaker === "vendor") return result("rejected", "Written by a vendor, so it does not show demand");
    const published = Date.parse(q.publishedAt);
    if (!Number.isFinite(published) || published > now.getTime() + DAY_MS) return result("rejected", "The date is missing or lies in the future");
    if (now.getTime() - published > THEME_WINDOW_DAYS * DAY_MS) return result("rejected", `Older than ${THEME_WINDOW_DAYS} days`);
    const target = q.problemId ? targets.get(q.problemId) : undefined;
    if (q.problemId && !target) return result("rejected", `${q.problemId} is not a problem from list_problems`);
    if (target?.quotes.some((known) => isVerbatim(q.quote, known) || isVerbatim(known, q.quote))) return result("duplicate", "The problem already has this quote");
    const countedAlready = (url: string) => !authorName(q.author) && target?.pages.has(pageOf(url));
    const nameNeeded = "Another quote from this page already counts for the problem. Give the author, so that nobody is counted twice";
    if (countedAlready(q.url)) return result("rejected", nameNeeded);

    const found = await reader.find(q.url, [q.quote, q.moneyQuote, q.workaroundQuote]);
    if (!found.ok) return result("rejected", found.reason);
    if (countedAlready(found.url)) return result("rejected", nameNeeded);
    const [quote, moneyQuote, workaroundQuote] = found.quotes;

    const host = new URL(found.url).hostname.replace(/^www\./, "");
    // One statement can show two problems, but belongs to one theme only. So each problem gets its own copy.
    const externalId = sha256(`${target?.opportunity.opportunityKey ?? ""}|${host}|${q.quote.toLowerCase().replace(/\W+/g, " ")}`).slice(0, 32);
    const inserted = await repo.insertRawItems([{
      source: "submitted_evidence",
      externalId,
      pillar: REVIEW_HOSTS.test(host) ? "2_review_mining" : "1_direct_pain",
      defaultVectors: ["pain_friction"],
      title: q.summary || truncate(quote!, 140),
      body: found.quotes.filter(Boolean).join("\n"),
      url: found.url,
      author: q.author ?? undefined,
      publishedAt: new Date(published).toISOString(),
      metadata: {
        ...(q.speaker === "customer" ? { speaker: "customer" } : {}),
        ...(q.product ? { appName: q.product } : {}),
        anchor: mainProduct(target?.opportunity, q.product),
        foundBy: found.how,
      },
    }]);
    const raw = await repo.getRawItem("submitted_evidence", externalId);
    if (!raw) return result("rejected", "Could not be stored");
    if (inserted === 0 && (!target || target.opportunity.rawItemIds?.includes(raw.id))) return result("duplicate", "Already stored");

    await repo.upsertSignalAtoms([
      atomFromLlm(raw, {
        rawItemId: raw.id,
        summary: q.summary,
        quoteEvidence: quote,
        moneyQuote,
        workaroundQuote,
        speakerRole: q.speaker,
        incumbentOrTool: q.product,
      }),
    ]);
    await repo.markRawItemsProcessed([raw.id]);
    target?.quotes.push(quote!);
    target?.pages.add(pageOf(found.url));
    target?.added.push(raw.id);
    return result("stored", `Found ${found.how}`);
  };

  // Named people first. A quote without a name may be by one of them, and only one such quote per page can count.
  const results: QuoteResult[] = [];
  const named: number[][] = [];
  const unnamedByPage = new Map<string, number[]>();
  quotes.forEach((q, i) => {
    if (authorName(q.author)) named.push([i]);
    else unnamedByPage.set(pageOf(q.url), [...(unnamedByPage.get(pageOf(q.url)) ?? []), i]);
  });
  for (const batch of [named, [...unnamedByPage.values()]]) {
    await mapWithConcurrency(batch, 4, async (indices) => {
      for (const i of indices) results[i] = await store(quotes[i]);
    });
  }

  const lens = await repo.getIdeaLens();
  const gained = [...targets].filter(([, { added }]) => added.length > 0);
  const problems = await mapWithConcurrency(gained, 4, async ([problemId, { added }]) => {
    const evidence = await addToProblem(repo, problemId, added, lens, now);
    return { problemId, people: evidence.voices, votes: evidence.votes, score: evidence.score, passed: evidence.passed };
  });
  return { results, problems };
}

/** The product that the problem is about, unless the quote is about another one. */
function mainProduct(problem: OpportunityDossier | undefined, product: string | null | undefined): string | undefined {
  const main = problem?.evidence?.products[0];
  const [a, b] = [main?.name ?? "", product ?? ""].map((name) => name.toLowerCase().trim());
  return a.includes(b) || b.includes(a) ? main?.anchor : undefined;
}

/** Count the new statements right away, so that the next stage already sees them. */
async function addToProblem(repo: SignalRepository, problemId: number, newItems: number[], lens: IdeaLens, now: Date): Promise<EvidenceAssessment> {
  const opportunity = (await repo.getOpportunityById(problemId))!;
  const before = opportunity.evidence!;
  const since = new Date(now.getTime() - THEME_WINDOW_DAYS * DAY_MS).toISOString();
  const rawItemIds = [...new Set([...(opportunity.rawItemIds ?? []), ...newItems])];
  const atoms = (await repo.getAtomsByRawItemIds(rawItemIds)).filter((a) => a.publishedAt >= since);
  const hash = problemHash(opportunity.opportunityKey!);
  // More quotes do not settle whether the older items describe one problem
  const coherent = before.gates.find((g) => g.id === "coherent" && g.detail !== before.objection?.detail);
  const evidence: EvidenceAssessment = {
    ...assessEvidence({
      atoms,
      products: before.products,
      unhappyRead: await repo.countUnhappyPeople(productAnchors(atoms), since),
      excludedDomains: lens.excludedDomains,
      coherence: coherent && (coherent.unchecked ? { score: 4, note: coherent.detail } : { score: 1, note: null }),
      check: (await repo.getThemeChecks([hash])).get(hash),
      objection: before.objection,
      now,
    }),
    problem: before.problem,
    basis: before.basis,
  };
  await repo.saveOpportunityEvidence(opportunity.opportunityKey!, evidence, rawItemIds);
  return evidence;
}

// ---------------------------------------------------------------------------
// Looking quotes up
// ---------------------------------------------------------------------------

type FoundQuotes =
  | { ok: true; url: string; how: string; /** In the order they were asked for, with null for each one that is not there. */ quotes: Array<string | null> }
  | { ok: false; reason: string };

/** A search result has to show this many words of a quote, or all of a shorter one. */
const MIN_WORDS_SHOWN = 10;

/** Looks quotes up, reading each page only once. */
function createQuoteReader(config: AppConfig) {
  const pages = new Map<string, Promise<string[]>>();
  const read = (url: string) => {
    const key = url.replace(/#.*$/, "");
    if (!pages.has(key)) pages.set(key, readPage(key, config.userAgent));
    return pages.get(key)!;
  };

  return {
    /** The first quote has to be there; the others are dropped when they are not in the same place. */
    async find(url: string, wanted: Array<string | null | undefined>): Promise<FoundQuotes> {
      const safe = checkPublicHttpUrl(url);
      if (!safe.ok) return { ok: false, reason: safe.reason };
      const [quote, ...others] = wanted.map((q) => q || null);
      let problem = "The quote is not on the page word for word";
      try {
        const texts = await read(url);
        const onPage = (q: string | null) => (q && texts.some((t) => isVerbatim(q, t)) ? q : null);
        if (onPage(quote)) return { ok: true, url, how: "on the page", quotes: [quote, ...others.map(onPage)] };
        const start = firstWords(quote!, MIN_WORDS_SHOWN);
        if (start !== quote && onPage(start)) return { ok: false, reason: `The page has "${truncate(start, 80)}", but not the whole quote word for word` };
      } catch (error) {
        problem = `The page could not be read (${shortCause(error)})`;
      }
      if (!config.serperApiKey) return { ok: false, reason: problem };

      try {
        const search = (q: string | null) => (q ? searchForQuote(config.serperApiKey!, safe.url.hostname, q) : null);
        const main = await search(quote);
        if (!main) return { ok: false, reason: `${problem}, and Google does not show it on this site` };
        const rest = await Promise.all(others.map(search));
        return {
          ok: true,
          url: main.link,
          how: main.quote === quote ? "in Google's index of the site" : "in Google's index of the site, which shows only the first part",
          quotes: [main.quote, ...rest.map((r) => (r?.link === main.link ? r.quote : null))],
        };
      } catch {
        return { ok: false, reason: `${problem}, and the Google search failed` };
      }
    },
  };
}

/** Enough to tell whether another attempt makes sense, without repeating what the server said. */
function shortCause(error: unknown): string {
  if (error instanceof HttpError) return `HTTP ${error.status}`;
  if (isTimeoutError(error)) return "it took too long";
  return error instanceof Error && /unsafe url/i.test(error.message) ? "its address is not public or does not exist" : "no connection";
}

/** The visible text, and the text that some pages only carry as JSON inside a script. */
async function readPage(url: string, userAgent: string): Promise<string[]> {
  const html = await fetchText(url, { publicOnly: true, userAgent, timeoutMs: 15_000, retries: 0 });
  const embedded = html
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[nrt]/g, " ")
    .replace(/\\(["'/])/g, "$1")
    .replace(/<\/?script[^>]*>/gi, " ");
  return [stripHtml(html), stripHtml(embedded)];
}

/** The page on this site where Google shows the quote, with as much of it as the result shows. */
async function searchForQuote(apiKey: string, hostname: string, quote: string): Promise<{ link: string; quote: string } | null> {
  const host = hostname.replace(/^(?:www|old|m)\./, "");
  const start = firstWords(quote.replace(/["“”]/g, ""), MIN_WORDS_SHOWN);
  const data = await fetchJson<{ organic?: Array<{ title?: string; link: string; snippet?: string }> }>("https://google.serper.dev/search", {
    method: "POST",
    headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ q: `"${start}" site:${host}`, num: 5 }),
  });
  for (const { link, title = "", snippet = "" } of data.organic ?? []) {
    const page = checkPublicHttpUrl(link);
    if (!page.ok || (page.url.hostname !== host && !page.url.hostname.endsWith(`.${host}`))) continue;
    const shown = shownPart(quote, snippet) ?? shownPart(quote, title);
    if (shown) return { link, quote: shown };
  }
  return null;
}

const wordsOf = (text: string) => [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)].map((m) => ({ word: normalizeForMatch(m[0]), end: m.index + m[0].length }));

function firstWords(text: string, count: number): string {
  const words = wordsOf(text);
  return words.length > count ? text.slice(0, words[count - 1].end) : text;
}

/**
 * As much of the quote as a search result shows, or null when it shows other words. A result cuts a text
 * off with "...": what follows there is not confirmed and must not be stored.
 */
export function shownPart(quote: string, result: string): string | null {
  const wanted = wordsOf(quote);
  const needed = Math.min(MIN_WORDS_SHOWN, wanted.length);
  for (const piece of result.split(/\.{3}|…/)) {
    const words = wordsOf(piece);
    for (let at = 0; at + needed <= words.length; at++) {
      let same = 0;
      while (same < wanted.length && words[at + same]?.word === wanted[same].word) same++;
      if (same === wanted.length) return quote;
      if (same >= needed && at + same === words.length) return quote.slice(0, wanted[same - 1].end);
    }
  }
  return null;
}
