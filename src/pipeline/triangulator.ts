import type { SignalRepository } from "../db/repository.js";
import type { PillarId, SignalAtomRecord, SignalVector, TriangulatedCluster } from "../types.js";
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

export interface TriangulateOptions {
  maxAtoms?: number;
  similarityThreshold?: number;
  maxClusterSize?: number;
  maxClusters?: number;
}

interface WorkingCluster {
  indices: number[];
  atoms: SignalAtomRecord[];
  industries: Map<string, number>;
  keywordCounts: Map<string, number>;
  /** Concrete domain token → number of member atoms containing it. */
  tokenCounts: Map<string, number>;
  sources: Set<string>;
  incumbents: Set<string>;
}

/** Mega-brands that appear incidentally in unrelated text ("Google Sheets", "Amazon shipping", …). */
const BROAD_INCUMBENTS = new Set(["google", "amazon", "apple", "microsoft", "meta", "excel"]);

/** Minimum average lexical cosine before any boost may apply or any merge may happen. */
const MIN_LEXICAL_SIM = 0.08;

function normalizeIncumbent(name: string): string | null {
  const n = (name || "").trim().toLowerCase();
  if (!n || n === "none" || n === "n/a" || n === "unknown") return null;
  return n;
}

/**
 * Stage 3: Cross-Pillar Signal Triangulation.
 * Clusters semantically related signal atoms across ALL 12 pillars and prioritizes convergence where
 * Pain × Willingness-to-Pay × Timing × Enabler overlap.
 *
 * Merge rules (designed against the false merges seen in the Dec 7 export, e.g. NIH grants + Grafana
 * jobs, Blender forum posts + Rust repos, every npm package in one bucket):
 * - The industry label is NOT part of the TF-IDF document (shared broad verticals are not evidence).
 * - Every merge needs real lexical overlap (avg cosine >= 0.08) AND shared concrete domain tokens
 *   (>= 1 within one source, >= 2 across sources/pillars), where generic words such as "labs",
 *   "performance", "sales", "agent" don't count — OR an exact, non-broad incumbent match.
 */
export async function triangulateSignals(
  repo: SignalRepository,
  options: TriangulateOptions = {},
): Promise<TriangulatedCluster[]> {
  const atoms = await repo.listSignalAtoms({ limit: options.maxAtoms ?? 600 });
  if (atoms.length === 0) return [];

  const threshold = options.similarityThreshold ?? 0.14;
  const maxClusterSize = options.maxClusterSize ?? 18;

  // Semantic documents: keywords (x2), incumbent, cleaned summary, evidence. Industry is deliberately
  // excluded, and legacy "(Industry Name)" summary suffixes are stripped.
  const cleanSummaries = atoms.map((a) => stripIndustrySuffix(a.summary, a.industry));
  const rawDocs = atoms.map((a, i) => {
    const inc = normalizeIncumbent(a.incumbentOrTool) ? a.incumbentOrTool : "";
    const kws = a.keywords.join(" ");
    return tokenize(`${kws} ${kws} ${inc} ${cleanSummaries[i]} ${truncate(a.quoteEvidence, 180)}`);
  });

  // Per-source template boilerplate: tokens that appear in most atoms of ONE source (e.g. every
  // npm_velocity item saying "ecosystem tooling hosting observability") describe the collector's
  // template, not the topic — drop them so they can't glue unrelated items together.
  const boilerplate = detectSourceBoilerplate(atoms, rawDocs);
  const docs = rawDocs.map((tokens, i) => {
    const bp = boilerplate.get(atoms[i].source);
    return (bp ? tokens.filter((t) => !bp.has(t)) : tokens).join(" ");
  });
  const atomTokens = atoms.map((a, i) => {
    const toks = concreteTokens(
      `${a.keywords.join(" ")} ${cleanSummaries[i]} ${normalizeIncumbent(a.incumbentOrTool) ? a.incumbentOrTool : ""}`,
    );
    const bp = boilerplate.get(a.source);
    if (bp) for (const t of bp) toks.delete(t);
    return toks;
  });

  // Keywords whose concrete tokens are all source boilerplate are not topical (e.g. "tooling hosting")
  const atomKeywords = atoms.map((a) => {
    const bp = boilerplate.get(a.source);
    return a.keywords.filter((k) => {
      const toks = [...concreteTokens(k)];
      return toks.length > 0 && (!bp || toks.some((t) => !bp.has(t)));
    });
  });
  const allBoilerplate = new Set<string>();
  for (const set of boilerplate.values()) for (const t of set) allBoilerplate.add(t);

  const vectors = buildTfIdfVectors(docs);
  const working: WorkingCluster[] = [];

  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    const vec = vectors[i];
    const tokens = atomTokens[i];
    const incumbent = normalizeIncumbent(atom.incumbentOrTool);
    let bestClusterIdx = -1;
    let bestSim = 0;

    for (let cIdx = 0; cIdx < working.length; cIdx++) {
      const cluster = working[cIdx];
      if (cluster.indices.length >= maxClusterSize) continue;

      // Average similarity to a representative sample (first 3 + most recent 3 members)
      const sample =
        cluster.indices.length <= 6
          ? cluster.indices
          : [...cluster.indices.slice(0, 3), ...cluster.indices.slice(-3)];
      let simSum = 0;
      for (const memberIdx of sample) simSum += cosineSimilarity(vec, vectors[memberIdx]);
      const lexicalSim = simSum / sample.length;

      let sharedConcrete = 0;
      for (const t of tokens) {
        if ((cluster.tokenCounts.get(t) ?? 0) > 0) sharedConcrete++;
      }

      const crossSource = !cluster.sources.has(atom.source);
      const incumbentMatch =
        incumbent !== null && !BROAD_INCUMBENTS.has(incumbent) && cluster.incumbents.has(incumbent);

      // Gate: real domain overlap is mandatory. Generic single words can no longer glue items together.
      const requiredShared = crossSource ? 2 : 1;
      const lexicalGate = lexicalSim >= MIN_LEXICAL_SIM && sharedConcrete >= requiredShared;
      const incumbentGate = incumbentMatch && (lexicalSim >= MIN_LEXICAL_SIM / 2 || sharedConcrete >= 2);
      if (!lexicalGate && !incumbentGate) continue;

      let sim = lexicalSim;
      // Exact concrete incumbent match (QuickBooks, n8n, Stripe, Ford …) is a strong cross-source link
      if (incumbentMatch) sim += 0.2;
      // Shared concrete industry + multiple shared domain tokens nudges cross-pillar linkage
      if (
        lexicalGate &&
        sharedConcrete >= 2 &&
        atom.industry !== "Cross-Industry / General" &&
        (cluster.industries.get(atom.industry) ?? 0) > 0
      ) {
        sim += 0.06;
      }

      if (sim > bestSim && sim >= threshold) {
        bestSim = sim;
        bestClusterIdx = cIdx;
      }
    }

    if (bestClusterIdx >= 0) {
      const target = working[bestClusterIdx];
      target.indices.push(i);
      target.atoms.push(atom);
      target.industries.set(atom.industry, (target.industries.get(atom.industry) ?? 0) + 1);
      for (const kw of atomKeywords[i]) {
        target.keywordCounts.set(kw, (target.keywordCounts.get(kw) ?? 0) + 1);
      }
      for (const t of tokens) target.tokenCounts.set(t, (target.tokenCounts.get(t) ?? 0) + 1);
      target.sources.add(atom.source);
      if (incumbent) target.incumbents.add(incumbent);
    } else {
      working.push({
        indices: [i],
        atoms: [atom],
        industries: new Map([[atom.industry, 1]]),
        keywordCounts: new Map(atomKeywords[i].map((k) => [k, 1])),
        tokenCounts: new Map([...tokens].map((t) => [t, 1])),
        sources: new Set([atom.source]),
        incumbents: new Set(incumbent ? [incumbent] : []),
      });
    }
  }

  // Score and rank clusters — reward multi-pillar & multi-vector convergence!
  const usedSlugs = new Set<string>();
  const scoredClusters = working
    .filter((c) => c.atoms.length >= 2)
    .map((c) => {
      const distinctPillars = [...new Set(c.atoms.map((a) => a.pillar))] as PillarId[];
      const distinctSources = new Set(c.atoms.map((a) => a.source)).size;
      const distinctVectors = [...new Set(c.atoms.map((a) => a.signalVector))] as SignalVector[];
      const avgUrgency = c.atoms.reduce((acc, a) => acc + a.urgencyScore, 0) / c.atoms.length;

      const hasPain = distinctVectors.includes("pain_friction");
      const hasWtp = distinctVectors.includes("willingness_to_pay");
      const hasTrigger = distinctVectors.includes("timing_trigger");
      const hasEnabler = distinctVectors.includes("capability_enabler");
      const onlySaturation = distinctVectors.length === 1 && distinctVectors[0] === "market_saturation";

      // Triangulation score heavily favors orthogonal signal types converging on the same space
      let score =
        distinctPillars.length * 18 +
        distinctSources * 6 +
        distinctVectors.length * 14 +
        Math.min(18, c.atoms.length * 2.5) +
        avgUrgency * 4;

      if (hasPain && hasWtp) score += 16; // People hurting AND money already moving
      if (hasPain && hasTrigger) score += 12; // Pain + "Why Now?" catalyst
      if (hasPain && hasEnabler) score += 12; // Old pain + new technical unlock
      if (hasWtp && hasTrigger && (hasPain || hasEnabler)) score += 14; // Full 3+ vector convergence!
      if (onlySaturation) score *= 0.4;

      // Drop boilerplate keywords ("high real-world", "weekly downloads") from titles/themes
      const topKeywords = [...c.keywordCounts.entries()]
        .filter(([k]) => isInformativeKeyword(k))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([k]) => k);

      const topIndustries = [...c.industries.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([ind]) => ind)
        .filter((ind, idx, arr) => ind !== "Cross-Industry / General" || arr.length === 1)
        .slice(0, 3);

      const topIncumbent = mostCommonIncumbent(c.atoms);
      const title = buildClusterTitle(topIndustries[0] || "Cross-Industry", topKeywords, topIncumbent, allBoilerplate);
      let slug = slugify(title);
      let suffix = 2;
      while (usedSlugs.has(slug)) {
        slug = `${slugify(title)}-${suffix++}`;
      }
      usedSlugs.add(slug);

      const themeSummary = buildThemeSummary(c.atoms, distinctPillars, distinctVectors, topIndustries, topKeywords);

      return {
        slug,
        title,
        themeSummary,
        industries: topIndustries,
        pillars: distinctPillars,
        vectors: distinctVectors,
        pillarCount: distinctPillars.length,
        vectorCount: distinctVectors.length,
        atomCount: c.atoms.length,
        triangulationScore: Math.round(score * 10) / 10,
        topKeywords,
        atomIds: c.atoms.map((a) => a.id),
      };
    })
    .sort((a, b) => b.triangulationScore - a.triangulationScore)
    .slice(0, options.maxClusters ?? 25);

  return repo.replaceClusters(scoredClusters);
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
    const bp = new Set([...df.entries()].filter(([, n]) => n / idxs.length >= 0.6).map(([t]) => t));
    if (bp.size > 0) result.set(source, bp);
  }
  return result;
}

/**
 * The cluster's headline incumbent: must be named by >= 2 atoms AND by at least 30% of the cluster, so
 * an entity mentioned in passing (e.g. "Salesforce" in two job ads inside an observability cluster)
 * doesn't hijack the title.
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

function titleCase(k: string): string {
  return k.replace(/(^|[\s/-])(\w)/g, (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

/**
 * Build "Industry: Incumbent & Kw1 / Kw2 / Kw3" with de-duplication: keywords whose concrete tokens are
 * already covered by the incumbent or an earlier keyword ("Grafana / Grafana Labs / Labs") are skipped.
 */
function buildClusterTitle(
  industry: string,
  keywords: string[],
  incumbent: string | null,
  ignoreTokens: Set<string> = new Set(),
): string {
  const covered = new Set<string>(ignoreTokens);
  for (const t of tokenize(industry)) covered.add(t);
  if (incumbent) for (const t of tokenize(incumbent)) covered.add(t);

  const picked: string[] = [];
  for (const k of keywords) {
    if (picked.length >= 3) break;
    const toks = [...concreteTokens(k)];
    if (toks.length === 0) continue;
    if (toks.every((t) => covered.has(t))) continue;
    picked.push(titleCase(k));
    for (const t of toks) covered.add(t);
  }
  const keySlice = picked.join(" / ");
  const focus = incumbent ? `${incumbent}${keySlice ? ` & ${keySlice}` : ""}` : keySlice || "Emerging Signal Convergence";
  return truncate(`${industry}: ${focus}`, 95);
}

function buildThemeSummary(
  atoms: SignalAtomRecord[],
  pillars: PillarId[],
  vectors: SignalVector[],
  industries: string[],
  keywords: string[],
): string {
  const sources = [...new Set(atoms.map((a) => a.source))];
  const vectorLabels = vectors.map((v) => v.replace(/_/g, " ")).join(", ");
  return `${atoms.length} converging signals across ${pillars.length} pillar(s) (${sources.slice(0, 4).join(", ")}${sources.length > 4 ? ` +${sources.length - 4}` : ""}) spanning ${industries.join(", ")}. Active vectors: ${vectorLabels}. Core themes: ${keywords.slice(0, 5).join(", ")}.`;
}
