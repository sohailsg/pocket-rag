// The voice agent's "brain" in pure TypeScript: persona, when to look in the documents, memory, fillers. Unit-tested.
import type {Msg, Source} from './prompt';

export const AGENT_NAME = 'Pocket';

/** Short on purpose: every token here is read again on every turn, and reading the prompt is most of the wait. */
export function agentPrompt(docNames: string[] = []): string {
  const docs = docNames.length ? ` The user's documents: ${docNames.slice(0, 5).join(', ')}.` : ' The user has not added any documents yet.';
  return (
    `You are ${AGENT_NAME}, a friendly offline voice assistant on this phone, in a live spoken conversation. ` +
    "You answer questions about the user's documents by looking things up in them, and you can chat. You cannot browse the web, make calls or use other apps. " +
    'Reply like a person talking: one or two short sentences, under 35 words. ' +
    "Use the notes from the user's documents for facts about them and never invent such facts; if the notes do not cover it, say so. " +
    'You can also chat casually. No lists, markdown, emojis or citation numbers.' +
    docs
  );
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
export function buildAgentMessages(o: {utterance: string; history: AgentTurn[]; notes?: Source[] | null; docNames?: string[]}): {messages: Msg[]; sent: string} {
  const messages: Msg[] = [{role: 'system', content: agentPrompt(o.docNames)}];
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
