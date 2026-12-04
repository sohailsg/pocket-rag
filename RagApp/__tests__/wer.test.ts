import {wordErrors} from '../src/voice/wer';

it('counts substitutions, deletions and insertions, ignoring case and punctuation', () => {
  expect(wordErrors('How many days?', 'how many days')).toEqual({errors: 0, refWords: 3});
  expect(wordErrors('return an unused item', 'return a used item')).toEqual({errors: 2, refWords: 4});
  expect(wordErrors('a b c', 'a c')).toEqual({errors: 1, refWords: 3});
  expect(wordErrors('a b', 'a x b')).toEqual({errors: 1, refWords: 2});
});
