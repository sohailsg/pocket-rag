import {cleanTranscript} from '../src/voice/transcript';

describe('cleanTranscript', () => {
  it('drops silence markers and tidy spaces', () => {
    expect(cleanTranscript(' [BLANK_AUDIO] What is  the refund   window? ', 0.3)).toBe('What is the refund window?');
  });
  it('returns empty for silence', () => {
    expect(cleanTranscript('Thank you.', 0.005)).toBe('');
  });
  it('drops a phantom phrase on very quiet audio but keeps it when clearly spoken', () => {
    expect(cleanTranscript('Thank you.', 0.05)).toBe('');
    expect(cleanTranscript('Thank you.', 0.4)).toBe('Thank you.');
  });
});
