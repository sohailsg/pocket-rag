// Prompt construction for strict, cited RAG answers. Pure TypeScript, unit-tested.

export type Role = 'system' | 'user' | 'assistant';
export type Msg = {role: Role; content: string};
export type Turn = {question: string; answer: string};
export type Source = {file: string; page: number | null; heading: string | null; text: string};

export const NOT_FOUND = "I couldn't find that in your documents.";

export const SYSTEM_PROMPT =
  'You answer questions using ONLY the numbered context passages provided. ' +
  'Rules: (1) Use only facts stated in the context. (2) Cite the passages you used like [1] or [2]. ' +
  `(3) If the context does not contain the answer, reply exactly: "${NOT_FOUND}" ` +
  '(4) Be brief and do not invent details.';

export type PromptVariant = 'strict' | 'soft' | 'fewshot' | 'voice';
export const PROMPT_VARIANTS: PromptVariant[] = ['strict', 'soft', 'fewshot', 'voice'];

export const VOICE_PROMPT =
  'You are a helpful voice assistant on a phone. Answer in 1 or 2 short, natural spoken sentences using ONLY the numbered context passages below. ' +
  `Never read citation numbers like [1], markdown symbols, or lists. If the passages do not contain the answer, say briefly: "${NOT_FOUND}"`;

// "soft": same grounding, but answering is the default and refusing is only for clearly missing info.
export const SOFT_PROMPT =
  'Answer the question using the numbered context passages below. Quote exact numbers, names and dates from them ' +
  `and mention the passage number like [1]. Only if none of the passages contain the answer, say: "${NOT_FOUND}" Keep the answer short.`;

// Worked examples shown as earlier chat turns (one answerable, one unanswerable).
const FEWSHOT: Msg[] = [
  {
    role: 'user',
    content:
      'Context:\n[1] (demo.txt)\nThe canteen is open from 11:30 to 14:00 on weekdays. Lunch costs 6 euros.\n\nQuestion: How much does lunch cost?',
  },
  {role: 'assistant', content: 'Lunch costs 6 euros. [1]'},
  {
    role: 'user',
    content: 'Context:\n[1] (demo.txt)\nThe canteen is open from 11:30 to 14:00 on weekdays. Lunch costs 6 euros.\n\nQuestion: Is there a vegan menu?',
  },
  {role: 'assistant', content: NOT_FOUND},
];

/** Keep the best-ranked passages that fit a character budget (~4 chars per token). */
export function fitContexts(sources: Source[], maxChars: number): Source[] {
  const out: Source[] = [];
  let used = 0;
  for (const s of sources) {
    const cost = s.text.length + 40;
    if (used + cost > maxChars && out.length > 0) {
      break;
    }
    out.push(s);
    used += cost;
  }
  return out;
}

export function formatContext(sources: Source[]): string {
  return sources
    .map((s, i) => `[${i + 1}] (${s.file}${s.page != null ? ', page ' + s.page : ''}${s.heading ? ', ' + s.heading : ''})\n${s.text.trim()}`)
    .join('\n\n');
}

export const BRIEF_NOTE = '\n\nAnswer in at most two short sentences, in plain spoken language. No lists, no symbols, no citation numbers.';

export type BuildOptions = {
  question: string;
  sources: Source[];
  history?: Turn[];
  maxContextChars?: number; // budget for retrieved text
  historyTurns?: number; // how many previous turns to include
  variant?: PromptVariant; // default 'strict'
  brief?: boolean; // spoken answers: two short plain sentences
};

export function buildMessages(o: BuildOptions): {messages: Msg[]; used: Source[]} {
  const used = fitContexts(o.sources, o.maxContextChars ?? 1800);
  const variant = o.variant ?? 'strict';
  const sys = variant === 'soft' ? SOFT_PROMPT : variant === 'voice' ? VOICE_PROMPT : SYSTEM_PROMPT;
  const msgs: Msg[] = [{role: 'system', content: sys}];
  if (variant === 'fewshot') {
    msgs.push(...FEWSHOT);
  }
  for (const t of (o.history ?? []).slice(-(o.historyTurns ?? 2))) {
    msgs.push({role: 'user', content: t.question}, {role: 'assistant', content: t.answer});
  }
  const ctx = used.length ? formatContext(used) : '(no passages were found)';
  msgs.push({role: 'user', content: `Context:\n${ctx}\n\nQuestion: ${o.question}${o.brief ? BRIEF_NOTE : ''}`});
  return {messages: msgs, used};
}

/** Messages asking the model to rewrite a follow-up into a standalone search query. */
export function buildRewriteMessages(history: Turn[], question: string, turns = 2): Msg[] {
  const convo = history
    .slice(-turns)
    .map(t => `User: ${t.question}\nAssistant: ${t.answer}`)
    .join('\n');
  return [
    {
      role: 'system',
      content:
        'Rewrite the user\'s last question as one short standalone search query, resolving pronouns and ' +
        'references using the conversation. Output only the query, nothing else.',
    },
    {role: 'user', content: `Conversation:\n${convo}\n\nLast question: ${question}\n\nStandalone query:`},
  ];
}

const ELLIPSIS = /\b(it|its|they|them|their|that|this|those|these|he|she|his|her|there|also|too|same|other|another|former|latter|instead|then|afterwards|next|again|later)\b|^(and|but|so|what about|how about|why)\b/i;

/**
 * A follow-up needs rewriting into a standalone query only when it leans on the earlier turn: it is very short
 * or uses a pronoun / "and what about". A self-contained question skips the extra model call (about 3 s).
 */
export function needsRewrite(history: Turn[], question?: string): boolean {
  if (history.length === 0) {
    return false;
  }
  if (question === undefined) {
    return true;
  }
  const q = question.trim();
  return q.split(/\s+/).length <= 5 || ELLIPSIS.test(q);
}

/** Instant follow-up expansion for fast voice search without paying for an extra LLM call or flushing the KV cache. */
export function expandFollowUpQuery(history: Turn[], question: string): string {
  if (!history.length) {
    return question;
  }
  const prev = history[history.length - 1].question.trim();
  return prev ? `${prev} ${question.trim()}` : question;
}

/** Clean the model's rewrite: first line, no quotes/prefix; fall back to the original on junk. */
export function cleanRewrite(raw: string, original: string): string {
  let q = raw.trim().split('\n')[0].replace(/^(standalone query|query)\s*:\s*/i, '').replace(/^["'“]+|["'”]+$/g, '').trim();
  if (q.length < 3 || q.length > 300) {
    q = original;
  }
  return q;
}

/** Which source numbers ([1], [2]...) does the answer cite? Only valid numbers are returned. */
export function parseCitations(answer: string, sourceCount: number): number[] {
  const found = new Set<number>();
  for (const m of answer.matchAll(/\[(\d+)\]/g)) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= sourceCount) {
      found.add(n);
    }
  }
  return [...found].sort((a, b) => a - b);
}

export function isNotFound(answer: string): boolean {
  return answer.toLowerCase().includes("couldn't find that in your documents");
}

/** Small models sometimes reply with just "[1]". Such an answer has no content and should be retried. */
export function isCitationOnly(answer: string): boolean {
  return answer.replace(/\[\d+\]/g, '').replace(/[\s.,;:()\-]/g, '').length === 0;
}

const GREETING_RE = /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|yo|hiya)[.!?\s]*$/i;
const HOW_ARE_YOU_RE = /^(?:(?:hi|hey|hello)[,\s]+)?how (?:are|r) (?:you|u)(?: doing)?[?!.\s]*$/i;
const THANKS_RE = /^(?:thanks?(?: you)?(?: very much| a lot)?|got it|ok(?:ay)?|sounds good|great|cool)[.!?\s]*$/i;
const HELP_RE = /^(?:who are you|what can you do|help me|how does this work)[?!.\s]*$/i;

/** Instant 0 ms spoken reply for pure conversational turns so voice chat stays snappy on a phone. */
export function quickConversationalReply(question: string, hasDocs: boolean): string | null {
  const q = question.trim();
  if (!q) {
    return null;
  }
  if (GREETING_RE.test(q)) {
    return hasDocs
      ? 'Hi! Ask me anything about your documents.'
      : 'Hi! Import a document in the Library tab, then ask me anything about it.';
  }
  if (HOW_ARE_YOU_RE.test(q)) {
    return hasDocs
      ? "I'm doing well and ready to help. What would you like to ask about your documents?"
      : "I'm ready! Add a document in the Library tab first, then ask me anything about it.";
  }
  if (THANKS_RE.test(q)) {
    return "You're welcome! What else would you like to know?";
  }
  if (HELP_RE.test(q)) {
    return hasDocs
      ? 'I can answer questions about your imported documents or summarize them. Just ask.'
      : 'Import PDFs, notes, or documents in the Library tab, and we can talk through them.';
  }
  return null;
}

export const RETRY_NUDGE = 'Please answer in a full sentence that states the answer, then cite the passage like [1].';
