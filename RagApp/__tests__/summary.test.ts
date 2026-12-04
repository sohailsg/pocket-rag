import {batchTexts, isSummaryRequest, parseRequestedWords, pickDocument, planOutput, trimToSentence} from '../src/rag/summary';

describe('summary helpers', () => {
  it('detects summary requests', () => {
    expect(isSummaryRequest('summarize this document in 1000 words')).toBe(true);
    expect(isSummaryRequest('Give me an overview')).toBe(true);
    expect(isSummaryRequest('How many days of leave?')).toBe(false);
  });
  it('parses requested words', () => {
    expect(parseRequestedWords('summarize in 1000 words')).toBe(1000);
    expect(parseRequestedWords('a 500-word summary')).toBe(500);
    expect(parseRequestedWords('summary in 1,200 words')).toBe(1200);
    expect(parseRequestedWords('summarize it')).toBeNull();
  });
  it('plans output within the context window', () => {
    const small = planOutput(1000, 2048);
    expect(small.capped).toBe(true);
    expect(small.tokens + 350 + 614).toBeLessThanOrEqual(2048);
    const big = planOutput(1000, 4096);
    expect(big.capped).toBe(false);
    expect(big.words).toBe(1000);
    expect(planOutput(null, 2048).words).toBe(250);
  });
  it('batches in order under the limit', () => {
    const b = batchTexts(['a'.repeat(50), 'b'.repeat(50), 'c'.repeat(50)], 110);
    expect(b.length).toBe(2);
    expect(b[0].startsWith('a')).toBe(true);
    expect(b[1].startsWith('c')).toBe(true);
    expect(batchTexts(['x'.repeat(500)], 100)).toHaveLength(1);
  });
  it('trims to the last full sentence', () => {
    expect(trimToSentence('One. Two is here. Thr')).toBe('One. Two is here.');
    expect(trimToSentence('Done.')).toBe('Done.');
    expect(trimToSentence('no punctuation at all')).toBe('no punctuation at all');
  });
  it('picks the named document, else the newest', () => {
    const docs = [{file_name: 'newest.pdf'}, {file_name: 'lab_safety.docx'}];
    expect(pickDocument('summarize lab_safety', docs)).toBe('lab_safety.docx');
    expect(pickDocument('summarize it', docs)).toBe('newest.pdf');
    expect(pickDocument('x', [])).toBeNull();
  });
});

import {dedupeSentences} from '../src/rag/summary';
describe('length and repetition', () => {
  it('does not pad a short document', () => {
    expect(planOutput(1000, 4096, 300).words).toBe(180);
  });
  it('removes repeated sentences', () => {
    expect(dedupeSentences('A is true. B is true. A is true. C.')).toBe('A is true. B is true. C.');
  });
});
it('drops an orphan list marker and only blames memory when memory is the limit', () => {
  expect(trimToSentence('Point one is here.\n\n3.')).toBe('Point one is here.');
  expect(planOutput(1000, 2048, 300).capped).toBe(false);
  expect(planOutput(1000, 2048, 5000).capped).toBe(true);
});
