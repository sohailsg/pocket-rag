import {synthChunk, synthDocument} from '../src/eval/synth';

describe('synthetic distractors', () => {
  it('is deterministic', () => {
    expect(synthChunk(42)).toBe(synthChunk(42));
    expect(synthChunk(42)).not.toBe(synthChunk(43));
  });
  it('has a chunk-like length', () => {
    for (let i = 0; i < 200; i++) {
      const t = synthChunk(i);
      expect(t.length).toBeGreaterThan(250);
      expect(t.length).toBeLessThan(520);
    }
  });
  it('is almost always unique across 5000 chunks', () => {
    const set = new Set<string>();
    for (let d = 0; d < 100; d++) {
      synthDocument(d, 50).forEach(c => set.add(c.text));
    }
    expect(set.size).toBeGreaterThan(4950);
  });
  it('never mentions the real eval entities', () => {
    const bad = /Brightwater|AquaPure|Falcon|RMA-|Priya|Tomas Ruiz/i;
    for (let i = 0; i < 3000; i++) {
      expect(bad.test(synthChunk(i))).toBe(false);
    }
  });
});
