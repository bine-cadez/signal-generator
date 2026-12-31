import type { SignalRepository } from "../db/repository.js";

/** A different part of the list each day, so long lists get covered without fetching everything every run. */
export function rotate<T>(list: T[], count: number, now = new Date()): T[] {
  const start = (Math.floor(now.getTime() / 86_400_000) * count) % Math.max(1, list.length);
  return list.map((_, i) => list[(start + i) % list.length]).slice(0, count);
}

/** Products not looked at for longest come first, so a few per run still cover the whole list. */
export async function stalestFirst<T extends { anchor: string }>(repo: SignalRepository, products: T[]): Promise<T[]> {
  const seen = new Map((await repo.listPaidProducts({ anchors: products.map((p) => p.anchor) })).map((p) => [p.anchor, p.observedOn]));
  return [...products].sort((a, b) => (seen.get(a.anchor) ?? "").localeCompare(seen.get(b.anchor) ?? ""));
}
