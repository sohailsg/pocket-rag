// Pure UI helpers (unit-tested): setup progress, source grouping, relative dates, example questions.

export type SetupInput = {chatInstalled: boolean; embedInstalled: boolean; docCount: number};
export type SetupStep = {id: 'chat' | 'embed' | 'doc'; label: string; done: boolean};

export function setupSteps(i: SetupInput): SetupStep[] {
  return [
    {id: 'chat', label: 'Add a chat model', done: i.chatInstalled},
    {id: 'embed', label: 'Add an embedding model', done: i.embedInstalled},
    {id: 'doc', label: 'Import a document', done: i.docCount > 0},
  ];
}

/** The first step that is not done, or null when setup is finished. */
export const nextStep = (steps: SetupStep[]): SetupStep | null => steps.find(s => !s.done) ?? null;

export type SourceIn = {file: string; page: number | null; heading: string | null; text: string};
export type SourceGroup = {key: string; label: string; numbers: number[]; cited: boolean; passages: {n: number; heading: string | null; text: string}[]};

/** One chip per file+page: [1] and [3] from the same page become a single "file · p.2" chip. */
export function groupSources(sources: SourceIn[], cited: number[]): SourceGroup[] {
  const out = new Map<string, SourceGroup>();
  sources.forEach((s, idx) => {
    const n = idx + 1;
    const key = `${s.file}|${s.page ?? ''}`;
    let g = out.get(key);
    if (!g) {
      g = {key, label: s.page != null ? `${s.file} · p.${s.page}` : s.file, numbers: [], cited: false, passages: []};
      out.set(key, g);
    }
    g.numbers.push(n);
    g.cited = g.cited || cited.includes(n);
    g.passages.push({n, heading: s.heading, text: s.text});
  });
  // Sources the answer actually cites come first.
  return [...out.values()].sort((a, b) => Number(b.cited) - Number(a.cited));
}

export function relativeTime(ts: number, now = Date.now()): string {
  const min = Math.floor((now - ts) / 60000);
  if (min < 1) {
    return 'just now';
  }
  if (min < 60) {
    return `${min} min ago`;
  }
  const h = Math.floor(min / 60);
  if (h < 24) {
    return `${h} h ago`;
  }
  const d = Math.floor(h / 24);
  return d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(ts).toISOString().slice(0, 10);
}

export function exampleQuestions(fileNames: string[]): string[] {
  const base = fileNames.slice(0, 2).map(f => `Summarize ${f}`);
  return [...base, 'What are the key deadlines or numbers I should know?'].slice(0, 3);
}

export function formatDetails(r: {mode: string; retrievalMs: number; ttftMs: number; tokens: number; tokensPerSec: number; totalMs: number; rewriteMs?: number; rewritten?: string | null; promptTokens?: number}): string {
  return (
    (r.rewritten ? `Search query: "${r.rewritten}"\n` : '') +
    `${r.mode} search ${r.retrievalMs} ms · ${r.promptTokens ? `prompt ${r.promptTokens} tokens · ` : ''}first token ${r.ttftMs} ms · ${r.tokens} tokens at ${r.tokensPerSec.toFixed(1)}/s · total ${r.totalMs} ms` +
    (r.rewriteMs ? ` (rewrite ${r.rewriteMs} ms)` : '')
  );
}

/** A readable excerpt of `text` around the first query word it contains (markdown heading marks removed). */
export function snippet(text: string, query: string, max = 220): string {
  const clean = text.replace(/^#{1,6}\s*/gm, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) {
    return clean;
  }
  const lower = clean.toLowerCase();
  const words = query.toLowerCase().split(/\W+/).filter(w => w.length > 2);
  const hit = words.map(w => lower.indexOf(w)).filter(i => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, Math.min(hit - Math.floor(max / 3), clean.length - max));
  return (start > 0 ? '… ' : '') + clean.slice(start, start + max).trim() + (start + max < clean.length ? ' …' : '');
}

/** Removes a leading "## Heading" line (or bare heading text) from a passage when the heading is shown separately. */
export function stripHeading(text: string, heading: string | null): string {
  const t = text.replace(/^\s*#{1,6}\s*/, '');
  if (heading && t.toLowerCase().startsWith(heading.toLowerCase())) {
    return t.slice(heading.length).trim();
  }
  return text.trim();
}
