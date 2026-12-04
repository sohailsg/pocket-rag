import {safeStop} from '../src/rag/stop';

describe('safeStop', () => {
  it('copes with a native call that returns undefined (the real crash)', () => {
    const stopCompletion = jest.fn(() => undefined);
    expect(() => safeStop({stopCompletion})).not.toThrow();
    expect(stopCompletion).toHaveBeenCalledTimes(1);
  });
  it('copes with a rejected promise', async () => {
    const stopCompletion = jest.fn(() => Promise.reject(new Error('x')));
    expect(() => safeStop({stopCompletion})).not.toThrow();
    await new Promise<void>(r => setTimeout(() => r(), 0)); // no unhandled rejection
  });
  it('copes with a synchronous throw', () => {
    expect(() => safeStop({stopCompletion: () => { throw new Error('x'); }})).not.toThrow();
  });
  it('does nothing without a context', () => {
    expect(() => safeStop(null)).not.toThrow();
  });
});
