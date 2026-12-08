import {NativeModules, PermissionsAndroid} from 'react-native';
import {listModelFiles} from '../models/files';
import {isSpeechModel} from '../models/names';
import {getVoiceModel} from '../models/manager';
import {cleanTranscript} from './transcript';

type WhisperTranscribeOpts = {language?: string; maxThreads?: number; beamSize?: number; bestOf?: number; temperature?: number};
type WhisperContext = {
  transcribe(path: string, options?: WhisperTranscribeOpts): {stop(): Promise<void>; promise: Promise<{result: string}>};
  release(): Promise<void>;
};
// Loaded lazily and without static types: whisper.rn ships TypeScript sources that this project does not type-check.
const initWhisper = (o: {filePath: string}): Promise<WhisperContext> => require('whisper.rn/index').initWhisper(o);
const FAST_TRANSCRIBE: WhisperTranscribeOpts = {language: 'en', maxThreads: 4, beamSize: 1, bestOf: 1, temperature: 0};

type Clip = {path: string; seconds: number; peak: number; reason?: string};
const rec = () =>
  NativeModules.AudioRec as {
    start(): Promise<boolean>;
    stop(): Promise<Clip>;
    listen(waitMs: number, silenceMs: number): Promise<Clip>;
    cancel(): Promise<boolean>;
    setKeepAwake?(on: boolean): void;
  };

export const setKeepAwake = (on: boolean): void => {
  try {
    NativeModules.AudioRec?.setKeepAwake?.(on);
  } catch {
    // ignore in tests or if unavailable
  }
};

let ctx: WhisperContext | null = null;
let ctxName = '';

const pickVoiceModel = (files: {name: string; path: string}[]) => {
  const all = files.filter(f => isSpeechModel(f.name));
  return all.find(f => f.name === getVoiceModel()) ?? all[0];
};

/** The imported whisper model, or null when none has been added yet. */
export async function speechModelName(): Promise<string | null> {
  return pickVoiceModel(await listModelFiles())?.name ?? null;
}

async function load(): Promise<WhisperContext> {
  const m = pickVoiceModel(await listModelFiles());
  if (!m) {
    throw new Error('No voice input model yet. On the Models tab, add ggml-base.en-q5_1.bin.');
  }
  if (!ctx || ctxName !== m.name) {
    await ctx?.release();
    ctx = await initWhisper({filePath: m.path});
    ctxName = m.name;
  }
  return ctx;
}

export async function startListening(): Promise<void> {
  const ok = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  if (ok !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Microphone permission was not granted. Allow it in Android settings to speak your questions.');
  }
  await load(); // fail early (and warm up) before the user starts talking
  await rec().start();
}

export type Heard = {text: string; seconds: number; peak: number; ms: number};

export async function stopAndTranscribe(): Promise<Heard> {
  const clip = await rec().stop();
  const t0 = Date.now();
  if (clip.seconds < 0.4 || clip.peak < 0.02) {
    return {text: '', seconds: clip.seconds, peak: clip.peak, ms: 0};
  }
  const c = await load();
  const {promise} = c.transcribe(clip.path, FAST_TRANSCRIBE);
  const {result} = await promise;
  return {text: cleanTranscript(result, clip.peak), seconds: clip.seconds, peak: clip.peak, ms: Date.now() - t0};
}

/** Transcribe an existing 16 kHz WAV file (used to test accuracy without a microphone). */
export async function transcribeFile(path: string): Promise<string> {
  const c = await load();
  const {promise} = c.transcribe(path, FAST_TRANSCRIBE);
  return (await promise).result.trim();
}

export async function ensureMic(): Promise<void> {
  const ok = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  if (ok !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Microphone permission was not granted. Allow it in Android settings to speak your questions.');
  }
  await load();
}

/** Best-effort background warmup for Whisper when a voice model is installed. */
export function warmUpStt(): void {
  load().catch(() => {});
}

/** ms = transcription time; clipAt = when the recorder handed over the clip (the person stopped ~silenceMs before that). */
export type Listened = {text: string; reason: 'speech' | 'none' | 'max' | 'cancelled' | 'stopped'; ms: number; clipAt: number; silenceMs: number};

/** Hands-free: wait for the person to speak, stop after they pause, and transcribe. */
export async function listenOnce(waitMs = 9000, silenceMs = 650): Promise<Listened> {
  const clip = await rec().listen(waitMs, silenceMs);
  const clipAt = Date.now();
  const reason = (clip.reason ?? 'speech') as Listened['reason'];
  if (reason === 'cancelled' || reason === 'none' || clip.seconds < 0.35 || clip.peak < 0.02) {
    return {text: '', reason: reason === 'speech' ? 'none' : reason, ms: 0, clipAt, silenceMs};
  }
  const t0 = Date.now();
  const {promise} = (await load()).transcribe(clip.path, FAST_TRANSCRIBE);
  const {result} = await promise;
  return {text: cleanTranscript(result, clip.peak), reason, ms: Date.now() - t0, clipAt, silenceMs};
}

export const cancelListening = (): Promise<boolean> => rec().cancel();
