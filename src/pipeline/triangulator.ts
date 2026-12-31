import type { KnownProblem, SignalRepository } from "../db/repository.js";
import { denseCosineSimilarity, type EmbeddingClient } from "../llm/embeddings.js";
import type { LlmClient } from "../llm/provider.js";
import type { EvidenceAssessment, MarketProduct, PillarId, SignalAtomRecord, SignalVector, ThemeCheck, TriangulatedCluster } from "../types.js";
import {
  buildTfIdfVectors,
  concreteTokens,
  cosineSimilarity,
  isInformativeKeyword,
  slugify,
  stripIndustrySuffix,
  tokenize,
  truncate,
} from "../utils/text.js";
import {
  assessEvidence,
  FRICTION_FACTOR,
  isDemand,
  marketOf,
  MONEY_LEVEL_LABEL,
  productAnchor,
  productAnchors,
  THEME_WINDOW_DAYS,
} from "./evidence.js";
import { groupByProblem, LINES_PER_CALL } from "./grouping.js";
import { identifyProblems, problemHash, problemKey } from "./identity.js";
import { screenThemes } from "./screen.js";

/** Statements that one run groups, the newest first. */
const MAX_STATEMENTS = 4_000;
/** News, launches, job ads and sales pitches to pick the context of a theme from. */
const MAX_CONTEXT_ITEMS = 1_000;
/** Comparing every pair by wording gets slow beyond this. */
const MAX_COMPARED_ATOMS = 750;
const DEFAULT_MAX_THEMES = 60;
/** One busy idea board must not crowd out every other market. */
const MAX_THEMES_PER_MARKET = 20;
const MAX_CONTEXT_PER_THEME = 4;
/** Problems that a founder can solve get briefs first. */
const VENDOR_ONLY_FACTOR = 0.4;
/** The most model calls that grouping and screening make for a full window of statements. */
export const GROUPING_CALLS = Math.ceil(MAX_STATEMENTS / LINES_PER_CALL) + 4;
/** Reason why a group that no model has looked at proves nothing. */
const BY_WORDING_ONLY = "Grouped by similar wording; no model has checked that these people share a problem";

export interface TriangulateOptions {
  maxStatements?: number;
  similarityThreshold?: number;
  maxClusterSize?: number;
  maxClusters?: number;
  /** Finds the problems that several people share. Without it, items are grouped by similar wording. */
  llm?: LlmClient;
  /** Sorts out problems that only the vendor can solve. */
  screenLlm?: LlmClient;
  /** Semantic embeddings for grouping by similar wording (Cloudflare AI / OpenRouter / Gemini / Ollama). */
  embedder?: EmbeddingClient;
  onWarning?: (message: string) => void;
  now?: Date;
}

interface Group {
  atoms: SignalAtomRecord[];
  /** The shared problem as a model described it, or null when the items only have similar wording. */
  problem: string | null;
  /** The stored problem that this group was built around. */
  known?: KnownProblem;
  /** 1-5; 4 means the same problem in slightly different settings. */
  coherence: number;
}

/** Mega-brands that appear incidentally in unrelated text ("Google Sheets", "Amazon shipping", …). */
const BROAD_INCUMBENTS = new Set(["google", "amazon", "apple", "microsoft", "meta", "excel"]);

/** Minimum lexical cosine before any TF-IDF boost/merge may happen. */
const MIN_LEXICAL_SIM = 0.08;
/** Minimum semantic embedding cosine for two atoms to link without an incumbent match. */
const MIN_EMBED_SIM = 0.63;
/** Lower semantic floor allowed when paired with an exact non-broad incumbent or >=2 shared domain tokens. */
const MIN_EMBED_ASSISTED_SIM = 0.53;
/** Minimum average similarity floor inside an agglomerative merge (prevents transitive chaining). */
const MIN_CHAIN_FLOOR_EMBED = 0.46;
const MIN_CHAIN_FLOOR_TFIDF = 0.04;

function normalizeIncumbent(name: string): string | null {
  const n = (name || "").trim().toLowerCase();
  if (!n || n === "none" || n === "n/a" || n === "unknown") return null;
  return n;
}

function normalizeJurisdiction(j?: string): string {
  const clean = (j || "global").trim().toUpperCase();
  return clean && clean !== "GLOBAL" && clean !== "NONE" ? clean : "GLOBAL";
}

function buildProblemEmbeddingText(atom: SignalAtomRecord, cleanSummary: string): string {
  const job = atom.jobToBeDone || cleanSummary;
  const friction = atom.brokenConstraint || truncate(atom.quoteEvidence, 140);
  const inc = normalizeIncumbent(atom.incumbentOrTool) ? atom.incumbentOrTool : "None";
  return `Job: ${job} | Friction: ${friction} | Tool: ${inc} | Buyer: ${atom.buyerType || "b2b_smb"}`;
}

/**
 * Group statements into themes and rank them by how well their demand is proven.
 *
 * A theme is one specific problem, not one product: five people who are unhappy with the same app for five
 * reasons prove nothing. A model finds the shared problems; code checks the ids and counts the people.
 * Without a model, items are grouped by similar wording, which is a much weaker test.
 *
 * Problems from earlier runs keep their statements and their identity. Those shown to the user are checked
 * again in every run, whatever their rank.
 */
export async function triangulateSignals(
  repo: SignalRepository,
  options: TriangulateOptions = {},
): Promise<TriangulatedCluster[]> {
  const now = options.now ?? new Date();
  const since = new Date(now.getTime() - THEME_WINDOW_DAYS * 86_400_000).toISOString();
  const warn = options.onWarning ?? (() => {});
  const [stored, context] = await Promise.all([repo.listKnownProblems(), repo.listThemeAtoms("context", since, MAX_CONTEXT_ITEMS)]);
  const demand = await loadDemand(repo, stored, since, options.maxStatements ?? MAX_STATEMENTS, warn);
  if (demand.length + context.length === 0) return repo.replaceClusters([]);

  const products = new Map((await repo.listPaidProducts({ anchors: productAnchors(demand) })).map((p) => [p.anchor, p]));
  const vocabulary = readVocabulary([...demand, ...context]);

  const found = await groupByProblem(demand, stored, options.llm);
  if (found.error) {
    warn(`${found.unread.length} of ${demand.length} statements were grouped by similar wording only, because the model failed: ${found.error}`);
  }
  const groups: Group[] = found.groups.map((g) => ({ ...g, atoms: [...g.atoms, ...contextFor(g.atoms, context)], coherence: 4 }));
  if (found.unread.length > 1) {
    if (found.unread.length > MAX_COMPARED_ATOMS) warn(`${found.unread.length - MAX_COMPARED_ATOMS} statements were not grouped at all, because no model could read them`);
    groups.push(...(await groupBySimilarity(repo, [...found.unread, ...context].slice(0, MAX_COMPARED_ATOMS), vocabulary, options)));
  }

  const hashes = identifyProblems(groups.map((g) => ({ statements: g.atoms.filter(isDemand).map((a) => a.rawItemId), known: g.known })), stored);
  const checks = await repo.getThemeChecks(hashes);
  const assess = (group: Group, check: ThemeCheck | undefined) => {
    const evidence = assessEvidence({
      atoms: group.atoms,
      products: productsOf(group.atoms, products),
      coherence: { score: group.coherence, note: group.problem ? null : BY_WORDING_ONLY },
      check,
      now,
    });
    return { evidence, score: themeScore(evidence, group.coherence, check) };
  };
  const all = groups.map((group, i) => ({ group, hash: hashes[i], ...assess(group, checks.get(hashes[i])) })).sort((a, b) => b.score - a.score);

  // What the user dismissed takes no place among the themes. It still collects its statements, or they would come back as a new problem.
  const dismissed = new Set(stored.filter((p) => p.dismissed).map((p) => problemHash(p.opportunityKey)));
  await repo.saveOpportunityItems(
    all.filter((t) => dismissed.has(t.hash)).map((t) => ({ opportunityKey: problemKey(t.hash), rawItemIds: t.group.atoms.map((a) => a.rawItemId) })),
  );
  const open = all.filter((t) => !dismissed.has(t.hash));
  const best = new Set(open.filter(perMarket(MAX_THEMES_PER_MARKET, (t) => t.group.atoms)).slice(0, options.maxClusters ?? DEFAULT_MAX_THEMES));
  const listed = new Set(stored.filter((p) => p.listed).map((p) => problemHash(p.opportunityKey)));
  const themes = open.filter((t) => best.has(t) || listed.has(t.hash));

  if (options.screenLlm?.enabled) {
    const unscreened = themes.filter(({ evidence }) => evidence.gates.every((g) => g.passed || (g.id === "solvable" && g.unchecked)) && !evidence.passed);
    const screened = await screenThemes(unscreened.map((t) => ({ hash: t.hash, problem: t.group.problem ?? "", atoms: t.group.atoms })), options.screenLlm);
    await repo.saveThemeChecks(screened.checks);
    const missing = unscreened.length - screened.checks.size;
    if (missing > 0) {
      warn(`${missing} of ${unscreened.length} themes were not screened for problems that only the vendor can solve: ${screened.error ?? "the model left them out"}`);
    }
    for (const t of themes) {
      const check = screened.checks.get(t.hash);
      if (check) Object.assign(t, assess(t.group, check));
    }
    themes.sort((a, b) => b.score - a.score);
  }

  const usedSlugs = new Set<string>();
  const clusters = themes.map(({ group, evidence, hash, score }) => {
    const { atoms: members, problem, known, coherence } = group;
    const pillars = [...new Set(members.map((a) => a.pillar))] as PillarId[];
    const vectors = [...new Set(members.map((a) => a.signalVector))] as SignalVector[];
    const topKeywords = byFrequency(members.flatMap((a) => vocabulary.keywords.get(a.id) ?? []))
      .filter(isInformativeKeyword)
      .slice(0, 8);
    const industries = byFrequency(members.map((a) => a.industry))
      .filter((industry, _i, all) => industry !== "Cross-Industry / General" || all.length === 1)
      .slice(0, 3);

    const product = products.get(productAnchor(members) ?? "")?.name ?? mostCommonIncumbent(members.filter(isDemand));
    const title = known?.name ?? (problem ? nameWithProduct(problem, product) : buildClusterTitle(topKeywords, product, vocabulary.templateWords));
    let slug = slugify(title);
    for (let suffix = 2; usedSlugs.has(slug); suffix++) slug = `${slugify(title)}-${suffix}`;
    usedSlugs.add(slug);

    return {
      slug,
      title,
      themeSummary: buildThemeSummary(evidence, topKeywords),
      industries,
      pillars,
      vectors,
      pillarCount: pillars.length,
      vectorCount: vectors.length,
      atomCount: members.length,
      triangulationScore: Math.round(score * 10) / 10,
      topKeywords,
      atomIds: members.map((a) => a.id),
      coherenceScore: coherence,
      coherenceNote: problem ? null : BY_WORDING_ONLY,
      clusterHash: hash,
    };
  });
  return repo.replaceClusters(clusters);
}

/**
 * The newest statements that show demand, and those of established problems beyond the limit. When nobody has
 * written about a listed problem for a year, its old statements come along, or it would stay listed unchecked.
 */
async function loadDemand(
  repo: SignalRepository,
  stored: KnownProblem[],
  since: string,
  limit: number,
  warn: (message: string) => void,
): Promise<SignalAtomRecord[]> {
  const newest = await repo.listThemeAtoms("demand", since, limit + 1);
  const demand = newest.slice(0, limit);
  const isCut = newest.length > limit;
  if (isCut) warn(`Only the newest ${limit.toLocaleString("en-US")} statements were grouped; older ones count only for problems that are known already`);

  const loaded = new Set(demand.map((a) => a.rawItemId));
  const incomplete = stored.filter((p) => p.keep && (isCut || (p.listed && !p.statements.some((id) => loaded.has(id)))));
  const older = await repo.getAtomsByRawItemIds([...new Set(incomplete.flatMap((p) => p.statements))].filter((id) => !loaded.has(id)));
  const recent = new Set([...loaded, ...older.filter((a) => a.publishedAt >= since).map((a) => a.rawItemId)]);
  const silent = new Set(incomplete.filter((p) => p.listed && !p.statements.some((id) => recent.has(id))).flatMap((p) => p.statements));
  return [...demand, ...older.filter((a) => recent.has(a.rawItemId) || silent.has(a.rawItemId))];
}

interface Vocabulary {
  /** Words of each atom without the collector's template words, by atom id. */
  docs: Map<number, string>;
  tokens: Map<number, Set<string>>;
  keywords: Map<number, string[]>;
  templateWords: Set<string>;
}

function readVocabulary(atoms: SignalAtomRecord[]): Vocabulary {
  const rawDocs = atoms.map((a) => {
    const kws = a.keywords.join(" ");
    const inc = normalizeIncumbent(a.incumbentOrTool) ? a.incumbentOrTool : "";
    const jtbd = `${a.jobToBeDone || ""} ${a.brokenConstraint || ""}`;
    return tokenize(`${kws} ${kws} ${inc} ${stripIndustrySuffix(a.summary, a.industry)} ${jtbd} ${truncate(a.quoteEvidence, 160)}`);
  });
  const boilerplate = detectSourceBoilerplate(atoms, rawDocs);
  const vocabulary: Vocabulary = {
    docs: new Map(),
    tokens: new Map(),
    keywords: new Map(),
    templateWords: new Set([...boilerplate.values()].flatMap((words) => [...words])),
  };
  atoms.forEach((a, i) => {
    const template = boilerplate.get(a.source) ?? new Set<string>();
    const inc = normalizeIncumbent(a.incumbentOrTool) ? a.incumbentOrTool : "";
    const tokens = concreteTokens(`${a.keywords.join(" ")} ${stripIndustrySuffix(a.summary, a.industry)} ${a.jobToBeDone || ""} ${inc}`);
    vocabulary.docs.set(a.id, rawDocs[i].filter((t) => !template.has(t)).join(" "));
    vocabulary.tokens.set(a.id, new Set([...tokens].filter((t) => !template.has(t))));
    vocabulary.keywords.set(a.id, a.keywords.filter((k) => [...concreteTokens(k)].some((t) => !template.has(t))));
  });
  return vocabulary;
}

/**
 * Average-linkage clustering by meaning (embeddings) or word overlap.
 *
 * - Items never join across two countries' rules.
 * - A minimum pairwise floor stops chains of loosely related items.
 * - A group needs at least one person who has the problem. News and launches alone are not a theme.
 */
async function groupBySimilarity(
  repo: SignalRepository,
  atoms: SignalAtomRecord[],
  vocabulary: Vocabulary,
  options: TriangulateOptions,
): Promise<Group[]> {
  const maxClusterSize = options.maxClusterSize ?? 40;
  const cleanSummaries = atoms.map((a) => stripIndustrySuffix(a.summary, a.industry));
  const tfidfVectors = buildTfIdfVectors(atoms.map((a) => vocabulary.docs.get(a.id) ?? ""));
  const atomTokens = atoms.map((a) => vocabulary.tokens.get(a.id) ?? new Set<string>());
  const incumbents = atoms.map((a) => normalizeIncumbent(a.incumbentOrTool));
  const jurisdictions = atoms.map((a) => normalizeJurisdiction(a.jurisdiction));

  // Fetch / compute cached semantic embeddings when an embedder is configured
  const denseEmbeddings = await loadOrComputeEmbeddings(repo, atoms, cleanSummaries, options.embedder);
  const hasEmbeddings = denseEmbeddings.size >= Math.ceil(atoms.length * 0.6);

  // Build sparse pairwise similarity lookup for eligible pairs only
  const n = atoms.length;
  const pairThreshold = options.similarityThreshold ?? (hasEmbeddings ? 0.56 : 0.14);
  const pairSim = new Map<number, number>(); // key = i * n + j (for i < j)
  const pairEdges: Array<{ i: number; j: number; sim: number }> = [];

  for (let i = 0; i < n; i++) {
    const ai = atoms[i];
    const tokI = atomTokens[i];
    const incI = incumbents[i];
    const jurI = jurisdictions[i];
    const embI = denseEmbeddings.get(ai.id);

    for (let j = i + 1; j < n; j++) {
      const aj = atoms[j];

      // Guard 1: Never merge conflicting country-specific regulatory/legal signals (e.g. Bosnia vs US SEC)
      const jurJ = jurisdictions[j];
      if (jurI !== "GLOBAL" && jurJ !== "GLOBAL" && jurI !== jurJ) continue;

      // Guard 2: Don't glue pure market_saturation launches onto unrelated pain signals unless exact incumbent matches
      const iOnlySat = ai.signalVector === "market_saturation";
      const jOnlySat = aj.signalVector === "market_saturation";

      const incJ = incumbents[j];
      const incumbentMatch = incI !== null && !BROAD_INCUMBENTS.has(incI) && incI === incJ;
      if ((iOnlySat !== jOnlySat) && !incumbentMatch) continue;

      const lexSim = cosineSimilarity(tfidfVectors[i], tfidfVectors[j]);
      let sharedConcrete = 0;
      const tokJ = atomTokens[j];
      if (tokI.size <= tokJ.size) {
        for (const t of tokI) if (tokJ.has(t)) sharedConcrete++;
      } else {
        for (const t of tokJ) if (tokI.has(t)) sharedConcrete++;
      }

      const crossSource = ai.source !== aj.source;
      const requiredShared = crossSource ? 2 : 1;
      const embJ = denseEmbeddings.get(aj.id);

      let sim = 0;
      if (hasEmbeddings && embI && embJ) {
        const semSim = denseCosineSimilarity(embI, embJ);
        const semGate =
          semSim >= MIN_EMBED_SIM ||
          (semSim >= MIN_EMBED_ASSISTED_SIM && (incumbentMatch || sharedConcrete >= requiredShared));
        if (!semGate) continue;

        sim = semSim * 0.65 + Math.min(1, lexSim * 2.2) * 0.35;
        if (incumbentMatch) sim = Math.min(1, sim + 0.16);
        if (sharedConcrete >= 2 && ai.industry !== "Cross-Industry / General" && ai.industry === aj.industry) {
          sim = Math.min(1, sim + 0.04);
        }
      } else {
        const lexicalGate = lexSim >= MIN_LEXICAL_SIM && sharedConcrete >= requiredShared;
        const incumbentGate = incumbentMatch && (lexSim >= MIN_LEXICAL_SIM / 2 || sharedConcrete >= 2);
        if (!lexicalGate && !incumbentGate) continue;

        sim = lexSim;
        if (incumbentMatch) sim += 0.2;
        if (lexicalGate && sharedConcrete >= 2 && ai.industry !== "Cross-Industry / General" && ai.industry === aj.industry) {
          sim += 0.06;
        }
      }

      if (sim >= pairThreshold) {
        pairSim.set(i * n + j, sim);
        pairEdges.push({ i, j, sim });
      }
    }
  }

  // Average-linkage agglomerative clustering with anti-chaining floor (order-independent!)
  const getSim = (a: number, b: number): number => {
    if (a === b) return 1;
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    return pairSim.get(lo * n + hi) ?? 0;
  };

  pairEdges.sort((a, b) => b.sim - a.sim);

  // "Same problem here" replies in one forum thread belong together from the start
  const memberToCluster = new Int32Array(n);
  const clustersMap = new Map<number, number[]>();
  const clusterOfThread = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const thread = atoms[i].evidence?.thread;
    const home = thread ? clusterOfThread.get(thread) : undefined;
    if (home !== undefined) {
      memberToCluster[i] = home;
      clustersMap.get(home)!.push(i);
    } else {
      memberToCluster[i] = i;
      clustersMap.set(i, [i]);
      if (thread) clusterOfThread.set(thread, i);
    }
  }

  const minChainFloor = hasEmbeddings ? MIN_CHAIN_FLOOR_EMBED : MIN_CHAIN_FLOOR_TFIDF;

  for (const edge of pairEdges) {
    const cidA = memberToCluster[edge.i];
    const cidB = memberToCluster[edge.j];
    if (cidA === cidB) continue;

    const listA = clustersMap.get(cidA);
    const listB = clustersMap.get(cidB);
    if (!listA || !listB) continue;
    if (listA.length + listB.length > maxClusterSize) continue;

    // Evaluate average + minimum cross-cluster link similarity to prevent transitive chaining
    let sum = 0;
    let minLink = 1;
    let connectedPairs = 0;
    const totalPairs = listA.length * listB.length;

    for (const u of listA) {
      for (const v of listB) {
        const s = getSim(u, v);
        sum += s;
        if (s > 0) connectedPairs++;
        if (s < minLink) minLink = s;
      }
    }
    const avgSim = sum / totalPairs;
    const connectivity = connectedPairs / totalPairs;

    // Require strong average similarity + dense internal connectivity (no loose chains)
    const canMerge =
      avgSim >= pairThreshold * 0.85 &&
      connectivity >= 0.5 &&
      (minLink >= minChainFloor || connectivity >= 0.75);

    if (!canMerge) continue;

    // Merge smaller into larger
    const [keepId, dropId, keepList, dropList] =
      listA.length >= listB.length ? [cidA, cidB, listA, listB] : [cidB, cidA, listB, listA];
    for (const idx of dropList) {
      keepList.push(idx);
      memberToCluster[idx] = keepId;
    }
    clustersMap.delete(dropId);
  }

  const groups: Group[] = [];
  for (const indices of clustersMap.values()) {
    if (indices.length < 2) continue;
    const members = indices.map((idx) => atoms[idx]);
    if (!members.some(isDemand)) continue;
    let pairSum = 0;
    let pairCnt = 0;
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        pairSum += getSim(indices[a], indices[b]);
        pairCnt++;
      }
    }
    const similarity = pairSum / pairCnt;
    const coherence = hasEmbeddings
      ? Math.max(2.5, Math.min(5, 2 + similarity * 3.8))
      : Math.max(3.0, Math.min(5, 3 + similarity * 4.5));
    groups.push({ atoms: members, problem: null, coherence: Math.round(coherence * 10) / 10 });
  }
  return groups;
}

/** Pitches from the same thread, then news and launches that name the product people complain about, newest first. */
function contextFor(members: SignalAtomRecord[], others: SignalAtomRecord[]): SignalAtomRecord[] {
  const threads = new Set(members.map((a) => a.evidence?.thread).filter(Boolean));
  const sameThread = (a: SignalAtomRecord) => threads.has(a.evidence?.thread ?? null);
  const names = [...new Set(members.map((a) => productWords(a.incumbentOrTool)))].filter((n) => n.length >= 4 && !BROAD_INCUMBENTS.has(n));
  const sameProduct = (a: string, b: string) => a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
  return others
    .filter((a) => {
      // A reply in another thread is about another problem, even when the product is the same
      if (a.evidence?.thread) return sameThread(a);
      const name = productWords(a.incumbentOrTool);
      return name.length >= 4 && names.some((n) => sameProduct(n, name));
    })
    .sort((a, b) => Number(sameThread(b)) - Number(sameThread(a)) || b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, MAX_CONTEXT_PER_THEME);
}

function productWords(name: string): string {
  return (normalizeIncumbent(name) ?? "").replace(/[^a-z0-9]+/g, " ").replace(/^the /, "").trim();
}

function byFrequency(values: string[]): string[] {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}

/** "Zephyr: exported reports lose their charts", unless the problem already names the product. */
function nameWithProduct(problem: string, product: string | null): string {
  if (!product) return problem;
  const short = product.split(/\s[-–—]\s|:\s/)[0].trim();
  const words = [...concreteTokens(short)];
  const named = concreteTokens(problem);
  return words.some((w) => named.has(w)) ? problem : `${truncate(short, 50)}: ${problem}`;
}

/** Array filter that keeps the first `limit` entries of each market. Themes about no known product are all kept. */
function perMarket<T>(limit: number, atomsOf: (entry: T) => SignalAtomRecord[]) {
  const kept = new Map<string, number>();
  return (entry: T) => {
    const anchor = productAnchor(atomsOf(entry));
    if (!anchor) return true;
    const n = (kept.get(marketOf(anchor)) ?? 0) + 1;
    kept.set(marketOf(anchor), n);
    return n <= limit;
  };
}

/** Evidence score, reduced when the items may not describe one problem, or when solving it is not worth much to a founder. */
function themeScore(evidence: EvidenceAssessment, coherence: number, check: ThemeCheck | undefined): number {
  const worth = !check ? 1 : !check.solvable ? VENDOR_ONLY_FACTOR : check.stakes === "friction" ? FRICTION_FACTOR : 1;
  return evidence.score * Math.max(0.4, Math.min(1, coherence / 4)) * worth;
}

function productsOf(atoms: SignalAtomRecord[], products: Map<string, MarketProduct>): MarketProduct[] {
  return productAnchors(atoms).flatMap((anchor) => products.get(anchor) ?? []);
}

async function loadOrComputeEmbeddings(
  repo: SignalRepository,
  atoms: SignalAtomRecord[],
  cleanSummaries: string[],
  embedder?: EmbeddingClient,
): Promise<Map<number, number[]>> {
  const result = new Map<number, number[]>();
  if (!embedder?.enabled || !embedder.model) return result;

  try {
    const cached = await repo.getAtomEmbeddings(
      atoms.map((a) => a.id),
      embedder.model,
    );
    for (const [id, vec] of cached) result.set(id, vec);

    const missing: Array<{ atom: SignalAtomRecord; text: string }> = [];
    for (let i = 0; i < atoms.length; i++) {
      if (!result.has(atoms[i].id)) {
        missing.push({ atom: atoms[i], text: buildProblemEmbeddingText(atoms[i], cleanSummaries[i]) });
      }
    }

    if (missing.length > 0) {
      const toEmbed = missing.slice(0, MAX_COMPARED_ATOMS);
      const vectors = await embedder.embedTexts(toEmbed.map((m) => m.text));
      const toCache: Array<{ atomId: number; model: string; vector: number[] }> = [];
      for (let i = 0; i < toEmbed.length && i < vectors.length; i++) {
        result.set(toEmbed[i].atom.id, vectors[i]);
        toCache.push({ atomId: toEmbed[i].atom.id, model: embedder.model, vector: vectors[i] });
      }
      await repo.upsertAtomEmbeddings(toCache);
    }
  } catch (error) {
    console.warn(
      `[triangulate] Semantic embeddings unavailable (${embedder.provider}/${embedder.model}); using lexical TF-IDF fallback: ${
        error instanceof Error ? error.message.slice(0, 160) : String(error)
      }`,
    );
  }
  return result;
}

/**
 * Tokens present in >= 60% of a source's atoms (sources with >= 4 atoms) are treated as that
 * collector's template vocabulary.
 */
function detectSourceBoilerplate(atoms: SignalAtomRecord[], docs: string[][]): Map<string, Set<string>> {
  const bySource = new Map<string, number[]>();
  atoms.forEach((a, i) => {
    const list = bySource.get(a.source) ?? [];
    list.push(i);
    bySource.set(a.source, list);
  });
  const result = new Map<string, Set<string>>();
  for (const [source, idxs] of bySource) {
    if (idxs.length < 4) continue;
    const df = new Map<string, number>();
    for (const i of idxs) for (const t of new Set(docs[i])) df.set(t, (df.get(t) ?? 0) + 1);
    const bp = new Set([...df.entries()].filter(([, cnt]) => cnt / idxs.length >= 0.6).map(([t]) => t));
    if (bp.size > 0) result.set(source, bp);
  }
  return result;
}

/**
 * The cluster's headline incumbent: must be named by >= 2 atoms AND by at least 30% of the cluster, so
 * an entity mentioned in passing doesn't hijack the title.
 */
function mostCommonIncumbent(atoms: SignalAtomRecord[]): string | null {
  const counts = new Map<string, { name: string; count: number }>();
  for (const a of atoms) {
    const key = normalizeIncumbent(a.incumbentOrTool);
    if (!key) continue;
    const entry = counts.get(key) ?? { name: a.incumbentOrTool.trim(), count: 0 };
    entry.count++;
    counts.set(key, entry);
  }
  const top = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  if (!top || top.count < 2 || top.count / atoms.length < 0.3) return null;
  return top.name;
}

/** "Event Tickets: ticketing plugin price increase, legacy pricing", or only the keywords without a product. */
function buildClusterTitle(keywords: string[], incumbent: string | null, ignoreTokens: Set<string> = new Set()): string {
  const covered = new Set<string>(ignoreTokens);
  if (incumbent) for (const t of tokenize(incumbent)) covered.add(t);

  const picked: string[] = [];
  for (const k of keywords) {
    if (picked.length >= 3) break;
    const toks = [...concreteTokens(k)];
    if (toks.length === 0) continue;
    if (toks.every((t) => covered.has(t))) continue;
    picked.push(k);
    for (const t of toks) covered.add(t);
  }
  const problem = picked.join(", ");
  if (!incumbent) return truncate(problem ? problem[0].toUpperCase() + problem.slice(1) : "Unnamed problem", 110);
  return truncate(problem ? `${truncate(incumbent, 60)}: ${problem}` : incumbent, 110);
}

function buildThemeSummary(evidence: EvidenceAssessment, keywords: string[]): string {
  const { voices, origins, moneyLevel, newestAt } = evidence;
  const people = `${voices} ${voices === 1 ? "person" : "people"}`;
  const where = origins.length > 0 ? ` on ${origins.slice(0, 4).join(", ")}` : "";
  return `${people}${where}. Money evidence: ${MONEY_LEVEL_LABEL[moneyLevel]}.${newestAt ? ` Newest statement: ${newestAt}.` : ""} Keywords: ${keywords.slice(0, 5).join(", ")}.`;
}
