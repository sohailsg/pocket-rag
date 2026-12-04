import {
  aggregateRetrieval,
  chunkHasEvidence,
  evidenceCoverage,
  firstHitRank,
  keywordScore,
  median,
} from '../src/eval/metrics';

const ev = (doc: string, text: string) => ({doc, text});
const ch = (file: string, text: string) => ({file, text});

describe('retrieval metrics', () => {
  it('matches evidence only in the right document, ignoring whitespace', () => {
    expect(chunkHasEvidence(ch('a.md', 'free   for\norders above 50 euros'), ev('a.md', 'free for orders above 50 euros'))).toBe(true);
    expect(chunkHasEvidence(ch('b.md', 'free for orders above 50 euros'), ev('a.md', 'free for orders above 50 euros'))).toBe(false);
  });

  it('finds the first hit rank', () => {
    const chunks = [ch('a.md', 'x'), ch('a.md', 'has the fact'), ch('a.md', 'has the fact too')];
    expect(firstHitRank(chunks, [ev('a.md', 'the fact')])).toBe(2);
    expect(firstHitRank(chunks, [ev('a.md', 'absent')])).toBeNull();
    expect(firstHitRank([], [ev('a.md', 'x')])).toBeNull();
  });

  it('computes evidence coverage within top k', () => {
    const chunks = [ch('a.md', 'alpha'), ch('a.md', 'beta'), ch('a.md', 'gamma')];
    const evid = [ev('a.md', 'alpha'), ev('a.md', 'gamma')];
    expect(evidenceCoverage(chunks, evid, 1)).toBe(0.5);
    expect(evidenceCoverage(chunks, evid, 3)).toBe(1);
    expect(evidenceCoverage(chunks, [], 3)).toBe(0);
  });

  it('aggregates hit@k and MRR', () => {
    const a = aggregateRetrieval([1, 3, null, 5], [1, 0.5, 0, 1]);
    expect(a.n).toBe(4);
    expect(a.hit1).toBe(0.25);
    expect(a.hit3).toBe(0.5);
    expect(a.hit5).toBe(0.75);
    expect(a.mrr).toBeCloseTo((1 + 1 / 3 + 0 + 1 / 5) / 4, 6);
    expect(a.coverage5).toBeCloseTo(0.625, 6);
    expect(aggregateRetrieval([]).n).toBe(0);
  });
});

describe('answer proxy score', () => {
  it('needs all keywords, case-insensitive', () => {
    expect(keywordScore('You get 24 days of Leave', ['24', 'leave'])).toBe(true);
    expect(keywordScore('You get 24 days', ['24', 'leave'])).toBe(false);
    expect(keywordScore('anything', [])).toBe(false);
  });
  it('median', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

import {referenceRecall} from '../src/eval/metrics';
describe('referenceRecall', () => {
  it('measures content-word overlap with the reference answer', () => {
    const ref = 'The interferon pathway is perpetually switched on in some bat species.';
    expect(referenceRecall('Bats keep the interferon pathway switched on all the time, in some species.', ref)).toBeGreaterThan(0.6);
    expect(referenceRecall('I could not find that.', ref)).toBe(0);
    expect(referenceRecall('anything', '')).toBe(0);
  });
});
