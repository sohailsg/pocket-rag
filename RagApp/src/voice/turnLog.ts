// Records one voice turn (marks + memory) and logs it as a VOICE_TURN line for evalset/report_voice.py.
import {DeviceEventEmitter, NativeModules} from 'react-native';
import {computeStages, relativeMarks, type Marks} from './timing';

export type MemInfo = {
  rssMb: number; hwmMb: number; pssMb: number; nativeHeapMb: number; totalMb: number; availMb: number;
  thresholdMb: number; lowMemory: boolean; memoryClassMb: number; largeMemoryClassMb: number;
};
export type MemPeak = {peakRssMb: number; minAvailMb: number; lowMemorySeen: boolean; samples: number};
export type ExitReason = {at: number; reason: string; description: string; pssMb: number; rssMb: number};
type SysNative = {
  memInfo(): Promise<MemInfo>;
  startPeak(intervalMs: number): Promise<boolean>;
  stopPeak(): Promise<MemPeak>;
  exitReasons(max: number): Promise<ExitReason[]>;
};
const sys = () => NativeModules.SysInfo as SysNative | undefined;

export const memInfo = async (): Promise<MemInfo | null> => (await sys()?.memInfo().catch(() => null)) ?? null;
export const exitReasons = async (max = 5): Promise<ExitReason[]> => (await sys()?.exitReasons(max).catch(() => [])) ?? [];

export const logLine = (tag: string, obj: unknown) => console.log(`${tag} ${JSON.stringify(obj)}`);

/** Snapshot of memory at a named point (e.g. "models loaded"), logged as VOICE_MEM. */
export async function logMem(stage: string, extra: Record<string, unknown> = {}): Promise<MemInfo | null> {
  const m = await memInfo();
  logLine('VOICE_MEM', {stage, ...extra, ...(m ?? {unavailable: true})});
  return m;
}

/**
 * One turn: call mark() as each step happens; the TTS engine's own "audio started" event fills firstAudio.
 * finish() stops the peak-memory sampler and logs everything. Only one turn should be open at a time.
 */
export class VoiceTurn {
  readonly marks: Marks = {};
  private sub: {remove(): void} | null;
  private finished = false;
  /** Called with this turn's memory figures when it finishes (for callers that aggregate many turns). */
  onMem?: (m: {peakRssMb: number | null; minAvailMb: number | null}) => void;

  constructor(readonly meta: Record<string, unknown>, readonly endpointMs = 0) {
    this.sub = DeviceEventEmitter.addListener('TtsAudioStart', (e: {at: number; engine: string}) => {
      // Only sound that belongs to this turn: after its first sentence was queued.
      if (this.marks.firstSentence != null && this.marks.firstAudio == null) {
        this.marks.firstAudio = e.at;
        this.meta.ttsEngine = e.engine;
      }
    });
    sys()?.startPeak(100).catch(() => false);
  }

  /** Records the first time a step happens; later calls for the same step are ignored. */
  mark(k: keyof Marks, at = Date.now()): void {
    if (this.marks[k] == null) {
      this.marks[k] = at;
    }
  }

  async finish(extra: Record<string, unknown> = {}): Promise<void> {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.mark('done');
    this.sub?.remove();
    this.sub = null;
    const peak = (await sys()?.stopPeak().catch(() => null)) ?? null;
    const m = await memInfo();
    this.onMem?.({peakRssMb: peak?.peakRssMb ?? null, minAvailMb: peak && peak.minAvailMb >= 0 ? peak.minAvailMb : null});
    logLine('VOICE_TURN', {
      ...this.meta,
      ...extra,
      endpointMs: this.endpointMs,
      stages: computeStages(this.marks, this.endpointMs),
      marks: relativeMarks(this.marks),
      mem: {peakRssMb: peak?.peakRssMb ?? null, minAvailMb: peak?.minAvailMb ?? null, lowMemorySeen: peak?.lowMemorySeen ?? null, rssMb: m?.rssMb ?? null, availMb: m?.availMb ?? null, totalMb: m?.totalMb ?? null},
    });
  }
}

/** Memory peak over any stretch of work (one sampler at a time: do not overlap with an open VoiceTurn). */
export const startPeak = () => sys()?.startPeak(100).catch(() => false);
export const stopPeak = async (): Promise<MemPeak | null> => (await sys()?.stopPeak().catch(() => null)) ?? null;
