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

/** How much of a streaming answer has been handed to the voice: whole sentences, plus the opening clause of the next one. */
export type SpeakCursor = {sentences: number; clause: string};
export const NOTHING_SPOKEN: SpeakCursor = {sentences: 0, clause: ''};
export const hasSpoken = (c: SpeakCursor) => c.sentences > 0 || c.clause !== '';

/** Words a clause needs before the first one is spoken on its own (plan Phase 3: earlier first audio). */
export const CLAUSE_MIN_WORDS = 6;

/** The opening clause of an unfinished sentence, if it is long enough to say on its own: "In the first quarter of 2024," */
export function openingClause(sentence: string, minWords = CLAUSE_MIN_WORDS): string | null {
  // A break is , ; or : followed by a space and more text, so "1,000" and a comma at the very end do not count.
  for (const m of sentence.matchAll(/[,;:](?=\s+\S)/g)) {
    const clause = sentence.slice(0, m.index + 1);
    const open = (a: string, b: string) => clause.split(a).length - clause.split(b).length;
    if (open('(', ')') > 0 || open('[', ']') > 0) {
      continue; // inside brackets, e.g. a citation still streaming in: [1, 2
    }
    if (clause.split(' ').length >= minWords) {
      return clause;
    }
  }
  return null;
}

/**
 * For speaking while the answer is still streaming: the finished pieces since the cursor, and the new cursor.
 * Whole sentences are spoken once they end. Before anything has been spoken, the first sentence's opening clause
 * is spoken as soon as it is complete, so the voice starts sooner; the rest of that sentence follows when it ends.
 */
export function completeSentences(partial: string, cursor: SpeakCursor, final = false, clauseFirst = true): {sentences: string[]; cursor: SpeakCursor} {
  const all = toSentences(partial);
  const endsClean = /[.!?]["')\]]*\s*$/.test(speakable(partial));
  const done = final || endsClean ? all : all.slice(0, -1);
  const out: string[] = [];
  for (let i = cursor.sentences; i < done.length; i++) {
    let s = done[i];
    if (i === cursor.sentences && cursor.clause) {
      // The opening was already said; say the rest. If the text changed under it, say the sentence whole.
      s = s.startsWith(cursor.clause) ? s.slice(cursor.clause.length).trim() : s;
    }
    if (s) {
      out.push(s);
    }
  }
  if (done.length > cursor.sentences || final) {
    return {sentences: out, cursor: {sentences: Math.max(done.length, cursor.sentences), clause: ''}};
  }
  if (clauseFirst && !hasSpoken(cursor) && all.length > done.length) {
    const clause = openingClause(all[done.length]);
    if (clause) {
      return {sentences: [clause], cursor: {sentences: cursor.sentences, clause}};
    }
  }
  return {sentences: out, cursor};
}
