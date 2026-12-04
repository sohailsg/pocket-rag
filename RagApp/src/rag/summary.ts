// Whole-document summarisation helpers (pure, unit-tested). Used by engine.ts for a map-reduce summary.
import type {Msg} from './prompt';

const SUMMARY_RE = /\b(summar(y|ies|ise|ize|ising|izing)|overview|tl;?dr|recap|main points|key points|key takeaways|gist)\b/i;
export const isSummaryRequest = (q: string): boolean => SUMMARY_RE.test(q);

/** "in 1000 words" -> 1000. Returns null when no length is asked for. */
export function parseRequestedWords(q: string): number | null {
  const m = q.match(/(\d[\d,]*)\s*(?:-|\s)?words?\b/i);
  if (!m) {
    return null;
  }
  const n = parseInt(m[1].replace(/,/g, ''), 10);
  return n > 0 ? n : null;
}

export const DEFAULT_WORDS = 250;
const TOKENS_PER_WORD = 1.5;

export type OutputPlan = {words: number; tokens: number; capped: boolean; notesChars: number};

/**
 * How long the final write-up can be. The final call holds: instructions (~350 tokens), the condensed notes
 * (30% of the window) and the answer itself, all inside the context window.
 */
export function planOutput(requestedWords: number | null, ctx: number, docWords = Infinity): OutputPlan {
  // A summary longer than ~60% of the document would only pad or repeat it.
  const wanted = Math.min(requestedWords ?? DEFAULT_WORDS, Math.max(100, Math.round(docWords * 0.6)));
  const notesTokens = Math.floor(ctx * 0.3);
  const maxTokens = Math.max(150, ctx - notesTokens - 350);
  const wantedTokens = Math.ceil(wanted * TOKENS_PER_WORD);
  const tokens = Math.min(wantedTokens, maxTokens);
  return {words: Math.floor(tokens / TOKENS_PER_WORD), tokens, capped: tokens < wantedTokens, notesChars: notesTokens * 3};
}

/** Group consecutive texts into batches of at most maxChars (a single oversized text is kept alone). */
export function batchTexts(texts: string[], maxChars: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const t of texts) {
    if (cur && cur.length + t.length + 2 > maxChars) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? cur + '\n\n' + t : t;
  }
  if (cur) {
    out.push(cur);
  }
  return out;
}

/** Cut a reply that ran out of tokens back to its last full sentence. */
export function trimToSentence(text: string): string {
  const t = text.replace(/\n\s*(\d+[.)]|[-*•])\s*$/, '').trimEnd(); // drop an orphan list marker
  if (/[.!?]["')\]]*$/.test(t)) {
    return t;
  }
  const m = [...t.matchAll(/[.!?]["')\]]*(?=\s|$)/g)].pop();
  return m && m.index !== undefined && m.index > t.length * 0.3 ? t.slice(0, m.index + m[0].length) : t;
}

/** Drop sentences that already appeared (small models loop when asked for more than the source holds). */
export function dedupeSentences(text: string): string {
  const seen = new Set<string>();
  const parts = text.match(/[^.!?\n]+[.!?]*\s*|\n+/g) ?? [text];
  return parts
    .filter(p => {
      const k = p.trim().toLowerCase();
      if (!k || /^\n+$/.test(p)) {
        return true;
      }
      if (seen.has(k)) {
        return false;
      }
      seen.add(k);
      return true;
    })
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** The document a summary request is about: a file named in the question, else the only/most recent one. */
export function pickDocument(question: string, docs: {file_name: string}[]): string | null {
  const q = question.toLowerCase();
  const named = docs.find(d => {
    const full = d.file_name.toLowerCase();
    const stem = full.replace(/\.[^.]+$/, '');
    return q.includes(full) || (stem.length >= 4 && q.includes(stem));
  });
  return (named ?? docs[0])?.file_name ?? null;
}

export function notesMessages(part: string, i: number, n: number): Msg[] {
  return [
    {
      role: 'system',
      content: 'You take study notes. Use only the text given. Write 4 to 8 short bullet points covering every distinct topic, fact, number and name in the text. No introduction.',
    },
    {role: 'user', content: `Text (part ${i} of ${n}):\n${part}\n\nNotes:`},
  ];
}

export function mergeMessages(notes: string): Msg[] {
  return [
    {role: 'system', content: 'You condense notes. Keep every topic, number and name. Write short bullet points, in the same order. No introduction.'},
    {role: 'user', content: `Notes:\n${notes}\n\nCondensed notes:`},
  ];
}

export function finalMessages(question: string, notes: string, words: number): Msg[] {
  return [
    {
      role: 'system',
      content:
        `You write summaries from notes. Use only the notes. Cover EVERY topic in the notes, in the order they appear, giving each topic its own short paragraph with a bold-free plain heading line. ` +
        `Write about ${words} words and end with a complete concluding sentence. Do not invent details.`,
    },
    {role: 'user', content: `Notes about the document:\n${notes}\n\nRequest: ${question}\n\nSummary:`},
  ];
}
