import type { EvidenceAssessment, IdeaLens, MarketProduct, SignalAtomRecord } from "../types.js";
import { truncate } from "../utils/text.js";
import { MONEY_LEVEL_LABEL, openDemand } from "./evidence.js";

/**
 * The evidence behind one theme, numbered so that a model has to say what each claim rests on:
 * E = a statement by someone with the problem, P = a product these people use, M = a product found by a
 * marketplace search, C = context.
 */
export interface EvidencePack {
  statements: Array<{ ref: string; atom: SignalAtomRecord }>;
  products: Array<{ ref: string; product: MarketProduct }>;
  matches: Array<{ ref: string; product: MarketProduct }>;
  context: Array<{ ref: string; atom: SignalAtomRecord }>;
}

const MAX_STATEMENTS = 24;
const MAX_CONTEXT = 6;

export function buildEvidencePack(
  atoms: SignalAtomRecord[],
  products: MarketProduct[],
  max: { statements: number; context: number } = { statements: MAX_STATEMENTS, context: MAX_CONTEXT },
): EvidencePack {
  // Requests with votes first, then the strongest money evidence, then the newest. One statement per person
  // until everyone has had a turn.
  const demand = openDemand(atoms).sort(
    (a, b) =>
      b.evidence!.votes - a.evidence!.votes || b.evidence!.moneyLevel - a.evidence!.moneyLevel || b.publishedAt.localeCompare(a.publishedAt),
  );
  const seen = new Set<string>();
  const first = demand.filter((a) => !seen.has(a.evidence!.voice) && seen.add(a.evidence!.voice));
  const repeats = demand.filter((a) => !first.includes(a));
  const others = atoms.filter((a) => !demand.includes(a));
  return {
    statements: [...first, ...repeats].slice(0, max.statements).map((atom, i) => ({ ref: `E${i + 1}`, atom })),
    products: products.map((product, i) => ({ ref: `P${i + 1}`, product })),
    matches: [],
    context: others.slice(0, max.context).map((atom, i) => ({ ref: `C${i + 1}`, atom })),
  };
}

export function formatPrice(p: MarketProduct): string {
  if (p.pricing === "free") return "free";
  if (p.pricing === "unknown") return "price unknown";
  if (p.priceFrom === null) return p.pricing === "freemium" ? "free version plus paid plans, prices not shown" : "has paid plans, price not shown";
  const currency = p.currency ? ` ${p.currency}` : "";
  const period = p.period ? PERIOD_LABEL[p.period] : "";
  const forTeams = p.price100Users ? ` for the smallest team, ${p.price100Users.toLocaleString("en-US")}${currency} per year for 100 users` : "";
  return `from ${p.priceFrom}${currency}${period}${forTeams}${p.pricing === "freemium" ? ", has a free plan" : ", no free plan"}`;
}

const PERIOD_LABEL = { month: " per month", user_month: " per user and month", year: " per year", once: " once" } as const;

export function describeProduct(p: MarketProduct): string {
  const rating =
    p.reviewCount > 0
      ? `; ${p.rating === null ? "?" : p.rating.toFixed(1)} stars from ${p.reviewCount.toLocaleString("en-US")} reviews${p.unhappyCount > 0 ? `, at least ${p.unhappyCount.toLocaleString("en-US")} of them 3 stars or fewer` : ""}`
      : p.marketplace === "platform"
        ? ""
        : "; no reviews";
  const installs = p.installs ? `; ${p.installs.toLocaleString("en-US")} installs` : "";
  return `${p.name} (${p.marketplace}): ${formatPrice(p)}${rating}${installs}`;
}

/** What is known about paying, in facts only. */
export function describeMoneyEvidence(evidence: EvidenceAssessment, pack: EvidencePack, sameJob: MarketProduct[] = []): string {
  const products = [...pack.matches.filter(({ product }) => sameJob.includes(product)), ...pack.products]
    .filter(({ product }) => product.pricing !== "free" && product.pricing !== "unknown")
    .slice(0, 3)
    .map(({ ref, product }) => `${describeProduct(product)} [${ref}].`);
  const buyers = pack.statements
    .filter(({ atom }) => atom.evidence!.moneyLevel >= 4 && atom.evidence!.proof)
    .slice(0, 3)
    .map(({ ref, atom }) => `"${truncate(atom.evidence!.proof!, 180)}" [${ref}].`);
  if (products.length + buyers.length === 0) {
    return `No payment evidence yet (${MONEY_LEVEL_LABEL[evidence.moneyLevel]}).`;
  }
  return [...products, ...buyers].join(" ");
}

function formatStatement(ref: string, atom: SignalAtomRecord): string {
  const e = atom.evidence!;
  const proofLabel = e.moneyLevel >= 4 ? "About paying" : "What they do instead";
  const what = `${atom.publishedAt.slice(0, 10)}${e.votes > 0 ? `, request with ${e.votes.toLocaleString("en-US")} votes` : ""}`;
  return [
    `[${ref}] ${what}, ${e.origin}${atom.incumbentOrTool !== "None" ? `, about ${atom.incumbentOrTool}` : ""}: "${e.quote}"`,
    ...(e.requestNote ? [`     Status: ${e.requestNote}`] : []),
    ...(e.proof && e.proof !== e.quote ? [`     ${proofLabel}: "${e.proof}"`] : []),
    `     Summary: ${atom.summary}`,
    `     ${atom.sourceUrl}`,
  ].join("\n");
}

function formatProduct({ ref, product }: { ref: string; product: MarketProduct }): string {
  const about = product.about ? `\n     In their words: "${truncate(product.about.replace(/\s+/g, " "), 200)}"` : "";
  return `[${ref}] ${describeProduct(product)}${about}\n     ${product.url}`;
}

export function formatPackSections(pack: EvidencePack): string {
  const sections: string[] = [];
  if (pack.products.length > 0) {
    sections.push(`## Products these people use\n${pack.products.map(formatProduct).join("\n")}`);
  }
  if (pack.matches.length > 0) {
    sections.push(
      `## Products found by a marketplace search\nThey match the search words. Whether they do this job well is not checked.\n${pack.matches.map(formatProduct).join("\n")}`,
    );
  }
  sections.push(
    `## Statements from people with the problem\nQuotes were found word for word on the page.\n${
      pack.statements.map(({ ref, atom }) => formatStatement(ref, atom)).join("\n") || "None."
    }`,
  );
  if (pack.context.length > 0) {
    sections.push(
      `## Context\nNews, launches, job ads, sales pitches, requests that the vendor has settled, and statements that could not be checked. They do not prove demand.\n${pack.context
        .map(({ ref, atom }) => {
          const settled = atom.evidence?.settled ? ` (settled: ${atom.evidence.settled})` : "";
          return `[${ref}] ${atom.publishedAt.slice(0, 10)}, ${atom.source}: ${truncate(atom.summary, 200)}${settled}\n     ${atom.sourceUrl}`;
        })
        .join("\n")}`,
    );
  }
  return sections.join("\n\n");
}

export function formatAssessment(evidence: EvidenceAssessment): string {
  return [
    `- Evidence score: ${evidence.score}/100 (how well demand is proven, not a chance of success)`,
    ...(evidence.share
      ? [`- ${evidence.share.people} of the ${evidence.share.of} unhappy ${evidence.share.product} customers read in the last 12 months have this problem`]
      : []),
    ...evidence.gates.map((g) => `- ${g.passed ? "Passed" : g.unchecked ? "Not checked" : "Missing"}: ${g.detail}`),
  ].join("\n");
}

export function formatFounder(lens: IdeaLens): string {
  return [
    `- Builder: ${lens.builderMode.replace("_", " ")}; first sellable version within ${lens.maxMvpWeeks} weeks`,
    `- Business models: ${lens.preferredModels.join(", ")}`,
    `- Preferred price range: ${lens.targetPriceBand}`,
    `- Excluded: ${lens.excludedDomains.join("; ") || "nothing"}`,
    ...(lens.customFocus ? [`- Focus: ${lens.customFocus}`] : []),
    ...(lens.founderProfile ? [`- Profile: ${lens.founderProfile}`] : []),
  ].join("\n");
}
