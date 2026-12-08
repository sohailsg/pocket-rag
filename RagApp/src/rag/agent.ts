// The voice agent's "brain" in pure TypeScript: persona, when to look in the documents, memory, fillers. Unit-tested.
import type {Msg, Source} from './prompt';

export const AGENT_NAME = 'Pocket';

/** The persona. With `docText` the whole document is part of it: read once, reused on every turn. */
export function agentPrompt(docNames: string[] = [], docText?: string | null): string {
  const base =
    `You are ${AGENT_NAME}, a friendly offline voice assistant on this phone, in a live spoken conversation. ` +
    'Reply like a person talking: one or two short sentences, under 35 words. ' +
    'You can also chat casually. You cannot browse the web, make calls or use other apps. No lists, markdown, emojis or citation numbers.';
  if (docText) {
    return (
      base +
      ` You have read the user's document${docNames.length > 1 ? 's' : ''} (${docNames.join(', ')}); the full text is below. ` +
      'Answer questions about it from this text, and say so if the text does not cover something. Never say you cannot read or open files.' +
      `\n\nDocument:\n${docText}`
    );
  }
  if (docNames.length) {
    return (
      base +
      ` You have read the user's documents (${docNames.slice(0, 5).join(', ')}). With each question you get the relevant parts as notes; ` +
      'answer from them, never invent facts they do not contain, and never say you cannot read or open files.'
    );
  }
  return base + ' The user has not added any documents yet; they can add one on the Library tab.';
}
export const AGENT_PROMPT = agentPrompt();

const SMALL_TALK = [
  /^(?:hi|hello|hey|hiya|yo|good (?:morning|afternoon|evening|night))\b[\s\w,!.?']{0,30}$/i,
  /\bhow (?:are|r) (?:you|u)\b|\bhow'?s it going\b|\bwhat'?s up\b/i,
  /^(?:thanks?|thank you|cheers|great|cool|nice|awesome|perfect|ok(?:ay)?|got it|i see|sounds good)\b[\s\w,!.']{0,25}$/i,
  /\b(?:who are you|what(?:'s| is) your name|what can you (?:do|help(?: me)? with)|how can you help|are you (?:a robot|an ai|real))\b/i,
  // About the conversation itself: answered from memory, not the documents.
  /\bwhat (?:did|have) (?:i|you) (?:just )?(?:ask|asked|say|said|tell|told)\b|\b(?:you (?:just )?said|say that again|repeat that|what was my (?:first|last) question)\b/i,
  /\b(?:tell me a joke|you'?re (?:funny|smart|great))\b/i,
];

/** Social chit-chat that needs no document search: it is answered from the conversation alone (faster). */
export function isSmallTalk(utterance: string): boolean {
  const t = utterance.trim();
  return t.length > 0 && SMALL_TALK.some(re => re.test(t));
}

/** Look in the documents unless it is chit-chat or there is nothing to look in. */
export const needsDocs = (utterance: string, hasDocs: boolean) => hasDocs && !isSmallTalk(utterance);

const FILLERS = ['Let me check.', 'Sure, one moment.', 'Okay, let me look.', 'Good question, let me see.', 'Hmm, let me find that.'];
/** A short spoken acknowledgement while the documents are searched and the answer is prepared. */
export const filler = (turn: number) => FILLERS[turn % FILLERS.length];

/** One exchange: what was heard, what the model was actually sent (with any document notes), and the reply. */
export type AgentTurn = {said: string; sent: string; answer: string};

const turnChars = (t: AgentTurn) => t.sent.length + t.answer.length;

/**
 * The conversation is sent append-only (earlier turns exactly as before), so the model reuses what it already read and
 * only reads the new words each turn. When it nears the context limit, drop the document notes from earlier turns
 * (one full re-read, then append-only again). ~3.5 characters per token; 4200 chars is ~1200 tokens of a 2048 window.
 */
export function compactHistory(history: AgentTurn[], maxChars = 4200): AgentTurn[] {
  const size = (h: AgentTurn[]) => h.reduce((n, t) => n + turnChars(t), 0);
  if (size(history) <= maxChars) {
    return history;
  }
  // Drop the document notes (the bulk) but keep every exchange, so "what did I ask first?" still works;
  // only if that is still too long, drop the oldest exchanges.
  let out = history.map(t => ({...t, sent: t.said}));
  while (out.length > 1 && size(out) > maxChars / 2) {
    out = out.slice(1);
  }
  return out;
}

/** Characters of document that fit in the persona with room left for the conversation (~3 chars per token). */
export const pinBudgetChars = (nCtx: number) => Math.max(0, (nCtx - 1000) * 3);

/** Joins a document's chunks back into its text, removing the overlap the chunker repeats between neighbours. */
export function mergeChunks(chunks: string[]): string {
  let out = '';
  for (const c of chunks) {
    if (!out) {
      out = c;
      continue;
    }
    let k = Math.min(out.length, c.length, 600);
    while (k > 20 && !out.endsWith(c.slice(0, k))) {
      k--;
    }
    out += k > 20 ? c.slice(k) : `\n${c}`;
  }
  return out.trim();
}

const ABOUT_DOC = /\b(?:summar|overview|main points?|key points?|what(?:'s| is) (?:(?:this|that|the|my) (?:file|document|doc)|it|this|that)(?: all)? about|about (?:the|this|my) (?:file|document|doc|notes)|what(?:'s| is) in (?:it|the|this|my) (?:file|document|doc|notes)|(?:read|open|see) (?:the|my|this) (?:file|document|doc))/i;
/** A question about the document as a whole: answered from its opening, not from a keyword search. */
export const isAboutDocument = (utterance: string) => ABOUT_DOC.test(utterance);

export function formatNotes(notes: Source[], maxChars = 900): string {
  const out: string[] = [];
  let used = 0;
  for (const n of notes) {
    const text = n.text.replace(/\s+/g, ' ').trim();
    if (used + text.length > maxChars && out.length) {
      break;
    }
    out.push(`- ${text.slice(0, maxChars)}`);
    used += text.length;
  }
  return out.join('\n');
}

/** This utterance as the model sees it: with the document notes when they were searched. */
export function userContent(utterance: string, notes?: Source[] | null): string {
  const said = utterance.trim();
  if (!notes) {
    return said;
  }
  return notes.length ? `Notes from my documents:\n${formatNotes(notes)}\n\n${said}` : `(Nothing in my documents matched this.)\n\n${said}`;
}

/** System persona, the conversation so far exactly as sent before, then this utterance. */
export function buildAgentMessages(o: {utterance: string; history: AgentTurn[]; notes?: Source[] | null; docNames?: string[]; docText?: string | null}): {messages: Msg[]; sent: string} {
  const messages: Msg[] = [{role: 'system', content: agentPrompt(o.docNames, o.docText)}];
  for (const t of o.history) {
    messages.push({role: 'user', content: t.sent}, {role: 'assistant', content: t.answer});
  }
  const sent = userContent(o.utterance, o.notes);
  messages.push({role: 'user', content: sent});
  return {messages, sent};
}

/** What the screen shows and the voice says: no markdown, citation marks or a dangling half sentence. */
export function cleanReply(text: string): string {
  return text
    .replace(/\[\d+(?:\s*,\s*\d+)*\]/g, '')
    .replace(/[*_#`]+/g, '')
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const GOODBYE = /^(?:stop|goodbye|good bye|bye(?: bye)?|see you|that'?s all|i'?m done|exit|end (?:the )?(?:chat|conversation))\b[\s\w.,!']{0,15}$/i;
export const isGoodbye = (utterance: string) => GOODBYE.test(utterance.trim());
