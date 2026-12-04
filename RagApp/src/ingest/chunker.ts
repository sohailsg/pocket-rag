// Recursive, structure-aware chunker. Pure TypeScript so it can be unit-tested without a device.
// Sizes are in characters (decision: compare 200 / 400 / 800).

export type Page = {page: number | null; text: string};
export type Chunk = {
  index: number;
  page: number | null;
  heading: string | null;
  text: string;
  parent?: string | null; // parent-child chunking: the larger passage this chunk belongs to
};
export type ChunkOptions = {
  chunkSize: number; // max characters per chunk
  overlap: number; // characters carried over from the previous chunk
};

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = {chunkSize: 400, overlap: 60};

const SEPARATORS = ['\n\n', '\n', '. ', '? ', '! ', '; ', ', ', ' '];
const FENCE_RE = /^\s*(```|~~~)/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;

/** Split text into pieces no longer than `size`, preferring the largest separator that works. */
export function splitRecursive(text: string, size: number, seps: string[] = SEPARATORS): string[] {
  if (text.length <= size) {
    return [text];
  }
  const sep = seps.find(s => text.includes(s));
  if (sep === undefined) {
    // No separator left: hard split.
    const out: string[] = [];
    for (let i = 0; i < text.length; i += size) {
      out.push(text.slice(i, i + size));
    }
    return out;
  }
  const rest = seps.slice(seps.indexOf(sep) + 1);
  const parts = text.split(sep);
  const pieces: string[] = [];
  parts.forEach((p, i) => {
    const piece = i < parts.length - 1 ? p + sep : p;
    if (piece.length > size) {
      pieces.push(...splitRecursive(piece, size, rest));
    } else if (piece.length > 0) {
      pieces.push(piece);
    }
  });
  return pieces;
}

/** Greedily merge small pieces up to `size`, carrying `overlap` characters into the next chunk. */
export function mergePieces(pieces: string[], size: number, overlap: number): string[] {
  const chunks: string[] = [];
  let cur = '';
  for (const piece of pieces) {
    if (cur.length + piece.length > size && cur.length > 0) {
      chunks.push(cur.trim());
      const tail = overlap > 0 ? cur.slice(Math.max(0, cur.length - overlap)) : '';
      // Start the next chunk on a word boundary so we don't begin mid-word.
      const cut = tail.indexOf(' ');
      cur = cut > 0 && cut < tail.length - 1 ? tail.slice(cut + 1) : tail;
      // The carried overlap must not push the next piece over the size limit.
      if (cur.length + piece.length > size) {
        cur = '';
      }
    }
    cur += piece;
  }
  if (cur.trim().length > 0) {
    chunks.push(cur.trim());
  }
  return chunks;
}

/** Split a page into sections by markdown headings, tracking the active heading. */
function sections(text: string, startHeading: string | null): {heading: string | null; text: string}[] {
  const out: {heading: string | null; text: string}[] = [];
  let heading = startHeading;
  let buf: string[] = [];
  const flush = () => {
    const t = buf.join('\n');
    if (t.trim().length > 0) {
      out.push({heading, text: t});
    }
    buf = [];
  };
  let fence = false;
  for (const line of text.split('\n')) {
    if (FENCE_RE.test(line)) {
      fence = !fence;
    }
    const m = fence ? null : HEADING_RE.exec(line); // a "# comment" inside a code block is not a heading
    if (m) {
      flush();
      heading = m[2];
      buf.push(line);
    } else {
      buf.push(line);
    }
  }
  flush();
  return out;
}

const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isSep = (l: string) => /^[\s|:-]+$/.test(l) && l.includes('-');

export type Block = {table: boolean; code?: boolean; text: string};

/** Split a section into prose, Markdown table (consecutive `| ... |` lines) and fenced code blocks. */
export function splitBlocks(text: string): Block[] {
  const out: Block[] = [];
  let cur: string[] = [];
  let kind: 'prose' | 'table' | 'code' = 'prose';
  const flush = () => {
    if (cur.join('').trim()) {
      out.push({table: kind === 'table', code: kind === 'code', text: cur.join('\n')});
    }
    cur = [];
  };
  for (const line of text.split('\n')) {
    if (kind === 'code') {
      cur.push(line);
      if (FENCE_RE.test(line)) {
        flush();
        kind = 'prose';
      }
      continue;
    }
    if (FENCE_RE.test(line)) {
      flush();
      kind = 'code';
      cur.push(line);
      continue;
    }
    const next = isRow(line) ? 'table' : 'prose';
    if (next !== kind) {
      flush();
      kind = next;
    }
    cur.push(line);
  }
  flush();
  return out;
}

/** A code block is kept whole when it fits; otherwise it is cut between lines, never inside one. */
export function chunkCode(code: string, size: number): string[] {
  if (code.length <= size) {
    return [code];
  }
  const out: string[] = [];
  let cur = '';
  for (const line of code.split('\n')) {
    if (cur && cur.length + line.length + 1 > size) {
      out.push(cur);
      cur = '';
    }
    cur += (cur ? '\n' : '') + line;
  }
  if (cur) {
    out.push(cur);
  }
  return out;
}

const cells = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

/**
 * Chunk a table by rows. Each row is rewritten as "Column: value; Column: value" so it carries its own column
 * names (small models misread bare `| a | b |` rows, and a chunk that starts mid-table would lose the header).
 */
export function chunkTable(table: string, size: number): string[] {
  const lines = table.split('\n').filter(l => l.trim());
  const hasSep = isSep(lines[1] ?? '');
  const head = cells(lines[0] ?? '');
  const body = lines.slice(hasSep ? 2 : 1);
  const rowText = (l: string) =>
    cells(l)
      .map((v, i) => (head[i] ? `${head[i]}: ${v}` : v))
      .join('; ');
  const rows = body.map(rowText);
  if (!rows.length) {
    return [head.join(' | ')];
  }
  const out: string[] = [];
  let cur: string[] = [];
  let n = 0;
  for (const r of rows) {
    if (cur.length && n + r.length + 1 > size) {
      out.push(cur.join('\n'));
      cur = [];
      n = 0;
    }
    cur.push(r);
    n += r.length + 1;
  }
  out.push(cur.join('\n'));
  return out;
}

export function chunkPages(pages: Page[], opts: ChunkOptions = DEFAULT_CHUNK_OPTIONS): Chunk[] {
  const {chunkSize, overlap} = opts;
  if (chunkSize <= 0 || overlap < 0 || overlap >= chunkSize) {
    throw new Error('invalid chunk options: need chunkSize > 0 and 0 <= overlap < chunkSize');
  }
  const chunks: Chunk[] = [];
  let heading: string | null = null;
  for (const pg of pages) {
    const normalized = pg.text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    for (const sec of sections(normalized, heading)) {
      heading = sec.heading;
      for (const block of splitBlocks(sec.text)) {
        const merged = block.table
          ? chunkTable(block.text, chunkSize)
          : block.code
            ? chunkCode(block.text, chunkSize)
            : mergePieces(splitRecursive(block.text, chunkSize), chunkSize, overlap);
        for (const text of merged) {
          if (text.length >= 20 || merged.length === 1) {
            chunks.push({index: chunks.length, page: pg.page, heading: sec.heading, text});
          }
        }
      }
    }
  }
  return chunks;
}

export type ParentChildOptions = {childSize: number; parentSize: number; overlapRatio?: number};

/**
 * Parent-child chunking: small child chunks are embedded and searched (precise matching), but each child
 * carries its larger parent passage, which is what the model reads (more context around the match).
 */
export function chunkParentChild(pages: Page[], o: ParentChildOptions): Chunk[] {
  const ratio = o.overlapRatio ?? 0.15;
  const parents = chunkPages(pages, {chunkSize: o.parentSize, overlap: Math.round(o.parentSize * ratio)});
  const out: Chunk[] = [];
  for (const p of parents) {
    const kids = chunkPages([{page: p.page, text: p.text}], {chunkSize: o.childSize, overlap: Math.round(o.childSize * ratio)});
    for (const k of kids) {
      out.push({index: out.length, page: p.page, heading: p.heading, text: k.text, parent: p.text});
    }
  }
  return out;
}
