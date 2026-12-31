import type { KnownProblem } from "../db/repository.js";
import { sha256 } from "../utils/text.js";

/** A group continues a stored problem when they share this much of the smaller one. */
const SAME_PROBLEM_OVERLAP = 0.5;

/** A stored problem is found by this key. The part after "theme-" also marks its theme and its screening. */
export const problemKey = (hash: string) => `theme-${hash}`;
export const problemHash = (opportunityKey: string) => opportunityKey.replace(/^theme-/, "");

export interface FoundGroup {
  /** Raw item ids of the statements that show demand. */
  statements: number[];
  /** The established problem that this group was built around. */
  known?: KnownProblem;
}

/**
 * Which stored problem each group of statements is, so that its idea, its results and what the user decided
 * stay with it. Returns one hash per group, never the same one twice.
 *
 * An established problem keeps its statements, so its group is known from the start. Other groups are
 * matched by the statements they share, the most similar pairs first.
 */
export function identifyProblems(groups: FoundGroup[], stored: KnownProblem[]): string[] {
  const keys = groups.map((g) => g.known?.opportunityKey ?? null);
  const taken = new Set(keys);
  const free = stored.filter((p) => !p.keep && p.statements.length > 0);

  const pairs = groups.flatMap(({ statements, known }, index) => {
    if (known) return [];
    const mine = new Set(statements);
    return free.flatMap((problem) => {
      const shared = problem.statements.filter((id) => mine.has(id)).length;
      const smaller = Math.min(mine.size, problem.statements.length);
      // One shared statement is a coincidence, unless there is only one. What was said about statements that
      // do not belong together holds for exactly these statements.
      const same = problem.incoherent
        ? shared === mine.size && shared === problem.statements.length
        : shared / smaller >= SAME_PROBLEM_OVERLAP && shared >= Math.min(2, smaller);
      return same ? [{ index, key: problem.opportunityKey, similarity: shared / (mine.size + problem.statements.length - shared) }] : [];
    });
  });
  pairs.sort((a, b) => b.similarity - a.similarity);
  for (const { index, key } of pairs) {
    if (keys[index] || taken.has(key)) continue;
    taken.add(key);
    keys[index] = key;
  }

  const used = new Set([...taken, ...stored.map((p) => p.opportunityKey)]);
  return groups.map(({ statements }, index) => {
    const key = keys[index];
    if (key) return problemHash(key);
    // Raw item ids, because a statement gets a new id each time its item is read again
    const base = sha256(JSON.stringify([...statements].sort((a, b) => a - b))).slice(0, 16);
    let hash = base;
    for (let n = 2; used.has(problemKey(hash)); n++) hash = `${base}-${n}`;
    used.add(problemKey(hash));
    return hash;
  });
}
