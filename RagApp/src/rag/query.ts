// Builds the FTS5 MATCH expression for keyword (BM25) search. Pure TypeScript, unit-tested.
// English stopwords are dropped so common words like "can" or "my" don't create false matches.
// Note: this list is English-only; other languages need their own list (open item).

const STOPWORDS = new Set(
  ('a an and are as at be but by can could did do does for from had has have how i if in into is it its ' +
    'me my no not of on or our she so than that the their them then there these they this to was we were ' +
    'what when where which who why will with would you your back get got am been being he her his him just ' +
    'out up about any some such too very')
    .split(' '),
);

export function queryWords(q: string): string[] {
  return q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Quote each content word and OR them. Returns '' when nothing meaningful is left. */
export function toFtsQuery(q: string): string {
  const words = queryWords(q).filter(w => !STOPWORDS.has(w));
  return [...new Set(words)].map(w => `"${w}"`).join(' OR ');
}
