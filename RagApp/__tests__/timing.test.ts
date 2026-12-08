import {computeStages, percentile, relativeMarks, summarizeStages} from '../src/voice/timing';

describe('voice turn timing', () => {
  const full = {speechEnd: 1000, transcript: 1400, retrieved: 1450, firstToken: 3450, firstSentence: 3900, firstAudio: 4300, done: 9000};

  it('splits a full turn into stages that add up to TTFA', () => {
    const s = computeStages(full, 650);
    expect(s).toEqual({
      sttMs: 400, retrievalMs: 50, prefillMs: 2000, firstSentenceMs: 450, ttsStartMs: 400,
      ttfaMs: 3300, ttfaHeardMs: 3950, turnMs: 8000,
    });
    expect(s.sttMs! + s.retrievalMs! + s.prefillMs! + s.firstSentenceMs! + s.ttsStartMs!).toBe(s.ttfaMs);
  });

  it('leaves stages null when a mark is missing (instant reply has no retrieval)', () => {
    const s = computeStages({speechEnd: 0, transcript: 300, firstToken: 310, firstSentence: 320, firstAudio: 700});
    expect(s.retrievalMs).toBeNull();
    expect(s.prefillMs).toBeNull();
    expect(s.ttfaMs).toBe(700);
    expect(s.ttfaHeardMs).toBe(700);
  });

  it('never reports a negative stage', () => {
    expect(computeStages({speechEnd: 500, transcript: 400}).sttMs).toBeNull();
  });

  it('makes marks relative to speech end', () => {
    expect(relativeMarks(full)).toEqual({speechEnd: 0, transcript: 400, retrieved: 450, firstToken: 2450, firstSentence: 2900, firstAudio: 3300, done: 8000});
    expect(relativeMarks({})).toEqual({});
  });

  it('computes nearest-rank percentiles ignoring nulls', () => {
    expect(percentile([5, 1, null, 3, 2, 4], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
    expect(percentile([7], 90)).toBe(7);
    expect(percentile([null, undefined], 50)).toBeNull();
  });

  it('summarises every stage over many turns', () => {
    const rows = [computeStages(full), computeStages({...full, firstAudio: 5300}), computeStages({speechEnd: 0})];
    const ttfa = summarizeStages(rows).find(r => r.stage === 'ttfaMs')!;
    expect(ttfa).toEqual({stage: 'ttfaMs', n: 2, median: 3300, p90: 4300, max: 4300});
  });
});
