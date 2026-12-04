import {chunkPages, chunkTable, splitBlocks} from '../src/ingest/chunker';

const rows = Array.from({length: 14}, (_, i) => `| Plan ${i + 1} | $${(i + 1) * 10} | ${(i + 1) * 5} GB | ${i + 2} users |`).join('\n');
const md = `# Pricing\n\nIntro text about the plans.\n\n| Plan | Price | Storage | Seats |\n|---|---|---|---|\n${rows}\n\nClosing note after the table.\n`;

describe('markdown tables', () => {
  it('separates tables from prose', () => {
    const b = splitBlocks('Some text here.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nAfter.');
    expect(b.map(x => x.table)).toEqual([false, true, false]);
  });
  it('rewrites every row with its column names and never cuts a row', () => {
    const cs = chunkPages([{page: 1, text: md}], {chunkSize: 300, overlap: 45}).filter(c => c.text.includes('Price:'));
    expect(cs.length).toBeGreaterThan(1);
    for (const c of cs) {
      for (const line of c.text.split('\n')) {
        expect(line).toMatch(/^Plan: Plan \d+; Price: \$\d+; Storage: \d+ GB; Seats: \d+ users$/);
      }
    }
    const all = cs.map(c => c.text).join('\n');
    for (let i = 1; i <= 14; i++) {
      expect(all).toContain(`Plan: Plan ${i};`);
    }
  });
  it('keeps a small table in one chunk and tolerates a header-only table', () => {
    expect(chunkTable('| A | B |\n|---|---|\n| 1 | 2 |', 300)).toEqual(['A: 1; B: 2']);
    expect(chunkTable('| A | B |\n|---|---|', 300)).toHaveLength(1);
  });
});
