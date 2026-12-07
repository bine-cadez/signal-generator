import type { SignalRepository } from "../db/repository.js";
import type { PillarId, SignalAtomRecord, SignalVector, TriangulatedCluster } from "../types.js";
import { buildTfIdfVectors, cosineSimilarity, slugify, truncate } from "../utils/text.js";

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
}

/**
 * Stage 3: Cross-Pillar Signal Triangulation.
 * Clusters semantically related signal atoms across ALL 12 pillars and aggressively
 * prioritizes convergence where Pain × Willingness-to-Pay × Timing × Enabler overlap.
 */
export function triangulateSignals(
  repo: SignalRepository,
  options: TriangulateOptions = {},
): TriangulatedCluster[] {
  const atoms = repo.listSignalAtoms({ limit: options.maxAtoms ?? 600 });
  if (atoms.length === 0) return [];

  const threshold = options.similarityThreshold ?? 0.14;
  const maxClusterSize = options.maxClusterSize ?? 18;

  // Build rich semantic documents combining keywords, summary, incumbent, and industry
  const docs = atoms.map((a) => {
    const inc = a.incumbentOrTool !== "None" ? `${a.incumbentOrTool} ${a.incumbentOrTool}` : "";
    const kws = a.keywords.join(" ");
    const ind = a.industry !== "Cross-Industry / General" ? a.industry : "";
    return `${kws} ${kws} ${inc} ${ind} ${a.summary} ${truncate(a.quoteEvidence, 180)}`;
  });

  const vectors = buildTfIdfVectors(docs);
  const working: WorkingCluster[] = [];

  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    const vec = vectors[i];
    let bestClusterIdx = -1;
    let bestSim = 0;

    for (let cIdx = 0; cIdx < working.length; cIdx++) {
      const cluster = working[cIdx];
      if (cluster.indices.length >= maxClusterSize) continue;

      // Average similarity to up to 5 representative members + entity/industry alignment bonus
      const sample = cluster.indices.slice(0, 5);
      let simSum = 0;
      for (const memberIdx of sample) {
        simSum += cosineSimilarity(vec, vectors[memberIdx]);
      }
      // Require meaningful semantic overlap before applying entity/industry boosts
      const lexicalSim = simSum / sample.length;
      let sim = lexicalSim;

      const BROAD_GIANTS = new Set(["google", "amazon", "apple", "microsoft", "meta"]);
      // Exact concrete incumbent match (e.g. QuickBooks, n8n, Stripe, Ford) across sources is a strong link
      if (
        atom.incumbentOrTool !== "None" &&
        (!BROAD_GIANTS.has(atom.incumbentOrTool.toLowerCase()) || lexicalSim >= 0.08) &&
        cluster.atoms.some((m) => m.incumbentOrTool.toLowerCase() === atom.incumbentOrTool.toLowerCase())
      ) {
        sim += 0.2;
      }

      // Shared concrete industry + overlapping keyword boosts cross-pillar linkage
      const sharedKeyword = atom.keywords.some((k) => (cluster.keywordCounts.get(k) ?? 0) > 0);
      if (
        lexicalSim >= 0.06 &&
        atom.industry !== "Cross-Industry / General" &&
        (cluster.industries.get(atom.industry) ?? 0) > 0 &&
        sharedKeyword
      ) {
        sim += 0.1;
      }

      // Prevent collapsing an entire broad industry into one giant bucket if lexical overlap is zero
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
      for (const kw of atom.keywords) {
        target.keywordCounts.set(kw, (target.keywordCounts.get(kw) ?? 0) + 1);
      }
    } else {
      const indMap = new Map([[atom.industry, 1]]);
      const kwMap = new Map(atom.keywords.map((k) => [k, 1]));
      working.push({ indices: [i], atoms: [atom], industries: indMap, keywordCounts: kwMap });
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

      const topKeywords = [...c.keywordCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([k]) => k);

      const topIndustries = [...c.industries.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([ind]) => ind)
        .filter((ind, idx, arr) => ind !== "Cross-Industry / General" || arr.length === 1)
        .slice(0, 3);

      const topIncumbent = mostCommonIncumbent(c.atoms);
      const title = buildClusterTitle(topIndustries[0] || "Cross-Industry", topKeywords, topIncumbent);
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

function mostCommonIncumbent(atoms: SignalAtomRecord[]): string | null {
  const counts = new Map<string, number>();
  for (const a of atoms) {
    if (a.incumbentOrTool && a.incumbentOrTool !== "None") {
      counts.set(a.incumbentOrTool, (counts.get(a.incumbentOrTool) ?? 0) + 1);
    }
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= 2 ? top[0] : null;
}

function buildClusterTitle(industry: string, keywords: string[], incumbent: string | null): string {
  const keySlice = keywords
    .filter((k) => !industry.toLowerCase().includes(k.toLowerCase()))
    .slice(0, 3)
    .map((k) => k.replace(/\b\w/g, (c) => c.toUpperCase()))
    .join(" / ");
  const focus = incumbent ? `${incumbent} & ${keySlice || "Workflow Gaps"}` : keySlice || "Emerging Signal Convergence";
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
