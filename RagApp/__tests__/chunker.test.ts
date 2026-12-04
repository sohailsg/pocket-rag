import {chunkPages, mergePieces, splitRecursive} from '../src/ingest/chunker';

const lorem = (n: number) => Array.from({length: n}, (_, i) => `Sentence number ${i} talks about topic ${i % 7}.`).join(' ');

describe('chunker', () => {
  test('short text stays one chunk', () => {
    const c = chunkPages([{page: 1, text: 'A short note about refunds and returns.'}], {chunkSize: 400, overlap: 60});
    expect(c).toHaveLength(1);
    expect(c[0].page).toBe(1);
  });

  test.each([200, 400, 800])('no chunk exceeds size %i (plus overlap tolerance)', size => {
    const c = chunkPages([{page: null, text: lorem(200)}], {chunkSize: size, overlap: Math.floor(size * 0.15)});
    expect(c.length).toBeGreaterThan(1);
    for (const ch of c) {
      expect(ch.text.length).toBeLessThanOrEqual(size);
    }
  });

  test('overlap repeats text between neighbours', () => {
    const c = chunkPages([{page: null, text: lorem(60)}], {chunkSize: 300, overlap: 80});
    const tail = c[0].text.slice(-30);
    expect(c[1].text.includes(tail.trim().split(' ').slice(-2).join(' '))).toBe(true);
  });

  test('no text is lost when overlap is 0', () => {
    const text = lorem(80);
    const c = chunkPages([{page: null, text}], {chunkSize: 250, overlap: 0});
    const joined = c.map(x => x.text).join(' ').replace(/\s+/g, ' ');
    expect(joined).toBe(text.replace(/\s+/g, ' '));
  });

  test('markdown headings are tracked across chunks and pages', () => {
    const md = `# Intro\n${lorem(20)}\n\n## Details\n${lorem(20)}`;
    const c = chunkPages([{page: 1, text: md}, {page: 2, text: lorem(10)}], {chunkSize: 300, overlap: 40});
    expect(c.some(x => x.heading === 'Intro')).toBe(true);
    expect(c.some(x => x.heading === 'Details')).toBe(true);
    expect(c[c.length - 1].heading).toBe('Details'); // heading carries onto page 2
    expect(c[c.length - 1].page).toBe(2);
  });

  test('indices are sequential', () => {
    const c = chunkPages([{page: null, text: lorem(100)}]);
    c.forEach((x, i) => expect(x.index).toBe(i));
  });

  test('a long word with no separators is hard-split', () => {
    const c = chunkPages([{page: null, text: 'x'.repeat(1000)}], {chunkSize: 200, overlap: 20});
    expect(c.length).toBeGreaterThanOrEqual(5);
    c.forEach(x => expect(x.text.length).toBeLessThanOrEqual(200));
  });

  test('empty and whitespace pages give no chunks', () => {
    expect(chunkPages([{page: 1, text: '   \n\n  '}])).toHaveLength(0);
  });

  test('invalid options throw', () => {
    expect(() => chunkPages([], {chunkSize: 100, overlap: 100})).toThrow();
  });

  test('splitRecursive prefers paragraph breaks', () => {
    const parts = splitRecursive('aaa aaa\n\nbbb bbb\n\nccc ccc', 10);
    expect(parts).toEqual(['aaa aaa\n\n', 'bbb bbb\n\n', 'ccc ccc']);
    expect(mergePieces(parts, 10, 0)).toHaveLength(3);
  });
});

describe('parent-child chunking', () => {
  const {chunkParentChild} = require('../src/ingest/chunker');
  const text = Array.from({length: 40}, (_, i) => `Sentence number ${i} says something specific about topic ${i}.`).join(' ');
  it('children are small, parents are large, and each child text lies inside its parent', () => {
    const ch = chunkParentChild([{page: null, text}], {childSize: 200, parentSize: 800});
    expect(ch.length).toBeGreaterThan(5);
    for (const c of ch) {
      expect(c.text.length).toBeLessThanOrEqual(200);
      expect(c.parent.length).toBeLessThanOrEqual(800);
      expect(c.parent).toContain(c.text.slice(0, 30));
    }
    expect(ch.map((c: any) => c.index)).toEqual(ch.map((_: any, i: number) => i));
  });
});
