import {completeSentences, speakable, toSentences} from '../src/voice/speakable';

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

describe('completeSentences (streaming)', () => {
  it('holds back the unfinished last sentence', () => {
    const a = completeSentences('First one. Second is still comi', 0);
    expect(a).toEqual({sentences: ['First one.'], count: 1});
    const b = completeSentences('First one. Second is done. Thi', a.count);
    expect(b).toEqual({sentences: ['Second is done.'], count: 2});
  });
  it('speaks everything once the text ends cleanly', () => {
    expect(completeSentences('Only one.', 0).sentences).toEqual(['Only one.']);
  });
  it('recognizes sentence end even when followed by a citation', () => {
    expect(completeSentences('Lunch costs 6 euros. [1]', 0)).toEqual({sentences: ['Lunch costs 6 euros.'], count: 1});
  });
  it('flushes unpunctuated final sentence when final=true', () => {
    expect(completeSentences('First sentence. Second without dot', 1, true)).toEqual({sentences: ['Second without dot'], count: 2});
  });
});
