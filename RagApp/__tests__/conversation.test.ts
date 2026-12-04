import {nextStep} from '../src/voice/conversation';

describe('nextStep', () => {
  it('asks when something was said', () => {
    expect(nextStep('What is the refund window?', 0)).toBe('ask');
  });
  it('ends on a stop phrase', () => {
    expect(nextStep('Goodbye.', 0)).toBe('end');
    expect(nextStep("That's all", 0)).toBe('end');
  });
  it('does not end on a question that merely contains a stop word', () => {
    expect(nextStep('How do I stop the subscription?', 0)).toBe('ask');
  });
  it('retries once on silence, then ends after the second quiet turn', () => {
    expect(nextStep('', 0)).toBe('retry');
    expect(nextStep('', 1)).toBe('retry');
    expect(nextStep('', 2)).toBe('end');
  });
});
