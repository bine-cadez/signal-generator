import type { SignalRepository } from "../db/repository.js";
import { denseCosineSimilarity, type EmbeddingClient } from "../llm/embeddings.js";
import { budgetRemaining, type LlmClient } from "../llm/provider.js";
import type { PillarId, SignalAtomRecord, SignalVector, TriangulatedCluster } from "../types.js";
import {
  buildTfIdfVectors,
  concreteTokens,
  cosineSimilarity,
  isInformativeKeyword,
  sha256,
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
  /** Optional semantic embedding client (Cloudflare AI / OpenRouter / Gemini / Ollama). */
  embedder?: EmbeddingClient;
  /** Optional fast LLM for Stage 3.5 Cluster Coherence & Odd-One-Out auditing. */
  auditorLlm?: LlmClient;
}

interface WorkingCluster {
  indices: number[];
  atoms: SignalAtomRecord[];
  coherenceScore: number;
  coherenceNote: string | null;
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
 * Stage 3: Semantic Cross-Pillar Signal Triangulation + Stage 3.5 Coherence Auditing.
 *
 * Anti-false-merge guarantees:
 * 1. Cross-jurisdiction hard guard (e.g., Bosnia FX regulation vs. US SEC rule cannot merge).
 * 2. Semantic embeddings (when configured) paired with boilerplate-stripped TF-IDF + concrete domain tokens.
 * 3. Order-independent average-linkage agglomerative clustering with a minimum pairwise floor (eliminates chaining).
 * 4. Optional Stage 3.5 LLM "Odd-One-Out" Cluster Auditor to eject unrelated atoms & reject mashups.
 * 5. Depth-weighted Triangulation Score rewarding real recurrence, velocity, B2B/WTP depth — not N=2 flukes.
 */
export async function triangulateSignals(
  repo: SignalRepository,
  options: TriangulateOptions = {},
): Promise<TriangulatedCluster[]> {
  const atoms = await repo.listSignalAtoms({ limit: options.maxAtoms ?? 600 });
  if (atoms.length === 0) return [];

  const maxClusterSize = options.maxClusterSize ?? 18;
  const cleanSummaries = atoms.map((a) => stripIndustrySuffix(a.summary, a.industry));

  // Build boilerplate-stripped lexical vectors (always available as $0 fallback + hybrid signal)
  const rawDocs = atoms.map((a, i) => {
    const inc = normalizeIncumbent(a.incumbentOrTool) ? a.incumbentOrTool : "";
    const kws = a.keywords.join(" ");
    const jtbd = `${a.jobToBeDone || ""} ${a.brokenConstraint || ""}`;
    return tokenize(`${kws} ${kws} ${inc} ${cleanSummaries[i]} ${jtbd} ${truncate(a.quoteEvidence, 160)}`);
  });

  const boilerplate = detectSourceBoilerplate(atoms, rawDocs);
  const docs = rawDocs.map((tokens, i) => {
    const bp = boilerplate.get(atoms[i].source);
    return (bp ? tokens.filter((t) => !bp.has(t)) : tokens).join(" ");
  });

  const atomTokens = atoms.map((a, i) => {
    const toks = concreteTokens(
      `${a.keywords.join(" ")} ${cleanSummaries[i]} ${a.jobToBeDone || ""} ${normalizeIncumbent(a.incumbentOrTool) ? a.incumbentOrTool : ""}`,
    );
    const bp = boilerplate.get(a.source);
    if (bp) for (const t of bp) toks.delete(t);
    return toks;
  });

  const atomKeywords = atoms.map((a) => {
    const bp = boilerplate.get(a.source);
    return a.keywords.filter((k) => {
      const toks = [...concreteTokens(k)];
      return toks.length > 0 && (!bp || toks.some((t) => !bp.has(t)));
    });
  });

  const allBoilerplate = new Set<string>();
  for (const set of boilerplate.values()) for (const t of set) allBoilerplate.add(t);

  const tfidfVectors = buildTfIdfVectors(docs);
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

  const memberToCluster = new Int32Array(n);
  const clustersMap = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    memberToCluster[i] = i;
    clustersMap.set(i, [i]);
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

  let working: WorkingCluster[] = [];
  for (const indices of clustersMap.values()) {
    if (indices.length < 2) continue;
    const members = indices.map((idx) => atoms[idx]);
    // Compute deterministic intra-cluster coherence (1..5)
    let pairSum = 0;
    let pairCnt = 0;
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        pairSum += getSim(indices[a], indices[b]);
        pairCnt++;
      }
    }
    const avgInternal = pairCnt > 0 ? pairSum / pairCnt : 0;
    const baseCoherence = hasEmbeddings
      ? Math.max(2.5, Math.min(5, 2 + avgInternal * 3.8))
      : Math.max(3.0, Math.min(5, 3 + avgInternal * 4.5));

    working.push({
      indices,
      atoms: members,
      coherenceScore: Math.round(baseCoherence * 10) / 10,
      coherenceNote: null,
    });
  }

  // Pre-rank so Stage 3.5 LLM Auditor inspects only the top candidate clusters
  const scoredPreliminary = working
    .map((wc) => ({ wc, previewScore: computeTriangulationScore(wc.atoms, wc.coherenceScore) }))
    .sort((a, b) => b.previewScore - a.previewScore)
    .slice(0, Math.max(options.maxClusters ?? 25, 20));

  working = scoredPreliminary.map((x) => x.wc);

  // Stage 3.5: Optional LLM "Cluster Auditor & Odd-One-Out" gate (kills Frankenstein mashups!)
  if (options.auditorLlm?.enabled && budgetRemaining(options.auditorLlm.budget) >= 1 && working.length > 0) {
    working = await auditClustersWithLlm(working, options.auditorLlm);
  }

  // Build final ranked cluster objects
  const usedSlugs = new Set<string>();
  const finalClusters = working
    .filter((c) => c.atoms.length >= 2 && c.coherenceScore >= 2.2)
    .map((c) => {
      const distinctPillars = [...new Set(c.atoms.map((a) => a.pillar))] as PillarId[];
      const distinctVectors = [...new Set(c.atoms.map((a) => a.signalVector))] as SignalVector[];
      const score = computeTriangulationScore(c.atoms, c.coherenceScore);

      const kwCounts = new Map<string, number>();
      const indCounts = new Map<string, number>();
      for (const idx of c.indices) {
        const atom = atoms[idx];
        indCounts.set(atom.industry, (indCounts.get(atom.industry) ?? 0) + 1);
        for (const kw of atomKeywords[idx]) {
          kwCounts.set(kw, (kwCounts.get(kw) ?? 0) + 1);
        }
      }

      const topKeywords = [...kwCounts.entries()]
        .filter(([k]) => isInformativeKeyword(k))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([k]) => k);

      const topIndustries = [...indCounts.entries()]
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
      const atomIds = c.atoms.map((a) => a.id);
      const clusterHash = sha256(
        JSON.stringify({
          atomIds: [...atomIds].sort((a, b) => a - b),
          incumbent: topIncumbent || "",
          keywords: topKeywords.slice(0, 5),
        }),
      ).slice(0, 16);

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
        atomIds,
        coherenceScore: c.coherenceScore,
        coherenceNote: c.coherenceNote,
        clusterHash,
      };
    })
    .sort((a, b) => b.triangulationScore - a.triangulationScore)
    .slice(0, options.maxClusters ?? 25);

  return repo.replaceClusters(finalClusters);
}

/**
 * Rebalanced Triangulation Score:
 * - Scales diversity bonuses by depthWeight so 2-atom flukes can't outrank deep multi-user pain.
 * - Rewards temporal recurrence (distinct days), B2B/dev buyer quality, daily/weekly frequency, and coherence.
 */
export function computeTriangulationScore(atoms: SignalAtomRecord[], coherenceScore = 4.0): number {
  const distinctPillars = new Set(atoms.map((a) => a.pillar));
  const distinctSources = new Set(atoms.map((a) => a.source));
  const distinctVectors = new Set(atoms.map((a) => a.signalVector));
  const avgUrgency = atoms.reduce((acc, a) => acc + a.urgencyScore, 0) / Math.max(1, atoms.length);

  const hasPain = distinctVectors.has("pain_friction");
  const hasWtp = distinctVectors.has("willingness_to_pay");
  const hasTrigger = distinctVectors.has("timing_trigger");
  const hasEnabler = distinctVectors.has("capability_enabler");
  const onlySaturation = distinctVectors.size === 1 && distinctVectors.has("market_saturation");

  // Depth damping: N=2 gets 0.45x diversity bonus; N=3 gets 0.8x; N>=4 gets 1.0x
  const depthWeight = atoms.length <= 2 ? 0.45 : atoms.length === 3 ? 0.8 : 1.0;

  let score =
    distinctPillars.size * 16 * depthWeight +
    distinctSources.size * 7 * depthWeight +
    distinctVectors.size * 12 * depthWeight +
    Math.min(26, atoms.length * 3.2) +
    avgUrgency * 4.5;

  if (hasPain && hasWtp) score += 18 * depthWeight;
  if (hasPain && hasTrigger) score += 12 * depthWeight;
  if (hasPain && hasEnabler) score += 10 * depthWeight;
  if (hasWtp && hasTrigger && (hasPain || hasEnabler)) score += 14 * depthWeight;

  // Recurrence across distinct calendar days (recurring real pain > one-day blip)
  const distinctDays = new Set(atoms.map((a) => (a.publishedAt || a.createdAt || "").slice(0, 10)).filter(Boolean)).size;
  score += Math.min(10, Math.max(0, distinctDays - 1) * 2.5);

  // Commercial quality bonus: B2B/developer buyers & daily/weekly recurring friction
  const commercialShare =
    atoms.filter((a) => a.buyerType === "b2b_smb" || a.buyerType === "b2b_midmarket" || a.buyerType === "developer").length /
    Math.max(1, atoms.length);
  const recurringShare =
    atoms.filter((a) => a.painFrequency === "daily" || a.painFrequency === "weekly").length /
    Math.max(1, atoms.length);
  score += commercialShare * 7 + recurringShare * 5;

  // Coherence calibration (4.0 = neutral 1.0x; 5.0 = 1.12x; 2.5 = 0.65x)
  const coherenceFactor = Math.max(0.5, Math.min(1.15, 0.25 + coherenceScore * 0.1875));
  score *= coherenceFactor;

  if (onlySaturation) score *= 0.25;
  return score;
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
      // Cap freshly embedded atoms per sweep to stay lean on D1 & subrequests
      const toEmbed = missing.slice(0, 240);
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

async function auditClustersWithLlm(
  clusters: WorkingCluster[],
  llm: LlmClient,
): Promise<WorkingCluster[]> {
  // Audit up to 16 top clusters in 2 compact batches of 8 (max 2 cheap LLM calls!)
  const maxAudit = Math.min(16, clusters.length);
  const batchSize = 8;
  const audited = [...clusters];

  for (let start = 0; start < maxAudit; start += batchSize) {
    if (budgetRemaining(llm.budget) <= 0) break;
    const slice = audited.slice(start, start + batchSize);
    const payload = slice.map((c, offset) => ({
      clusterIndex: start + offset,
      atoms: c.atoms.slice(0, 12).map((a) => ({
        id: a.id,
        source: a.source,
        vector: a.signalVector,
        incumbent: a.incumbentOrTool,
        jurisdiction: a.jurisdiction || "global",
        job: a.jobToBeDone || a.summary,
        summary: truncate(a.summary, 150),
      })),
    }));

    const systemPrompt = `You are a ruthless Cluster Coherence Auditor preventing false merges in a business-opportunity pipeline.
For each cluster, inspect whether the atoms genuinely describe ONE coherent market problem, product ecosystem, or opportunity space.
REJECT (coherenceScore 1-2) accidental keyword mashups — e.g.:
- Different countries' unrelated regulations glued together (e.g., Bosnia FX + US SEC)
- Random AI model release glued to an unrelated 3D/art showcase
- Generic programming tutorials glued to a single stdlib bug
- Generic software-engineer job ads glued to unrelated pricing page diffs

Eject any individual odd-one-out atom IDs that do not belong with the core cluster.
Return strict JSON:
{
  "audits": [
    {
      "clusterIndex": number,
      "coherenceScore": 1-5,
      "ejectAtomIds": [number],
      "note": "1 short crisp sentence explaining coherence or why atoms were ejected"
    }
  ]
}`;

    try {
      const res = await llm.completeJson<{
        audits?: Array<{
          clusterIndex: number;
          coherenceScore?: number;
          ejectAtomIds?: number[];
          note?: string;
        }>;
      }>(systemPrompt, JSON.stringify({ clusters: payload }), 1800);

      for (const a of res.audits ?? []) {
        const target = audited[a.clusterIndex];
        if (!target) continue;
        const ejectSet = new Set((a.ejectAtomIds ?? []).map(Number));
        if (ejectSet.size > 0) {
          const keptIndices: number[] = [];
          const keptAtoms: SignalAtomRecord[] = [];
          for (let k = 0; k < target.atoms.length; k++) {
            if (!ejectSet.has(target.atoms[k].id)) {
              keptIndices.push(target.indices[k]);
              keptAtoms.push(target.atoms[k]);
            }
          }
          target.indices = keptIndices;
          target.atoms = keptAtoms;
        }
        if (Number.isFinite(a.coherenceScore)) {
          target.coherenceScore = Math.max(1, Math.min(5, Number(a.coherenceScore)));
        }
        if (a.note) {
          target.coherenceNote = truncate(a.note.trim(), 220);
        }
      }
    } catch (error) {
      console.warn(
        `[triangulate] Cluster audit batch skipped: ${error instanceof Error ? error.message.slice(0, 150) : String(error)}`,
      );
      break;
    }
  }

  return audited;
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

function titleCase(k: string): string {
  return k.replace(/(^|[\s/-])(\w)/g, (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

/**
 * Build "Industry: Incumbent & Kw1 / Kw2 / Kw3" with de-duplication.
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
