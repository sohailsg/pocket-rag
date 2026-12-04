import {cleanMarkdown, stripFrontMatter} from '../src/ingest/mdclean';
import {chunkCode, chunkPages, splitBlocks} from '../src/ingest/chunker';

describe('markdown cleaning', () => {
  it('turns front matter into a title', () => {
    expect(stripFrontMatter('---\ntitle: "Guide"\ntags: [a]\n---\nBody')).toBe('# Guide\n\nBody');
    expect(stripFrontMatter('no front matter')).toBe('no front matter');
    expect(stripFrontMatter('Hello\n---\nnot front matter\n---\n')).toContain('Hello');
  });
  it('keeps link text, drops urls, bold markers and comments', () => {
    expect(cleanMarkdown('See [the docs](https://x.com/a_b) now. **Important** <!-- hidden --> text.')).toBe('See the docs now. Important text.');
  });
  it('leaves images and code blocks alone', () => {
    const md = 'Text ![alt](a.png)\n\n```js\nconst a = [1](2) ** 3;\n# not a heading\n```\n';
    const out = cleanMarkdown(md);
    expect(out).toContain('![alt](a.png)');
    expect(out).toContain('const a = [1](2) ** 3;');
  });
});

describe('code blocks in chunks', () => {
  const md = '# Setup\n\n```bash\n# install deps\nnpm install\n\n# run\nnpm start\n```\n\nAfter the code.\n';
  it('does not treat # lines inside a fence as headings and keeps the block whole', () => {
    const cs = chunkPages([{page: 1, text: md}], {chunkSize: 400, overlap: 40});
    expect(cs.every(c => c.heading === 'Setup')).toBe(true);
    expect(cs.some(c => c.text.includes('npm install') && c.text.includes('npm start'))).toBe(true);
  });
  it('splits oversized code between lines only', () => {
    const code = ['```', ...Array.from({length: 30}, (_, i) => `line number ${i}`), '```'].join('\n');
    const parts = chunkCode(code, 120);
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach(p => p.split('\n').forEach(l => expect(l).toMatch(/^(```|line number \d+)$/)));
    expect(splitBlocks(code)).toHaveLength(1);
  });
});
