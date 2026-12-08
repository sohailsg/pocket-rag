import {completeSentences, NOTHING_SPOKEN, openingClause, speakable, toSentences} from '../src/voice/speakable';

describe('speakable', () => {
  it('drops citations, markdown and links', () => {
    expect(speakable('The fee is **$50** [1][2]. See [the page](http://x.io/a) and https://x.io.')).toBe('The fee is 50 dollars. See the page and link.');
  });
  it('reads percent and skips code', () => {
    expect(speakable('Up 12% ```code here``` ok')).toBe('Up 12 percent ok');
  });
});

describe('toSentences', () => {
  it('splits on sentence ends but not on abbreviations or decimals', () => {
    expect(toSentences('Dr. Lee paid 3.5 dollars. It was fine! Really?')).toEqual(['Dr. Lee paid 3.5 dollars.', 'It was fine!', 'Really?']);
  });
  it('breaks very long sentences at commas', () => {
    const s = Array.from({length: 30}, (_, i) => `item number ${i}`).join(', ') + '.';
    const out = toSentences(s, 100);
    expect(out.length).toBeGreaterThan(2);
    expect(out.every(x => x.length <= 110)).toBe(true);
  });
  it('returns nothing for empty text', () => {
    expect(toSentences('  [1]  ')).toEqual([]);
  });
});

const C = (sentences: number, clause = '') => ({sentences, clause});

describe('completeSentences (streaming)', () => {
  it('holds back the unfinished last sentence', () => {
    const a = completeSentences('First one. Second is still comi', NOTHING_SPOKEN);
    expect(a).toEqual({sentences: ['First one.'], cursor: C(1)});
    const b = completeSentences('First one. Second is done. Thi', a.cursor);
    expect(b).toEqual({sentences: ['Second is done.'], cursor: C(2)});
  });
  it('speaks everything once the text ends cleanly', () => {
    expect(completeSentences('Only one.', NOTHING_SPOKEN).sentences).toEqual(['Only one.']);
  });
  it('recognizes sentence end even when followed by a citation', () => {
    expect(completeSentences('Lunch costs 6 euros. [1]', NOTHING_SPOKEN)).toEqual({sentences: ['Lunch costs 6 euros.'], cursor: C(1)});
  });
  it('flushes unpunctuated final sentence when final=true', () => {
    expect(completeSentences('First sentence. Second without dot', C(1), true)).toEqual({sentences: ['Second without dot'], cursor: C(2)});
  });
});

describe('clause-level first audio', () => {
  it('speaks a long opening clause before its sentence ends, then the rest', () => {
    const a = completeSentences('In the first quarter of 2024, revenue gr', NOTHING_SPOKEN);
    expect(a).toEqual({sentences: ['In the first quarter of 2024,'], cursor: C(0, 'In the first quarter of 2024,')});
    // nothing new until the sentence ends; no second clause
    expect(completeSentences('In the first quarter of 2024, revenue grew by twelve, mostly', a.cursor)).toEqual({sentences: [], cursor: a.cursor});
    const b = completeSentences('In the first quarter of 2024, revenue grew by 12 percent. Costs', a.cursor);
    expect(b).toEqual({sentences: ['revenue grew by 12 percent.'], cursor: C(1)});
    expect(completeSentences('In the first quarter of 2024, revenue grew by 12 percent. Costs fell', b.cursor, true).sentences).toEqual(['Costs fell']);
  });
  it('waits for a short clause to grow, and for the comma to be followed by text', () => {
    expect(completeSentences('Yes, the office opens at', NOTHING_SPOKEN).sentences).toEqual([]);
    expect(completeSentences('The fee for one adult is 1,', NOTHING_SPOKEN).sentences).toEqual([]);
    expect(completeSentences('The fee for one adult is 1,000 euros per', NOTHING_SPOKEN).sentences).toEqual([]);
  });
  it('uses the first break with enough words', () => {
    expect(openingClause('Yes, the office opens at nine, except on public holidays')).toBe('Yes, the office opens at nine,');
  });
  it('does not cut inside an unfinished citation', () => {
    expect(openingClause('The policy covers six named cases [1, 2 and more')).toBeNull();
  });
  it('only does this for the first piece of an answer', () => {
    expect(completeSentences('Done here. In the first quarter of 2024, revenue gr', C(1)).sentences).toEqual([]);
  });
  it('says the whole sentence if the text under the clause changed', () => {
    expect(completeSentences('Totally different opening words of this one now.', C(0, 'In the first quarter of 2024,')).sentences).toEqual(['Totally different opening words of this one now.']);
  });
  it('final flush after a clause says only the remainder', () => {
    expect(completeSentences('In the first quarter of 2024, revenue grew', C(0, 'In the first quarter of 2024,'), true).sentences).toEqual(['revenue grew']);
  });
});
