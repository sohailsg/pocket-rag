// Reciprocal Rank Fusion: merge several ranked lists without comparing their raw scores
// (BM25 scores and cosine similarities are on different scales).

export type Ranked = {id: number};

export function rrf(lists: Ranked[][], k = 60, limit = 10): {id: number; score: number; ranks: (number | null)[]}[] {
  const acc = new Map<number, {score: number; ranks: (number | null)[]}>();
  lists.forEach((list, li) => {
    list.forEach((item, rank) => {
      const e = acc.get(item.id) ?? {score: 0, ranks: lists.map(() => null as number | null)};
      e.score += 1 / (k + rank + 1);
      e.ranks[li] = rank + 1;
      acc.set(item.id, e);
    });
  });
  return [...acc.entries()]
    .map(([id, e]) => ({id, ...e}))
    .sort((a, b) => b.score - a.score || a.id - b.id)
    .slice(0, limit);
}

/** Fuse ranked lists of objects (by id) with RRF, keeping the first-seen object for each id. */
export function fuseRanked<T extends {id: number}>(lists: T[][], k = 60, limit = 10): (T & {score: number; ranks: (number | null)[]})[] {
  const byId = new Map<number, T>();
  lists.forEach(l => l.forEach(h => byId.has(h.id) || byId.set(h.id, h)));
  return rrf(lists, k, limit).map(r => ({...byId.get(r.id)!, score: r.score, ranks: r.ranks}));
}
