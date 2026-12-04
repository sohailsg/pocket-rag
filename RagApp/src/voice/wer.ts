// Pure: word error rate = (substitutions + deletions + insertions) / reference words.
const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);

export function wordErrors(ref: string, hyp: string): {errors: number; refWords: number} {
  const r = words(ref);
  const h = words(hyp);
  const d: number[][] = Array.from({length: r.length + 1}, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) {
    d[0][j] = j;
  }
  for (let i = 1; i <= r.length; i++) {
    for (let j = 1; j <= h.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    }
  }
  return {errors: d[r.length][h.length], refWords: r.length};
}
