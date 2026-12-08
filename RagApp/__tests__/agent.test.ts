import {AGENT_PROMPT, agentPrompt, buildAgentMessages, cleanReply, compactHistory, filler, isAboutDocument, isGoodbye, isSmallTalk, mergeChunks, needsDocs, pinBudgetChars} from '../src/rag/agent';

const note = (text: string) => ({file: 'a.md', page: null, heading: null, text});

describe('voice agent', () => {
  it('answers chit-chat without searching the documents', () => {
    for (const t of ['Hi', 'hello there!', 'Hey Pocket, how are you?', 'thanks a lot', 'What can you do?', "what's your name", 'okay cool']) {
      expect(isSmallTalk(t)).toBe(true);
    }
    for (const t of ['What can you help me with?', 'What did I ask you first?', 'what did you just say', 'what was my first question']) {
      expect(isSmallTalk(t)).toBe(true);
    }
    for (const t of ['What is the refund policy?', 'How many vacation days do I get?', 'hello, what does section 3 say about late fees and penalties for payments']) {
      expect(isSmallTalk(t)).toBe(false);
    }
    expect(needsDocs('What is the refund policy?', true)).toBe(true);
    expect(needsDocs('What is the refund policy?', false)).toBe(false);
    expect(needsDocs('thanks', true)).toBe(false);
  });

  it('sends the conversation append-only: earlier turns exactly as sent, notes only on this utterance', () => {
    const history = [
      {said: 'Hi', sent: 'Hi', answer: 'Hi! How can I help?'},
      {said: 'What is the fee?', sent: 'Notes from my documents:\n- The fee is 20 euros.\n\nWhat is the fee?', answer: 'It is 20 euros.'},
    ];
    const {messages: m, sent} = buildAgentMessages({utterance: 'And for kids?', history, notes: [note('Children pay 10 euros.')]});
    expect(m[0]).toEqual({role: 'system', content: AGENT_PROMPT});
    expect(m.map(x => x.role)).toEqual(['system', 'user', 'assistant', 'user', 'assistant', 'user']);
    expect(m[3].content).toBe(history[1].sent); // unchanged, so the model reuses what it already read
    expect(sent).toContain('Children pay 10 euros.');
    expect(sent.endsWith('And for kids?')).toBe(true);
    expect(m[5].content).toBe(sent);
    expect(buildAgentMessages({utterance: 'Hi', history: []}).messages).toEqual([
      {role: 'system', content: AGENT_PROMPT},
      {role: 'user', content: 'Hi'},
    ]);
    expect(buildAgentMessages({utterance: 'Is there parking?', history: [], notes: []}).sent).toContain('Nothing in my documents matched');
  });

  it('compacts only near the limit: notes dropped, every exchange kept', () => {
    const t = (i: number, notes = 'n'.repeat(1000)) => ({said: `q${i}`, sent: `${notes}\n\nq${i}`, answer: `a${i}`});
    const small = [t(1, ''), t(2, '')];
    expect(compactHistory(small)).toBe(small); // same object: nothing changed, prefix stays reusable
    const big = [t(1), t(2), t(3), t(4), t(5)];
    expect(compactHistory(big)).toEqual([1, 2, 3, 4, 5].map(i => ({said: `q${i}`, sent: `q${i}`, answer: `a${i}`})));
    const huge = Array.from({length: 40}, (_, i) => ({said: 'x'.repeat(100), sent: 'y'.repeat(300), answer: 'z'.repeat(100)}));
    const c = compactHistory(huge);
    expect(c.length).toBeLessThan(40);
    expect(c.reduce((n, t) => n + t.sent.length + t.answer.length, 0)).toBeLessThanOrEqual(2100);
  });

  it('tells the model which documents exist, briefly', () => {
    expect(agentPrompt(['hr handbook'])).toContain('hr handbook');
    expect(agentPrompt([])).toContain('not added any documents');
    expect(buildAgentMessages({utterance: 'Hi', history: [], docNames: ['menu']}).messages[0].content).toContain('menu');
    expect(AGENT_PROMPT.length).toBeLessThan(650);
  });

  it('reads a document that fits whole, inside the persona, and is told it has read it', () => {
    const p = agentPrompt(['menu'], 'Pizza costs 9 euros.');
    expect(p).toContain('Pizza costs 9 euros.');
    expect(p).toContain('Never say you cannot read or open files');
    const {messages} = buildAgentMessages({utterance: 'How much is pizza?', history: [], docNames: ['menu'], docText: 'Pizza costs 9 euros.'});
    expect(messages[0].content).toContain('Pizza costs 9 euros.');
    expect(messages[1].content).toBe('How much is pizza?'); // no notes needed: the persona holds the document
    expect(agentPrompt(['menu'])).toMatch(/never say you cannot read or open files/i);
    expect(pinBudgetChars(2048)).toBeGreaterThan(3000);
    expect(pinBudgetChars(4096)).toBeGreaterThan(9000);
  });

  it('joins chunks back into the document without the repeated overlap', () => {
    const a = 'The office opens at nine. Lunch is served from noon until two in the canteen.';
    const b = 'Lunch is served from noon until two in the canteen. Parking is free for staff.';
    expect(mergeChunks([a, b])).toBe('The office opens at nine. Lunch is served from noon until two in the canteen. Parking is free for staff.');
    expect(mergeChunks(['First part.', 'Second part.'])).toBe('First part.\nSecond part.');
  });

  it('spots questions about the document as a whole', () => {
    for (const t of ['What is this file about?', "What's in my document?", 'Can you summarize it?', 'Can you read the file I uploaded?', 'give me the main points']) {
      expect(isAboutDocument(t)).toBe(true);
    }
    expect(isAboutDocument('How many sick days do I get?')).toBe(false);
  });

  it('cleans markdown and citations out of replies', () => {
    expect(cleanReply('**Sure!** The fee is 20 euros [1].')).toBe('Sure! The fee is 20 euros.');
  });

  it('rotates short fillers and recognizes goodbye', () => {
    expect(filler(0)).not.toBe(filler(1));
    expect(isGoodbye('Goodbye!')).toBe(true);
    expect(isGoodbye("that's all, thanks")).toBe(true);
    expect(isGoodbye('Stop the refund process, how?')).toBe(false);
  });
});
