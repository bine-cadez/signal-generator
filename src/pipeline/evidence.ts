import type {
  AtomEvidence,
  EvidenceAssessment,
  EvidenceGate,
  EvidenceKind,
  MarketProduct,
  MoneyLevel,
  RawItemRecord,
  SignalAtomRecord,
  SpeakerRole,
  ThemeCheck,
} from "../types.js";
import { sha256, truncate } from "../utils/text.js";

/**
 * Evidence rules. A model may propose quotes, but code decides whether they are real and what they
 * count for: in our own check, models graded the same sentence anywhere from 2 to 4.
 */

type SourceRole = "people" | "jobs" | "context";

/** Sources where people describe their own experience. The value names the community they speak in. */
const PEOPLE_SOURCES: Record<string, string> = {
  hn_algolia: "news.ycombinator.com",
  reddit_arctic_shift: "reddit.com",
  bluesky_pain_search: "bsky.app",
  bluesky_jetstream: "bsky.app",
  mastodon_trends: "mastodon",
  lobsters: "lobste.rs",
  devto: "dev.to",
  stackexchange: "",
  discourse_forums: "",
  apple_appstore_reviews: "apps.apple.com",
  wordpress_support_pain: "wordpress.org",
  atlassian_marketplace_reviews: "marketplace.atlassian.com",
  shopify_app_reviews: "apps.shopify.com",
  firefox_amo_reviews: "addons.mozilla.org",
  github_signals: "github.com",
  serper_pain_dorks: "",
  apify_b2b_reviews: "",
  twitterapi_io_pain: "x.com",
  exa_semantic_discovery: "",
  youtube_pain_comments: "youtube.com",
  idea_boards: "",
  submitted_evidence: "",
};

export const PEOPLE_SOURCE_IDS: readonly string[] = Object.keys(PEOPLE_SOURCES);

const JOB_SOURCES = new Set(["ats_job_boards", "remoteok_jobs", "arbeitnow_jobs"]);

export function sourceRole(source: string): SourceRole {
  if (source in PEOPLE_SOURCES) return "people";
  return JOB_SOURCES.has(source) ? "jobs" : "context";
}

/** The site behind an item, so a Reddit thread found through Google still counts as Reddit. */
function originOf(raw: Pick<RawItemRecord, "source" | "url">): string {
  const fixed = PEOPLE_SOURCES[raw.source];
  if (fixed) return fixed;
  try {
    const host = new URL(raw.url).hostname.replace(/^(?:www|old|m)\./, "");
    return host.endsWith("reddit.com") ? "reddit.com" : host;
  } catch {
    return raw.source;
  }
}

function straightenQuotes(text: string): string {
  return text.replace(/[\u2018\u2019\u201b`´]/g, "'").replace(/[\u201c\u201d«»]/g, '"');
}

/** Text for comparing: typographic variants, letter case and line breaks do not matter. */
export function normalizeForMatch(text: string): string {
  return straightenQuotes(text)
    .toLowerCase()
    .replace(/…/g, "...")
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const MIN_QUOTE_CHARS = 12;
const WORD_CHAR = /[a-z0-9\u00df-\u024f]/;

/** Where the quote starts and ends in the normalised text, or null. It has to be one piece and must not begin or end inside a word. */
function findQuote(quote: string, normalizedText: string): { start: number; end: number } | null {
  const wanted = normalizeForMatch(quote).replace(/^["'.,;:!?\s]+|["'.,;:!?\s]+$/g, "");
  if (wanted.length < MIN_QUOTE_CHARS) return null;
  const cutsWord = (outside: string | undefined, inside: string) => WORD_CHAR.test(outside ?? "") && WORD_CHAR.test(inside);
  for (let start = normalizedText.indexOf(wanted); start !== -1; start = normalizedText.indexOf(wanted, start + 1)) {
    const end = start + wanted.length;
    if (!cutsWord(normalizedText[start - 1], wanted[0]) && !cutsWord(normalizedText[end], wanted[wanted.length - 1])) return { start, end };
  }
  return null;
}

/** True when the quote appears word for word in the text. */
export function isVerbatim(quote: string, text: string): boolean {
  return findQuote(quote, normalizeForMatch(text)) !== null;
}

const FIRST_PERSON = /\b(?:i|i'm|i've|i'd|i'll|we|we're|we've|we'd|we'll|my|our|us|me)\b/i;
const AMOUNT =
  /(?:[$€£]\s?\d[\d,.]*|\b\d[\d,.]*\s?(?:[$€£]|usd|eur|gbp|cad|aud|dollars?|euros?|pounds?|quid|bucks|per (?:month|year|user|seat)|(?:a|\/)\s?(?:mo|month|yr|year)\b))/i;

/** People whose payments are not the speaker's own: "our customers paid", "we pay our staff". */
const OTHERS =
  "(?:customers?|clients?|users?|subscribers?|members?|guests?|buyers?|shoppers?|donors?|tenants?|attendees?|patients?|students?|visitors?|merchants?|sellers?|suppliers?|vendors?|affiliates?|employees?|staff|workers?|drivers?|teachers?|people|everyone|someone|somebody|anyone)";
/** Up to `max` words between the speaker and the verb, as long as nobody else becomes the one who pays. */
const wordsBetween = (max: number) => `(?:(?!(?:who|they|them|he|him|she|her|it|you|${OTHERS})\\b)[\\w']+\\s+){0,${max}}?`;
/** Things that a buyer of software buys. Shops and agencies also buy stock, offices and laptops. */
const SOFTWARE =
  "(?:apps?|plug-?ins?|extensions?|add-?ons?|themes?|software|tools?|licen[cs]es?|subscriptions?|upgrades?|seats?|plans?|(?:premium|pro|paid|full|lifetime|business|enterprise)\\s+(?:version|edition|tier|account))";

/** The speaker is the payer: "we pay", "I'd happily pay", "I was charged", "they billed us", "my money back". */
const SPEAKER_PAYS = [
  new RegExp(`\\b(?:i|we)(?:'m|'re|'ve|'d|'ll)?\\s+${wordsBetween(4)}(?:pay|paid|paying|subscribed?|subscribing|renewed)\\b`, "i"),
  new RegExp(`\\b(?:i|we)(?:'ve|'d)?\\s+${wordsBetween(3)}(?:bought|purchased)\\s+(?:(?:this|it|one|several)\\b|(?:[\\w'-]+\\s+){0,6}?${SOFTWARE}\\b)`, "i"),
  /\b(?:i|we)\s+(?:was|were|got|am|are|being|been|get)\s+(?:[\w']+\s+){0,2}?(?:charged|billed|invoiced)\b/i,
  /\b(?:charged?|charges|charging|bill(?:ed|s|ing)?|invoiced)\s+(?:me|us|(?:my|our)\s+(?:[\w']+\s+){0,2}?(?:cards?|accounts?|bank|paypal|company|business))\b/i,
  /\b(?:my|our) money back\b|\brefund(?:ed)?\s+(?:me|us)\b|\b(?:me|us)\s+(?:a|any|my|our|the)\s+(?:full\s+|partial\s+)?refund\b/i,
  /\b(?:i|we)\b(?:'d)?\s+(?:[\w']+\s+){0,5}?(?:want|need|demand|request|ask|like|expect|deserve|get|got|receive|wait|await)(?:ed|ing|d)?\s+(?:[\w']+\s+){0,4}?(?:a|an|my|our|no|any|full|the|partial)\s+(?:full\s+|partial\s+)?refund(?=\s*(?:[.,;:!)"]|$|\b(?:for|from|and|but|or|because|since|as|either|on|of|in|within|after|before|now|yet|immediately|asap|please|when|while|if|to my|to our|until)\b))/i,
];
/** The same, but only meaningful with an amount: "we spend $400", "it costs us 90 EUR", "our plan is $49". */
const SPEAKER_SPENDS = [
  /\b(?:i|we)(?:'m|'re|'ve|'d|'ll)?\s+(?:[\w']+\s+){0,3}?(?:spend|spent|spending|bought|purchased|upgraded?|budgeted)\b(?!.*\bon\s+(?:[\w'-]+\s+){0,2}?(?:ads?|adverts?|advertising|marketing|inventory|stock|shipping|rent|wages|fuel|food)\b)/i,
  /^(?!.*\b(?:lost|lose|losing|losses|in\s+(?:sales|revenue|orders|fines|penalties|damages))\b).*\bcost(?:s|ing)?\s+(?:me|us)\b/i,
  /\b(?:my|our)\s+(?:[\w']+\s+){0,3}?(?:subscription|plan(?!\s+(?:is|was)\s+to\b)|bill|licen[cs]es?|renewal|budget|premiums?|fees?)\b/i,
];
/** "I don't want to pay", "without paying", "nothing I would pay for", "do we have to pay for this?" */
const NOT_PAYING = [
  /\b(?:do(?:es)?n'?t|didn'?t|do not|did not|won'?t|will not|wouldn'?t|would not|never|not|without|refuse to|can'?t|cannot|no need to|instead of|avoid|rather than|stop(?:ped)?)\s+(?:[\w']+\s+){0,3}(?:pay|paying|paid|spend|spending|buy|buying|subscrib\w+|purchas\w+|charged)\b/i,
  /\b(?:do|does|should|must|will|would) (?:i|we|you) (?:have to |need to |really )?(?:pay|buy|subscribe)\b/i,
  /(?:n't|\bnot|\bno|\bnothing|\bnever|\bhardly|\bdoubt)\b(?:(?!\bbut\b|[.,;:]).)*\b(?:i|we)(?:'d|\s+would)\s+(?:ever\s+)?(?:pay|buy|spend)\b/i,
];
const WHOSE = "(?:my|our|the|your|their|its|a|an|all|each|every|some|these|those|new|\\d+)";
/** Phrases about somebody else's payment, or about no payment at all. They are cut out before the sentence is judged. */
const OTHER_PAYMENTS = [
  // "300 paying customers", but not "we are paying customers"
  new RegExp(`(?<!\\b(?:am|are|is|was|were|be|been|being|as)\\s(?:an?\\s|also\\s|all\\s)?|'(?:m|re)\\s(?:an?\\s|also\\s|all\\s)?)\\bpaying\\s+(?:[\\w-]+\\s+){0,2}?${OTHERS}\\b`, "gi"),
  // "we pay our employees", "charged my customer twice". The "paying (enterprise) customers" that are left here are the speakers themselves.
  new RegExp(`\\b(?!paying\\s+(?:(?!${WHOSE}\\s)[\\w-]+\\s+)?(?:customers?|clients?|users?|subscribers?|members?)\\b)(?:pay(?:s|ing)?|paid|charg(?:e|es|ed|ing)|bill(?:s|ed|ing)?|invoic(?:e|es|ed|ing)|refund(?:s|ed|ing)?)\\s+(?:out\\s+)?(?:${WHOSE}\\s+)?(?:(?!(?:per|for|as|by|to|with|like)\\b)[\\w'-]+\\s+)?${OTHERS}\\b`, "gi"),
  // "I get paid weekly"
  /\b(?:get|gets|getting|got|be|been|being|am|are|is|was|were)\s+(?:[\w']+\s+)?paid\b(?!\s+(?:users?|customers?|subscribers?|members?))/gi,
  /\bpa(?:y|ys|id|ying)\s+(?:(?!for\b)[\w']+\s+){0,2}?(?:attention|heed|respects?|off|back|rent|mortgage|bills?|invoices?|tax(?:es)?|wages|salar(?:y|ies)|debts?)\b/gi,
  /\bpa(?:y|ys|id|ying)\s+(?:the|a)\s+(?:heavy\s+|high\s+)?price\s+for\b/gi,
  /\bsubscrib\w+\s+to\s+(?:[\w']+\s+){0,3}?(?:newsletter|mailing list|channel|updates?|notifications?|threads?|topics?|feeds?|emails?)\b/gi,
];

/** The speaker says that they pay, paid or would pay for a product. Give it a whole sentence: half of one can say the opposite. */
export function statesPayment(text: string): boolean {
  const sentence = OTHER_PAYMENTS.reduce((rest, phrase) => rest.replace(phrase, " … "), straightenQuotes(text));
  if (/\?\s*$/.test(sentence) || NOT_PAYING.some((p) => p.test(sentence))) return false;
  return SPEAKER_PAYS.some((p) => p.test(sentence)) || (AMOUNT.test(sentence) && SPEAKER_SPENDS.some((p) => p.test(sentence)));
}

const WORKAROUND =
  /\b(?:manual(?:ly)?|by hand|spreadsheets?|excel|google sheets?|csv exports?|copy(?:ing)?(?:[ -]and)?[ -]?past\w*|re-?enter\w*|re-?typ\w*|double[ -]entry|custom scripts?|(?:wrote|built|made) (?:a|an|my|our|some) (?:own |custom |small |little |quick )?(?:\w+ )?(?:script|tool|app|plugin|macro|integration|workaround)|workarounds?|virtual assistant|cron ?jobs?)\b|\b\d+\+? ?(?:hours?|hrs?|days?) (?:a|per|every|each|of) ?(?:day|week|month|\w+ing)\b/i;

/** The speaker describes effort they put in because no product does the job. */
export function describesWorkaround(sentence: string): boolean {
  return WORKAROUND.test(sentence);
}

const REQUEST =
  /\b(?:is there (?:a|an|any)|are there any|does anyone know|can anyone recommend|recommend(?:ations?)?|looking for (?:a|an|some)|alternatives? to|any (?:good )?(?:tool|app|plugin|software|solution)|feature request|please add|wish (?:there|it|you|they)|would love (?:a|an|to see))\b/i;

const COMPLAINT =
  /\b(?:broken|breaks?|broke|bugs?|buggy|crash\w*|fail(?:s|ed|ing|ure)?|error|does ?n'?t work|do ?n'?t work|not work(?:ing)?|stopped working|useless|terrible|awful|horrible|worst|frustrat\w*|annoying|nightmare|waste|scam|rip-?off|refund|overpriced|expensive|price (?:hike|increase)|slow|unresponsive|no (?:support|response|reply|way to)|missing|lack(?:s|ing)?|can'?t|cannot|unable|impossible|hate|problem|issue|struggl\w*|lost|losing|wrong|poor|disappoint\w*|cancel\w*|uninstall\w*|unusable|limited|confusing|manual(?:ly)?)\b/i;

const SENTENCE_END = /(?<=[.!?])\s+|\n+/;

export function splitSentences(text: string): string[] {
  return text
    .split(SENTENCE_END)
    .map((s) => s.trim())
    .filter((s) => s.length >= 15);
}

/** The whole sentences that a quote was taken from: "we would pay for it" may follow "I doubt that". */
function sentencesAround(quote: string, text: string): string[] {
  const sentences = text.split(SENTENCE_END).map(normalizeForMatch).filter(Boolean);
  const found = findQuote(quote, sentences.join(" "));
  let end = -1;
  return sentences.filter((sentence) => {
    const start = end + 1;
    end = start + sentence.length;
    return found !== null && start < found.end && end > found.start;
  });
}

export interface EvidenceClaim {
  /** What the model says the person complained about or asked for, word for word. */
  quote?: string | null;
  /** The sentence in which the person says what they pay. */
  moneyQuote?: string | null;
  /** The sentence in which the person describes their workaround. */
  workaroundQuote?: string | null;
  speaker?: string | null;
}

/** Decide what one raw item proves. Without a claim, sentences are picked with patterns. */
export function gradeEvidence(raw: RawItemRecord, claim?: EvidenceClaim): AtomEvidence {
  const role = sourceRole(raw.source);
  const text = `${raw.title}\n${raw.body}`;
  const base = {
    voice: voiceOf(raw),
    origin: originOf(raw),
    anchor: metaText(raw, "anchor"),
    thread: metaText(raw, "thread"),
    votes: Math.max(0, Number(raw.metadata?.votes) || 0),
    requestNote: metaText(raw, "requestNote"),
    settled: metaText(raw, "settled"),
  };

  if (role !== "people") {
    return {
      ...base,
      kind: role === "jobs" ? "spend" : "context",
      moneyLevel: role === "jobs" ? 2 : 0,
      quote: truncate(raw.title, 280),
      proof: null,
      verified: true,
      speaker: "observer",
    };
  }

  const sentences = splitSentences(raw.body);
  const real = (quote: string | null | undefined) => (quote && isVerbatim(quote, text) ? quote.trim() : null);

  const claimed = claim ? real(claim.quote) : pickSentence(sentences, raw.title);
  const quote = claimed ?? pickSentence(sentences, raw.title) ?? sentences[0] ?? raw.title;
  const payment = claim ? real(claim.moneyQuote) : (sentences.find(statesPayment) ?? null);
  const workaround = claim ? real(claim.workaroundQuote) : (sentences.find(describesWorkaround) ?? null);
  const speaker = speakerOf(raw, claim);

  let kind: EvidenceKind = base.votes > 0 || REQUEST.test(quote) ? "request" : "complaint";
  let moneyLevel: MoneyLevel = 1;
  let proof: string | null = null;
  if (speaker === "vendor" || speaker === "observer") {
    // Staff often write a request down for their customers. The votes on it are still the customers' own.
    if (speaker === "vendor" || base.votes === 0) kind = "context";
    moneyLevel = 0;
  } else if (payment && sentencesAround(payment, text).some(statesPayment)) {
    kind = "spend";
    moneyLevel = 4;
    proof = payment;
  } else if (workaround && describesWorkaround(workaround)) {
    kind = "workaround";
    moneyLevel = 2;
    proof = workaround;
  }

  return {
    ...base,
    kind,
    moneyLevel,
    quote: truncate(quote, 400),
    proof: proof && truncate(proof, 400),
    verified: claimed !== null,
    speaker,
  };
}

function metaText(raw: RawItemRecord, key: string): string | null {
  const value = raw.metadata?.[key];
  return typeof value === "string" && value ? value : null;
}

function speakerOf(raw: RawItemRecord, claim: EvidenceClaim | undefined): SpeakerRole {
  // A role the site itself shows (partner badge, staff flag, verified reviewer) beats the model's guess
  const known = raw.metadata?.speaker;
  const role = typeof known === "string" ? known : claim?.speaker;
  return role === "customer" || role === "vendor" || role === "observer" ? role : "unknown";
}

/** The name in one spelling, or null when it does not tell people apart. */
export function authorName(author: string | null | undefined): string | null {
  const name = author?.trim().toLowerCase();
  return name && name !== "anonymous" ? name : null;
}

/** The page behind a link to a single post or comment on it. */
export function pageOf(url: string): string {
  if (!URL.canParse(url)) return url;
  const { hostname, pathname, searchParams } = new URL(url);
  const reddit = /\/comments\/\w+/.exec(pathname)?.[0];
  const discourse = /\/t\/(?:(?!\d+(?:\/|$))[^/]+\/)?(\d+)/.exec(pathname)?.[1];
  const path = reddit ?? (discourse ? `/t/${discourse}` : pathname.replace(/\/+$/, ""));
  const id = searchParams.get("id"); // Hacker News
  return `${hostname.replace(/^(?:www|old|m)\./, "")}${path}${id ? `?id=${id}` : ""}`.toLowerCase();
}

const voiceId = (origin: string, who: string) => sha256(`${origin}|${who}`).slice(0, 16);
/** An agent can copy several sentences of one post, so without a name everything on that page is one person. */
const namelessVoice = (origin: string, url: string) => voiceId(origin, `page:${pageOf(url)}`);

function voiceOf(raw: RawItemRecord): string {
  const author = authorName(raw.author);
  if (!author && raw.source === "submitted_evidence") return namelessVoice(originOf(raw), raw.url);
  return voiceId(originOf(raw), author ? `author:${author}` : `item:${raw.source}:${raw.externalId}`);
}

/** The sentence that most looks like a complaint or request, or null when none does. */
function pickSentence(sentences: string[], title: string): string | null {
  const candidates = [...sentences.filter((s) => s.length <= 400), title.replace(/^\[[^\]]+\]\s*/, "")];
  const score = (text: string) => {
    const s = straightenQuotes(text);
    return (COMPLAINT.test(s) ? 2 : 0) + (REQUEST.test(s) ? 2 : 0) + (FIRST_PERSON.test(s) ? 1 : 0);
  };
  let best: string | null = null;
  for (const s of candidates) if (score(s) >= 2 && (!best || score(s) > score(best))) best = s;
  return best;
}

// ---------------------------------------------------------------------------
// Theme assessment
// ---------------------------------------------------------------------------

/** Older statements are neither collected nor used in themes. */
export const THEME_WINDOW_DAYS = 365;
export const MIN_VOICES = 3;
/** A click is cheaper than a written complaint, so this many votes count as one person who spoke up. */
export const VOTES_PER_VOICE = 5;
export const MIN_MONEY_LEVEL: MoneyLevel = 3;
export const MAX_EVIDENCE_AGE_DAYS = 180;
/** On the auditor's 1-5 scale, 3 means "same area, different problems". */
const MIN_COHERENCE = 3;
/** Reviews a paid-only product needs before it counts as "paying customers observed". */
const MIN_PAID_REVIEWS = 5;

export const MONEY_LEVEL_LABEL: Record<MoneyLevel, string> = {
  0: "no money evidence",
  1: "complaints or requests only",
  2: "a workaround that costs time or labour",
  3: "a product with paid plans exists",
  4: "a buyer says what they pay or would pay",
  5: "paying customers observed",
};

/** Problems that only annoy people come after those that cost them money, customers or hours. */
export const FRICTION_FACTOR = 0.8;

/** What a product page proves on its own. */
export function productMoneyLevel(product: MarketProduct): MoneyLevel {
  if (product.pricing === "free" || product.pricing === "unknown") return 0;
  return product.pricing === "paid" && product.reviewCount >= MIN_PAID_REVIEWS ? 5 : 3;
}

/** The minimum number of reviewers who must have given 3 stars or fewer for this average to be possible. */
export function minUnhappyReviewers(rating: number | null, reviewCount: number): number {
  return rating === null ? 0 : Math.ceil(Math.max(0, (reviewCount * (4 - rating)) / 3));
}

/** The products that people with the problem use, the most common first. */
export function productAnchors(atoms: SignalAtomRecord[]): string[] {
  const counts = new Map<string, number>();
  for (const a of atoms.filter(isDemand)) {
    const anchor = a.evidence!.anchor;
    if (anchor) counts.set(anchor, (counts.get(anchor) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([anchor]) => anchor);
}

/** The product that at least 40% of a theme's statements are about, if there is one. */
export function productAnchor(atoms: SignalAtomRecord[]): string | null {
  const statements = atoms.filter(isDemand);
  const top = productAnchors(atoms)[0];
  return top && statements.filter((a) => a.evidence!.anchor === top).length / statements.length >= 0.4 ? top : null;
}

/** Products whose customers look for add-ons in the same place are one market. Other products are their own. */
export function marketOf(anchor: string): string {
  if (/^(?:atlassian:|platform:(?:jira|jsm|confluence)$)/.test(anchor)) return "atlassian";
  if (/^(?:wporg|woocommerce):/.test(anchor)) return "wordpress";
  if (/^(?:shopify:|platform:shopify$)/.test(anchor)) return "shopify";
  return anchor;
}

/** Somebody with the problem said this, and it was found in the source. */
export function isCustomerVoice(atom: SignalAtomRecord): boolean {
  const e = atom.evidence;
  return Boolean(e?.verified && e.moneyLevel >= 1 && e.speaker !== "vendor" && e.speaker !== "observer" && e.kind !== "context" && sourceRole(atom.source) === "people");
}

/** Statements that show demand: what customers say, and requests that they voted for, whoever wrote those down. */
export function isDemand(atom: SignalAtomRecord): boolean {
  const e = atom.evidence;
  return isCustomerVoice(atom) || Boolean(e?.verified && e.votes > 0 && e.speaker !== "vendor");
}

/** Demand that is still open. Once the vendor has settled a request, neither its votes nor the replies to it count. */
export function openDemand(atoms: SignalAtomRecord[]): SignalAtomRecord[] {
  const settled = new Set(atoms.filter((a) => a.evidence?.settled).map(requestOf));
  return atoms.filter((a) => isDemand(a) && !settled.has(requestOf(a)));
}

const requestOf = ({ evidence, rawItemId }: SignalAtomRecord) => evidence?.thread ?? `item:${rawItemId}`;

/** Different people. A submitted quote without a name may be by anybody who is counted for the same page already. */
export function countVoices(atoms: SignalAtomRecord[]): number {
  const isNameless = (a: SignalAtomRecord) => a.source === "submitted_evidence" && a.evidence!.voice === namelessVoice(a.evidence!.origin, a.sourceUrl);
  const statements = atoms.filter(isCustomerVoice);
  const named = statements.filter((a) => !isNameless(a));
  const theirPages = new Set(named.map((a) => pageOf(a.sourceUrl)));
  const others = statements.filter((a) => isNameless(a) && !theirPages.has(pageOf(a.sourceUrl)));
  return new Set([...named, ...others].map((a) => a.evidence!.voice)).size;
}

/** Votes on the requests among these items. */
export function countVotes(atoms: SignalAtomRecord[]): number {
  const byRequest = new Map<string, number>();
  for (const a of atoms.filter(isDemand)) {
    const { votes } = a.evidence!;
    if (votes > 0) byRequest.set(requestOf(a), Math.max(byRequest.get(requestOf(a)) ?? 0, votes));
  }
  return [...byRequest.values()].reduce((sum, votes) => sum + votes, 0);
}

/** How many people want this solved: everyone who said so, plus a share of those who only voted. */
export function countPeople({ voices, votes }: { voices: number; votes: number }): number {
  return voices + Math.floor(votes / VOTES_PER_VOICE);
}

export interface AssessInput {
  atoms: SignalAtomRecord[];
  products?: MarketProduct[];
  /** By product: how many unhappy people were read about it, whatever their problem. */
  unhappyRead?: Map<string, number>;
  excludedDomains?: string[];
  /** How well the items fit together, 1-5. The note says why no model has confirmed that they share a problem. */
  coherence?: { score: number; note: string | null };
  /** Without it a problem that passes everything else still counts as unchecked. */
  check?: ThemeCheck;
  /** What a brief or its critic found wrong with the evidence. */
  objection?: EvidenceAssessment["objection"];
  now?: Date;
}

/** Money 35, people 30, unhappy paying customers 15, recency 10, independent places 10. */
const MONEY_POINTS: Record<MoneyLevel, number> = { 0: 0, 1: 0, 2: 10, 3: 20, 4: 27, 5: 35 };
/** Ten times as many people add the same number of points: 3 people get 12, 10 get 18, 100 get 30. */
const peoplePoints = (people: number) => (people === 0 ? 0 : Math.min(30, 6 + 12 * Math.log10(people)));
/** A paid product where this share of reviewers is unhappy gets full marks. */
const FULL_MARKS_UNHAPPY_SHARE = 0.3;

export function assessEvidence({ atoms, products = [], unhappyRead, excludedDomains = [], coherence, check, objection, now = new Date() }: AssessInput): EvidenceAssessment {
  const people = openDemand(atoms);
  const voices = countVoices(people);
  const votes = countVotes(people);
  const demand = countPeople({ voices, votes });
  const moneyLevel = Math.max(
    0,
    ...people.map((a) => a.evidence!.moneyLevel),
    ...atoms.filter((a) => sourceRole(a.source) === "jobs").map((a) => a.evidence?.moneyLevel ?? 0),
    ...products.map(productMoneyLevel),
  ) as MoneyLevel;
  const origins = [...new Set(people.map((a) => a.evidence!.origin))].sort();
  const dates = people.map((a) => a.publishedAt.slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const newestAt = dates.at(-1) ?? null;
  const ageDays = newestAt ? Math.max(0, (now.getTime() - Date.parse(newestAt)) / 86_400_000) : Number.POSITIVE_INFINITY;

  const excluded = findExcludedDomain(atoms, excludedDomains);
  const settled = atoms.find((a) => a.evidence?.settled)?.evidence?.settled;
  const gates: EvidenceGate[] = [
    {
      id: "voices",
      passed: demand >= MIN_VOICES,
      detail:
        demand < MIN_VOICES
          ? `Only ${voices} of ${MIN_VOICES} different people with a checked quote${votes > 0 ? `, and ${votes} votes` : ""}`
          : voices === 0
            ? `${votes.toLocaleString("en-US")} votes, but no customer has described it in a checked quote`
            : `${voices} different ${voices === 1 ? "person" : "people"}, quotes checked against the source${votes > 0 ? `, and ${votes.toLocaleString("en-US")} votes` : ""}`,
    },
    {
      id: "money",
      passed: moneyLevel >= MIN_MONEY_LEVEL,
      detail:
        moneyLevel >= MIN_MONEY_LEVEL
          ? `Level ${moneyLevel}: ${MONEY_LEVEL_LABEL[moneyLevel]}`
          : `Level ${moneyLevel} (${MONEY_LEVEL_LABEL[moneyLevel]}); needs a paid product or a buyer who says what they pay`,
    },
    {
      id: "recent",
      passed: ageDays <= MAX_EVIDENCE_AGE_DAYS,
      detail: newestAt ? `Newest statement is from ${newestAt}${ageDays <= MAX_EVIDENCE_AGE_DAYS ? "" : `, more than ${MAX_EVIDENCE_AGE_DAYS} days ago`}` : "No dated statement",
    },
    {
      id: "allowed",
      passed: excluded === null,
      detail: excluded === null ? "Not in an excluded domain" : `In your excluded domain "${excluded}"`,
    },
  ];
  // Said only when it decides the matter: what other people want may still be open
  if (settled && demand < MIN_VOICES) gates.push({ id: "open", passed: false, detail: `The vendor is building this, has shipped it or has closed the request (${settled})` });
  if (coherence && coherence.score < MIN_COHERENCE) gates.push({ id: "coherent", passed: false, detail: "The items describe different problems" });
  else if (coherence?.note) gates.push({ id: "coherent", passed: false, detail: coherence.note, unchecked: true });
  if (objection) gates.push({ id: objection.gate, passed: false, detail: objection.detail });

  if (check) {
    gates.push({
      id: "solvable",
      passed: check.solvable,
      detail: `${check.solvable ? "Someone other than the vendor could solve this" : "Only the vendor can solve this"} (${check.reason.replace(/\.$/, "")})`,
    });
  } else if (gates.every((g) => g.passed)) {
    gates.push({ id: "solvable", passed: false, detail: "No model has said yet whether someone other than the vendor could solve this", unchecked: true });
  }

  const reviewers = products.reduce((n, p) => n + p.reviewCount, 0);
  const unhappy = products.reduce((n, p) => n + p.unhappyCount, 0);
  const paid = products.some((p) => productMoneyLevel(p) >= 3);
  const months = new Set(dates.map((d) => d.slice(0, 7))).size;
  const score =
    MONEY_POINTS[moneyLevel] +
    peoplePoints(demand) +
    (paid && reviewers > 0 ? 15 * Math.min(1, unhappy / reviewers / FULL_MARKS_UNHAPPY_SHARE) : 0) +
    (ageDays <= 30 ? 5 : ageDays <= 90 ? 3 : 0) +
    (months >= 3 ? 5 : months === 2 ? 3 : 0) +
    (origins.length >= 3 ? 10 : origins.length === 2 ? 6 : 0);

  const main = productAnchor(people);
  // On an idea board every request is about something else, so a share of its writers would mean nothing
  const mainName = products.find((p) => p.anchor === main && p.reviewCount > 0)?.name;
  const share = main && mainName ? { product: mainName, people: countVoices(people.filter((a) => a.evidence?.anchor === main)), of: unhappyRead?.get(main) ?? 0 } : null;

  return {
    score: Math.round(score),
    moneyLevel,
    voices,
    votes,
    ...(check ? { stakes: check.stakes } : {}),
    ...(share && share.of >= share.people && share.people > 0 ? { share } : {}),
    origins,
    newestAt,
    products,
    gates,
    passed: gates.every((g) => g.passed),
    ...(objection ? { objection } : {}),
  };
}

/** Words that name the same excluded field. Any one of them is enough. */
const DOMAIN_SYNONYMS = [["gambling", "betting", "casino", "sportsbook", "bookmaker", "poker", "wagering"]];

/** The excluded domain that at least a third of the theme's items mention, or null. */
function findExcludedDomain(atoms: SignalAtomRecord[], excludedDomains: string[]): string | null {
  const texts = atoms.map((a) => ` ${`${a.summary} ${a.quoteEvidence} ${a.incumbentOrTool} ${a.keywords.join(" ")}`.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `);
  const mentions = (words: string[]) => texts.filter((t) => words.every((w) => t.includes(` ${w} `) || t.includes(` ${w}s `))).length;
  for (const domain of excludedDomains) {
    for (const phrase of domain.toLowerCase().split(/[/,]| or /)) {
      const words = phrase.split(/[^a-z0-9]+/).filter((w) => w.length > 2);
      if (words.length === 0) continue;
      const synonyms = DOMAIN_SYNONYMS.find((group) => words.some((w) => group.includes(w)));
      const hits = synonyms ? Math.max(...synonyms.map((w) => mentions([w]))) : mentions(words);
      if (hits > 0 && hits / atoms.length >= 1 / 3) return domain;
    }
  }
  return null;
}
