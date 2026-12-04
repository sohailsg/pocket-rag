// Pure: clean whisper output. Whisper invents text on silence ("Thank you.", "[BLANK_AUDIO]"); drop that.
const NOISE = /\[(?:blank_audio|music|silence|noise|applause|laughter)\]|\((?:music|silence|noise|applause|laughter)\)/gi;
const PHANTOM = /^(?:thanks? you(?: so much| for watching)?|you|bye|okay|so)[.!\s]*$/i;

export function cleanTranscript(raw: string, peak: number): string {
  if (peak < 0.02) {
    return ''; // nothing but silence was recorded
  }
  const t = raw.replace(NOISE, ' ').replace(/\s+/g, ' ').trim();
  return PHANTOM.test(t) && peak < 0.08 ? '' : t;
}
