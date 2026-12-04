// Pure helpers: turn an answer (markdown, citations, tables) into plain sentences that sound right when read aloud.

/** Remove what a listener should not hear: citation marks like [1], markdown symbols, links, code fences, URLs. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, '$1')
    .replace(/\[\d+(?:\s*[,–-]\s*\d+)*\]/g, '')
    .replace(/https?:\/\/[^\s]*[^\s.,;:!?)]/g, ' link ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_`~>|]+/g, ' ')
    .replace(/(\d)\s*%/g, '$1 percent')
    .replace(/\$(\d[\d,]*(?:\.\d+)?)/g, '$1 dollars')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

const ABBREV = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|vs|etc|e\.g|i\.e|No|approx)\.$/i;

/** Split into sentences without cutting at abbreviations or decimals; long ones are broken at commas. */
export function toSentences(text: string, maxLen = 220): string[] {
  const t = speakable(text);
  if (!t) {
    return [];
  }
  const raw: string[] = [];
  let cur = '';
  for (const w of t.split(' ')) {
    cur += (cur ? ' ' : '') + w;
    if (/[.!?]["')\]]*$/.test(w) && !ABBREV.test(w) && !/^\d+\.$/.test(w)) {
      raw.push(cur);
      cur = '';
    }
  }
  if (cur) {
    raw.push(cur);
  }
  const out: string[] = [];
  for (const s of raw) {
    if (s.length <= maxLen) {
      out.push(s);
      continue;
    }
    let piece = '';
    for (const part of s.split(/(?<=,|;|:)\s+/)) {
      if (piece && piece.length + part.length + 1 > maxLen) {
        out.push(piece);
        piece = '';
      }
      piece += (piece ? ' ' : '') + part;
    }
    if (piece) {
      out.push(piece);
    }
  }
  return out;
}

/** For speaking while the answer is still streaming: the finished sentences so far, and where the unfinished rest starts. */
export function completeSentences(partial: string, alreadySpoken: number, final = false): {sentences: string[]; count: number} {
  const all = toSentences(partial);
  if (final) {
    return {sentences: all.slice(alreadySpoken), count: all.length};
  }
  const endsClean = /[.!?]["')\]]*\s*$/.test(speakable(partial));
  const done = endsClean ? all : all.slice(0, -1);
  return {sentences: done.slice(alreadySpoken), count: done.length};
}
