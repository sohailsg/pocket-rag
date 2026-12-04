// Pure: what to do with each hands-free turn.
export type TurnOutcome = 'ask' | 'retry' | 'end';

const STOP_WORDS = /^(?:stop|goodbye|good bye|bye|end (?:the )?(?:chat|conversation)|that'?s all|exit)[.!\s]*$/i;

/** Decide from what was heard. Two quiet turns in a row end the conversation so the mic never stays open forever. */
export function nextStep(text: string, quietTurnsInARow: number): TurnOutcome {
  if (STOP_WORDS.test(text.trim())) {
    return 'end';
  }
  if (!text.trim()) {
    return quietTurnsInARow >= 2 ? 'end' : 'retry';
  }
  return 'ask';
}
