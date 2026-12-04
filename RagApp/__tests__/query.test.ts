import {toFtsQuery} from '../src/rag/query';

describe('toFtsQuery', () => {
  test('drops stopwords', () => {
    expect(toFtsQuery('can I get my money back')).toBe('"money"');
  });
  test('keeps content words, quoted and OR-ed', () => {
    expect(toFtsQuery('refund receipt')).toBe('"refund" OR "receipt"');
  });
  test('all-stopword query gives empty string (no keyword search)', () => {
    expect(toFtsQuery('what is it')).toBe('');
  });
  test('removes duplicates', () => {
    expect(toFtsQuery('refund refund Refund')).toBe('"refund"');
  });
  test('strips punctuation and FTS operators safely', () => {
    expect(toFtsQuery('refund" OR (receipt)*')).toBe('"refund" OR "receipt"');
  });
  test('keeps numbers and non-latin letters', () => {
    expect(toFtsQuery('24 días 退款')).toBe('"24" OR "días" OR "退款"');
  });
  test('empty input', () => {
    expect(toFtsQuery('   ')).toBe('');
  });
});
