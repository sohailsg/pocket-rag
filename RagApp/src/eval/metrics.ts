// Pure retrieval and answer metrics for the evaluation harness (unit-testable without a device).

export type Evidence = {doc: string; text: string};
export type EvalQuestion = {
  id: string;
  type: 'exact' | 'paraphrase' | 'multi' | 'unanswerable' | 'followup';
  q: string;
  follow_of: string | null;
  evidence: Evidence[];
  keywords: string[];
  reference?: string; // datasets with free-text gold answers (RAGBench): scored by word overlap
};
export type RetrievedChunk = {file: string; text: string};

export const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/** True if the chunk comes from the evidence's document and contains its text. */
export function chunkHasEvidence(chunk: RetrievedChunk, ev: Evidence): boolean {
  return chunk.file === ev.doc && norm(chunk.text).includes(norm(ev.text));
}

/** 1-based rank of the first chunk containing any evidence item, or null if none of the results do. */
export function firstHitRank(chunks: RetrievedChunk[], evidence: Evidence[]): number | null {
  for (let i = 0; i < chunks.length; i++) {
    if (evidence.some(ev => chunkHasEvidence(chunks[i], ev))) {
      return i + 1;
    }
  }
  return null;
}

/** Fraction of evidence items found somewhere in the first k chunks (matters for multi-fact questions). */
export function evidenceCoverage(chunks: RetrievedChunk[], evidence: Evidence[], k: number): number {
  if (!evidence.length) {
    return 0;
  }
  const top = chunks.slice(0, k);
  return evidence.filter(ev => top.some(c => chunkHasEvidence(c, ev))).length / evidence.length;
}

export type RetrievalAgg = {n: number; hit1: number; hit3: number; hit5: number; mrr: number; coverage5: number};

/** Aggregate over answerable questions. `ranks[i]` is the first-hit rank for question i (null = miss). */
export function aggregateRetrieval(ranks: (number | null)[], coverage5: number[] = []): RetrievalAgg {
  const n = ranks.length;
  if (n === 0) {
    return {n: 0, hit1: 0, hit3: 0, hit5: 0, mrr: 0, coverage5: 0};
  }
  const frac = (k: number) => ranks.filter(r => r !== null && r <= k).length / n;
  const mrr = ranks.reduce<number>((s, r) => s + (r === null ? 0 : 1 / r), 0) / n;
  const cov = coverage5.length ? coverage5.reduce((a, b) => a + b, 0) / coverage5.length : 0;
  return {n, hit1: frac(1), hit3: frac(3), hit5: frac(5), mrr, coverage5: cov};
}

/** Proxy answer score: every keyword appears (case-insensitive) and the answer is not a refusal. */
export function keywordScore(answer: string, keywords: string[]): boolean {
  const a = answer.toLowerCase();
  return keywords.length > 0 && keywords.every(k => a.includes(k.toLowerCase()));
}

const STOP = new Set('that this with from have has had were was are and the for not but can may also which their there these those into been than then they them what when where who whom whose will would could should about over under more most such some any each other only very both its our your you his her him she'.split(' '));
const words = (t: string) => (t.toLowerCase().match(/[a-z0-9][a-z0-9-]{3,}/g) ?? []).filter(w => !STOP.has(w));

/** Share of the reference answer's content words that the answer also contains (0..1). */
export function referenceRecall(answer: string, reference: string): number {
  const ref = [...new Set(words(reference))];
  if (!ref.length) {
    return 0;
  }
  const a = new Set(words(answer));
  return ref.filter(w => a.has(w)).length / ref.length;
}

export function median(xs: number[]): number {
  if (!xs.length) {
    return 0;
  }
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
