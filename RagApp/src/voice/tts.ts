import {NativeModules} from 'react-native';
import {getDb} from '../db';
import {completeSentences, toSentences, type SpeakCursor} from './speakable';

export type Voice = 'natural' | 'phone';
type TtsNative = {speak(t: string, rate: number): Promise<boolean>; stop(): Promise<boolean>; warmUp?(): Promise<boolean>};

let voice: Voice | null = null;
export function getVoice(): Voice {
  if (voice === null) {
    const r = getDb().executeSync('SELECT value FROM settings WHERE key = ?', ['voice']).rows as any[];
    voice = r.length && r[0].value === 'phone' ? 'phone' : 'natural';
  }
  return voice;
}
export function setVoice(v: Voice): void {
  voice = v;
  getDb().executeSync('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['voice', v]);
  stopSpeaking();
}
const engineName = () => (getVoice() === 'natural' && NativeModules.PiperTts ? 'PiperTts' : 'Speech');
const native = (name = engineName()) => NativeModules[name] as TtsNative | undefined;

let gen = 0; // bumping this cancels everything queued before
let active = 0; // sentences queued but not yet finished
let piperFailed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
export const onSpeaking = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const isSpeaking = () => active > 0;

/** Resolves when nothing is being spoken (immediately if already quiet). */
export function whenSilent(): Promise<void> {
  return new Promise(res => {
    if (active === 0) {
      res();
      return;
    }
    const off = onSpeaking(() => {
      if (active === 0) {
        off();
        res();
      }
    });
  });
}

const RATE = 1.0;

async function speakWithFallback(sentence: string, mine: number): Promise<boolean> {
  const useNatural = getVoice() === 'natural' && !piperFailed && !!NativeModules.PiperTts;
  if (useNatural) {
    const ok = await native('PiperTts')!.speak(sentence, RATE).catch(() => false);
    if (ok || mine !== gen) {
      return ok;
    }
    piperFailed = true; // Piper failed on this device; fall back to Android Speech for the rest of the session
  }
  const speech = native('Speech');
  if (!speech) {
    return false;
  }
  return speech.speak(sentence, RATE).catch(() => false);
}

export function warmUpTts(): void {
  if (getVoice() === 'natural' && !piperFailed) {
    native('PiperTts')?.warmUp?.().catch(() => false);
  }
}

export function queueSentences(sentences: string[]): void {
  if (!NativeModules.PiperTts && !NativeModules.Speech) {
    return;
  }
  const mine = gen;
  for (const s of sentences) {
    active++;
    emit();
    speakWithFallback(s, mine).finally(() => {
      if (mine === gen) {
        active = Math.max(0, active - 1);
        emit();
      }
    });
  }
}

/** Read a finished answer aloud, replacing anything already being spoken. */
export function speakAnswer(text: string): void {
  stopSpeaking();
  queueSentences(toSentences(text));
}

/** Speak an answer while it streams: call with each growing partial text and the last cursor; returns the new cursor. */
export function speakStreaming(partial: string, spoken: SpeakCursor): SpeakCursor {
  const {sentences, cursor} = completeSentences(partial, spoken);
  queueSentences(sentences);
  return cursor;
}

/** Flush any remaining unfinished sentence once generation ends. */
export function speakRemaining(finalText: string, spoken: SpeakCursor): SpeakCursor {
  const {sentences, cursor} = completeSentences(finalText, spoken, true);
  queueSentences(sentences);
  return cursor;
}

export function stopSpeaking(): void {
  gen++;
  active = 0;
  emit();
  native('PiperTts')?.stop().catch(() => {});
  native('Speech')?.stop().catch(() => {});
}

const KEY = 'autoSpeak';
export const getAutoSpeak = (): boolean => {
  const r = getDb().executeSync('SELECT value FROM settings WHERE key = ?', [KEY]).rows as any[];
  return r.length ? r[0].value === '1' : true;
};
export const setAutoSpeak = (on: boolean): void => {
  getDb().executeSync('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [KEY, on ? '1' : '0']);
};
