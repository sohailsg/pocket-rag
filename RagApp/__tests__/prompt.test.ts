import {buildMessages, needsRewrite, buildRewriteMessages, cleanRewrite, fitContexts, isNotFound, NOT_FOUND, parseCitations, type Source} from '../src/rag/prompt';

const src = (n: number, len = 100): Source => ({file: `f${n}.txt`, page: n, heading: n === 1 ? 'Intro' : null, text: 'x'.repeat(len)});

describe('prompt', () => {
  test('numbers every passage and cites file and page', () => {
    const {messages} = buildMessages({question: 'q?', sources: [src(1), src(2)]});
    const user = messages[messages.length - 1].content;
    expect(user).toContain('[1] (f1.txt, page 1, Intro)');
    expect(user).toContain('[2] (f2.txt, page 2)');
    expect(user).toContain('Question: q?');
    expect(messages[0].role).toBe('system');
  });
  test('system prompt demands strict, cited answers', () => {
    const {messages} = buildMessages({question: 'q', sources: [src(1)]});
    expect(messages[0].content).toContain('ONLY');
    expect(messages[0].content).toContain(NOT_FOUND);
  });
  test('context budget drops the lowest-ranked passages but always keeps one', () => {
    expect(fitContexts([src(1, 500), src(2, 500), src(3, 500)], 1200)).toHaveLength(2);
    expect(fitContexts([src(1, 5000)], 100)).toHaveLength(1);
  });
  test('empty retrieval still builds a prompt that tells the model nothing was found', () => {
    const {messages, used} = buildMessages({question: 'q', sources: []});
    expect(used).toHaveLength(0);
    expect(messages[messages.length - 1].content).toContain('no passages were found');
  });
  test('only the last N history turns are included', () => {
    const history = [1, 2, 3].map(i => ({question: `q${i}`, answer: `a${i}`}));
    const {messages} = buildMessages({question: 'now', sources: [src(1)], history, historyTurns: 2});
    const text = messages.map(m => m.content).join('\n');
    expect(text).not.toContain('q1');
    expect(text).toContain('q2');
    expect(text).toContain('a3');
    expect(messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user', 'assistant', 'user']);
  });
  test('rewrite messages contain the conversation and the follow-up', () => {
    const m = buildRewriteMessages([{question: 'How long to return?', answer: '30 days [1]'}], 'and the refund?');
    expect(m[1].content).toContain('How long to return?');
    expect(m[1].content).toContain('and the refund?');
  });
  test('cleanRewrite strips prefixes and quotes, falls back on junk', () => {
    expect(cleanRewrite('Standalone query: "refund time"\nblah', 'orig')).toBe('refund time');
    expect(cleanRewrite('', 'orig')).toBe('orig');
    expect(cleanRewrite('x'.repeat(400), 'orig')).toBe('orig');
  });
  test('parseCitations ignores out-of-range numbers and duplicates', () => {
    expect(parseCitations('See [2] and [1], also [2] and [9] and [0]', 3)).toEqual([1, 2]);
    expect(parseCitations('no cites', 3)).toEqual([]);
  });
  test('isNotFound detects the refusal sentence', () => {
    expect(isNotFound(NOT_FOUND)).toBe(true);
    expect(isNotFound('Thirty days [1]')).toBe(false);
  });
});

describe('prompt variants', () => {
  const src = [{file: 'a.txt', page: null, heading: null, text: 'The fee is 5 euros.'}];
  it('strict is the default and has no examples', () => {
    const {messages} = require('../src/rag/prompt').buildMessages({question: 'fee?', sources: src});
    expect(messages).toHaveLength(2);
  });
  it('soft swaps the system prompt', () => {
    const {messages} = require('../src/rag/prompt').buildMessages({question: 'fee?', sources: src, variant: 'soft'});
    expect(messages[0].content).toContain('Only if none');
    expect(messages).toHaveLength(2);
  });
  it('fewshot adds an answerable and a refusal example before the real turn', () => {
    const {messages} = require('../src/rag/prompt').buildMessages({question: 'fee?', sources: src, variant: 'fewshot'});
    expect(messages).toHaveLength(6);
    expect(messages[4].content).toBe("I couldn't find that in your documents.");
    expect(messages[5].content).toContain('Question: fee?');
  });
});

describe('citation-only answers', () => {
  const {isCitationOnly} = require('../src/rag/prompt');
  it('flags replies with no content', () => {
    for (const a of ['[1]', ' [1] ', '[1][2]', '[1].', '', '(1)'.replace('(1)', '[3]')]) {
      expect(isCitationOnly(a)).toBe(true);
    }
  });
  it('keeps real answers', () => {
    expect(isCitationOnly('Goggles are in the blue cabinet. [1]')).toBe(false);
    expect(isCitationOnly('24')).toBe(false);
  });
});

describe('needsRewrite with the question', () => {
  const h = [{question: 'What is the Business plan price?', answer: '$120'}];
  it('skips rewriting for self-contained questions', () => {
    expect(needsRewrite([], 'anything')).toBe(false);
    expect(needsRewrite(h, 'How many seats does the Enterprise plan have')).toBe(false);
  });
  it('rewrites short or pronoun questions', () => {
    expect(needsRewrite(h, 'And the storage?')).toBe(true);
    expect(needsRewrite(h, 'How many seats does it include for teams today')).toBe(true);
    expect(needsRewrite(h)).toBe(true);
  });
});

describe('brief spoken answers', () => {
  it('adds a two-sentence instruction only when asked', () => {
    const base = {question: 'What is the fee?', sources: [{file: 'a.md', page: null, heading: null, text: 'The fee is 5 dollars.'}]};
    const last = (b?: boolean) => buildMessages({...base, brief: b}).messages.at(-1)!.content;
    expect(last(true)).toContain('at most two short sentences');
    expect(last()).not.toContain('two short sentences');
  });
});

describe('expandFollowUpQuery', () => {
  const {expandFollowUpQuery} = require('../src/rag/prompt');
  it('combines previous question with follow-up without an LLM call', () => {
    expect(expandFollowUpQuery([], 'What is it?')).toBe('What is it?');
    expect(expandFollowUpQuery([{question: 'What is the Business plan price?', answer: '$120'}], 'And the storage?')).toBe(
      'What is the Business plan price? And the storage?',
    );
  });
});

describe('voice prompt and quick conversational replies', () => {
  const {quickConversationalReply} = require('../src/rag/prompt');
  it('builds a natural spoken prompt for voice variant', () => {
    const {messages} = buildMessages({
      question: 'What is the fee?',
      sources: [{file: 'a.md', page: null, heading: null, text: 'The fee is 5 dollars.'}],
      variant: 'voice',
      brief: true,
    });
    expect(messages[0].content).toContain('voice assistant on a phone');
    expect(messages[0].content).toContain('Never read citation numbers');
  });
  it('replies instantly to pure greetings and thanks without blocking real questions', () => {
    expect(quickConversationalReply('Hello!', true)).toContain('Hi!');
    expect(quickConversationalReply('Thank you', true)).toContain('welcome');
    expect(quickConversationalReply('Hi, what is the return policy?', true)).toBeNull();
    expect(quickConversationalReply('What is the fee?', false)).toBeNull();
  });
});
