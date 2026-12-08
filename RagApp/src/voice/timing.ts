// Pure timing maths for one voice turn (plan Phase 0). Wall-clock ms marks in, stage durations out. Unit-tested.

/** When each step of a voice turn happened (Date.now() ms). Any mark can be missing, e.g. an instant reply has no retrieval. */
export type Marks = {
  speechEnd?: number; // the turn's audio is complete (mic: recorder detected the end-of-turn silence; file bench: clip handed to STT)
  transcript?: number; // speech-to-text finished
  retrieved?: number; // search finished, prompt about to be built
  firstToken?: number; // the model produced its first token
  firstSentence?: number; // the first complete sentence was handed to TTS
  firstAudio?: number; // the TTS engine started playing sound
  done?: number; // playback of the whole answer ended (or the turn was cut off)
};
export const MARK_ORDER: (keyof Marks)[] = ['speechEnd', 'transcript', 'retrieved', 'firstToken', 'firstSentence', 'firstAudio', 'done'];

export type Stages = {
  sttMs: number | null; // speechEnd -> transcript
  retrievalMs: number | null; // transcript -> retrieved (follow-up expansion + embed + search)
  prefillMs: number | null; // retrieved -> firstToken (prompt build + prompt processing)
  firstSentenceMs: number | null; // firstToken -> firstSentence (generating up to the first sentence end)
  ttsStartMs: number | null; // firstSentence -> firstAudio (synthesising the first sentence + audio start)
  ttfaMs: number | null; // speechEnd -> firstAudio: what the person waits for
  ttfaHeardMs: number | null; // ttfa + endpoint silence: wait measured from the last spoken word
  turnMs: number | null; // speechEnd -> done
};

const gap = (a?: number, b?: number) => (a != null && b != null && b >= a ? b - a : null);

/** Stage durations; `endpointMs` is the silence the recorder waits for before it decides the person finished (0 for file input). */
export function computeStages(m: Marks, endpointMs = 0): Stages {
  const ttfa = gap(m.speechEnd, m.firstAudio);
  return {
    sttMs: gap(m.speechEnd, m.transcript),
    retrievalMs: gap(m.transcript, m.retrieved),
    prefillMs: gap(m.retrieved, m.firstToken),
    firstSentenceMs: gap(m.firstToken, m.firstSentence),
    ttsStartMs: gap(m.firstSentence, m.firstAudio),
    ttfaMs: ttfa,
    ttfaHeardMs: ttfa == null ? null : ttfa + endpointMs,
    turnMs: gap(m.speechEnd, m.done),
  };
}

/** Marks relative to speechEnd (or the first mark present), for compact logs. */
export function relativeMarks(m: Marks): Partial<Record<keyof Marks, number>> {
  const base = m.speechEnd ?? MARK_ORDER.map(k => m[k]).find(v => v != null);
  const out: Partial<Record<keyof Marks, number>> = {};
  if (base == null) {
    return out;
  }
  for (const k of MARK_ORDER) {
    const v = m[k];
    if (v != null) {
      out[k] = v - base;
    }
  }
  return out;
}

/** Nearest-rank percentile of the non-null values; null when there are none. */
export function percentile(values: (number | null | undefined)[], p: number): number | null {
  const xs = values.filter((v): v is number => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!xs.length) {
    return null;
  }
  const rank = Math.min(xs.length, Math.max(1, Math.ceil((p / 100) * xs.length)));
  return xs[rank - 1];
}

export type StageSummary = {stage: keyof Stages; n: number; median: number | null; p90: number | null; max: number | null};

export function summarizeStages(rows: Stages[]): StageSummary[] {
  const keys = Object.keys(computeStages({})) as (keyof Stages)[];
  return keys.map(stage => {
    const vals = rows.map(r => r[stage]);
    return {stage, n: vals.filter(v => v != null).length, median: percentile(vals, 50), p90: percentile(vals, 90), max: percentile(vals, 100)};
  });
}
